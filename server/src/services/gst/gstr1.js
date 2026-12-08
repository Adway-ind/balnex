// GSTR-1 report: the shop's sales for a month or quarter, in the tables the
// GST portal asks for. Every amount comes from the GST saved on each bill.
// Nothing is calculated again, so the report always matches the bills.
//
// Balnex doesn't file the return. The shop or their accountant imports the
// Excel file into the GST offline tool, or uses the totals on the portal.
const pool = require("../../config/db");
const { getShopState, getStateName } = require("./shopState");
const { createWorkbook } = require("../xlsxWriter");

// Bills to customers without a GSTIN, sent to another state, above this
// invoice value go in B2C large (table 5). From August 2024.
const B2CL_ABOVE_PAISE = 100000 * 100;

// GST unit codes (UQC) for the units the Stock page offers.
const UQC = {
  pcs: "PCS",
  nos: "NOS",
  kg: "KGS",
  g: "GMS",
  ltr: "LTR",
  ml: "MLT",
  m: "MTR",
  cm: "CMS",
  box: "BOX",
  pack: "PAC",
  set: "SET",
  pair: "PRS",
  dozen: "DOZ",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const paise = (value) => Math.round(Number(value || 0) * 100);
const rupees = (value) => Number((value / 100).toFixed(2));

/** 2026-12-05 -> 05-Dec-2026, as the offline tool writes dates. */
function gstDate(day) {
  const [year, month, date] = String(day).slice(0, 10).split("-");
  return `${date}-${MONTHS[Number(month) - 1]}-${year}`;
}

/** 32 -> "32-Kerala", as the offline tool writes the place of supply. */
const placeLabel = (code) => (code ? `${code}-${getStateName(code) || ""}` : "");

const rateKey = (rate) => Number(Number(rate || 0).toFixed(2));

/**
 * Read the period: `month` is YYYY-MM and `months` is 1, or 3 for a quarter.
 * A quarter must start in April, July, October or January. Returns
 * { from, to, label } with dates as YYYY-MM-DD (`to` is the day after), or null.
 */
function readPeriod(month, months = 1) {
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const count = Number(months);
  if (count !== 1 && count !== 3) return null;

  const [year, start] = month.split("-").map(Number);
  if (count === 3 && ![1, 4, 7, 10].includes(start)) return null;

  const endMonth = start + count;
  const to = `${endMonth > 12 ? year + 1 : year}-${String(((endMonth - 1) % 12) + 1).padStart(2, "0")}-01`;
  const last = ((start + count - 2) % 12) + 1;
  const label =
    count === 1
      ? `${MONTHS[start - 1]} ${year}`
      : `${MONTHS[start - 1]}–${MONTHS[last - 1]} ${start + 2 > 12 ? year + 1 : year}`;

  return { from: `${month}-01`, to, label, month, months: count };
}

const add = (target, item) => {
  target.taxable += paise(item.taxable_amount);
  target.igst += paise(item.igst_amount);
  target.cgst += paise(item.cgst_amount);
  target.sgst += paise(item.sgst_amount);
};

const emptyAmounts = () => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0 });

/** Turn paise totals into rupees for the reply. */
const toRupees = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) =>
      ["taxable", "igst", "cgst", "sgst", "value", "total_value", "nil", "exempt", "non_gst"].includes(key)
        ? [key, rupees(value)]
        : [key, value],
    ),
  );

/** Split a bill number into its series and number: BLX1-0012 -> BLX1-, 12. */
function splitNumber(number) {
  const match = String(number).match(/^(.*?)(\d+)$/);
  return match ? { series: match[1], number: Number(match[2]) } : { series: String(number), number: null };
}

/**
 * Build the report from bills and their items. Pure, so it can be tested.
 * `shop` is { stateCode }. Bills need: id, invoice_number, invoice_date,
 * invoice_type, status, total_amount, recipient_gstin, recipient_name,
 * place_of_supply_state_code, recipient_state_code, tax_type,
 * place_of_supply_review_status. Items need: invoice_id, hsn_sac_code,
 * quantity, unit, tax_treatment, tax_rate, taxable_amount and the GST amounts.
 */
function buildGstr1({ invoices, items, shop }) {
  const byInvoice = new Map();
  for (const item of items) {
    if (!byInvoice.has(item.invoice_id)) byInvoice.set(item.invoice_id, []);
    byInvoice.get(item.invoice_id).push(item);
  }

  const b2b = [];
  const b2cl = [];
  const b2cs = new Map();
  const exempt = new Map(
    [
      ["INTER_REG", "Inter-State supplies to registered persons"],
      ["INTRA_REG", "Intra-State supplies to registered persons"],
      ["INTER_UNREG", "Inter-State supplies to unregistered persons"],
      ["INTRA_UNREG", "Intra-State supplies to unregistered persons"],
    ].map(([key, description]) => [key, { description, nil: 0, exempt: 0, non_gst: 0 }]),
  );
  const hsn = { b2b: new Map(), b2c: new Map() };
  const warnings = [];
  const warn = (code, message, invoice) => {
    let warning = warnings.find((w) => w.code === code);
    if (!warning) {
      warning = { code, message, invoices: [] };
      warnings.push(warning);
    }
    if (invoice && !warning.invoices.includes(invoice.invoice_number)) {
      warning.invoices.push(invoice.invoice_number);
    }
  };

  for (const invoice of invoices) {
    if (invoice.status === "CANCELLED") continue;

    const type = invoice.invoice_type;
    // Balances brought in from Tally aren't sales, so they aren't reported.
    if (type === "OPENING_BALANCE") continue;
    if (!["GST_TAX_INVOICE", "BILL_OF_SUPPLY", "NON_GST_INVOICE"].includes(type)) {
      warn(
        "NO_TYPE",
        "These older bills have no invoice type, so they aren't in the report. Add them on the portal yourself if they had GST.",
        invoice,
      );
      continue;
    }
    if (type === "NON_GST_INVOICE") {
      warn(
        "NON_GST",
        "These are non-GST bills from a GST-registered shop. They are listed as non-GST supplies in table 8. Check with your accountant that this is right.",
        invoice,
      );
    }
    if (invoice.place_of_supply_review_status === "REVIEW_REQUIRED") {
      warn("PLACE_REVIEW", "Check the place of supply on these bills.", invoice);
    }

    const gstin = String(invoice.recipient_gstin || "").trim().toUpperCase();
    const registered = gstin.length === 15;
    const place =
      invoice.place_of_supply_state_code ||
      invoice.recipient_state_code ||
      shop.stateCode ||
      "";
    const inter =
      invoice.tax_type === "INTER_STATE" ||
      (invoice.tax_type !== "INTRA_STATE" && Boolean(place) && place !== shop.stateCode);

    const rates = new Map();
    const lines = byInvoice.get(invoice.id) || [];

    for (const item of lines) {
      const treatment = item.tax_treatment;
      const value = paise(item.taxable_amount);

      if (treatment === "TAXABLE") {
        const rate = rateKey(item.tax_rate);
        if (!rates.has(rate)) rates.set(rate, emptyAmounts());
        add(rates.get(rate), item);
      } else if (["EXEMPT", "NIL_RATED", "NON_GST"].includes(treatment)) {
        const row = exempt.get(`${inter ? "INTER" : "INTRA"}_${registered ? "REG" : "UNREG"}`);
        if (treatment === "EXEMPT") row.exempt += value;
        else if (treatment === "NIL_RATED") row.nil += value;
        else row.non_gst += value;
      } else {
        warn(
          "OTHER_ITEMS",
          "Some items on these bills have a tax type the report can't use, so they are left out.",
          invoice,
        );
        continue;
      }

      // Non-GST supplies don't go in the HSN summary.
      if (treatment === "NON_GST") continue;

      const code = String(item.hsn_sac_code || "").trim();
      if (!/^(\d{4}|\d{6}|\d{8})$/.test(code)) {
        warn("HSN", "Some items on these bills have no HSN/SAC code, or one that isn't 4, 6 or 8 digits.", invoice);
      }
      const isService = code.startsWith("99") || !item.product_id;
      const uqc = isService ? "NA" : UQC[String(item.unit || "").toLowerCase()] || "OTH";
      const rate = treatment === "TAXABLE" ? rateKey(item.tax_rate) : 0;
      const list = registered ? hsn.b2b : hsn.b2c;
      const key = `${code}|${uqc}|${rate}`;
      if (!list.has(key)) {
        list.set(key, { hsn: code, uqc, quantity: 0, rate, total_value: 0, ...emptyAmounts() });
      }
      const row = list.get(key);
      row.quantity = Number((row.quantity + (isService ? 0 : Number(item.quantity || 0))).toFixed(3));
      add(row, item);
      row.total_value += paise(item.taxable_amount) + paise(item.igst_amount) + paise(item.cgst_amount) + paise(item.sgst_amount);
    }

    if (!rates.size) continue;

    const invoiceValue = paise(invoice.total_amount);
    const base = {
      invoice_number: invoice.invoice_number,
      invoice_date: String(invoice.invoice_date).slice(0, 10),
      value: invoiceValue,
      place_of_supply: place,
    };

    for (const [rate, amounts] of [...rates].sort((a, b) => a[0] - b[0])) {
      if (registered) {
        b2b.push({ gstin, name: invoice.recipient_name || "", ...base, rate, ...amounts });
      } else if (inter && invoiceValue > B2CL_ABOVE_PAISE) {
        b2cl.push({ ...base, rate, ...amounts });
      } else {
        const key = `${place}|${rate}`;
        if (!b2cs.has(key)) b2cs.set(key, { place_of_supply: place, rate, ...emptyAmounts() });
        const row = b2cs.get(key);
        row.taxable += amounts.taxable;
        row.igst += amounts.igst;
        row.cgst += amounts.cgst;
        row.sgst += amounts.sgst;
      }
    }
  }

  // Table 13: every bill number issued, including cancelled ones.
  const series = new Map();
  for (const invoice of [...invoices].sort((a, b) => a.id - b.id)) {
    const { series: name, number } = splitNumber(invoice.invoice_number);
    if (!series.has(name)) series.set(name, { first: invoice, last: invoice, low: number, high: number, total: 0, cancelled: 0 });
    const row = series.get(name);
    if (number !== null && (row.low === null || number < row.low)) {
      row.low = number;
      row.first = invoice;
    }
    if (number !== null && (row.high === null || number > row.high)) {
      row.high = number;
      row.last = invoice;
    }
    row.total += 1;
    if (invoice.status === "CANCELLED") row.cancelled += 1;
  }
  const docs = [...series.values()].map((row) => ({
    nature: "Invoices for outward supply",
    from: row.first.invoice_number,
    to: row.last.invoice_number,
    total: row.total,
    cancelled: row.cancelled,
  }));

  const sum = (rows) =>
    rows.reduce(
      (total, row) => ({
        taxable: total.taxable + row.taxable,
        igst: total.igst + row.igst,
        cgst: total.cgst + row.cgst,
        sgst: total.sgst + row.sgst,
      }),
      emptyAmounts(),
    );
  const b2csRows = [...b2cs.values()].sort((a, b) => a.place_of_supply.localeCompare(b.place_of_supply) || a.rate - b.rate);
  const exemptRows = [...exempt.values()];
  const hsnRows = (list) => [...list.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);

  const sections = {
    b2b: {
      rows: b2b.map(toRupees),
      invoices: new Set(b2b.map((row) => row.invoice_number)).size,
      recipients: new Set(b2b.map((row) => row.gstin)).size,
      value: rupees([...new Map(b2b.map((row) => [row.invoice_number, row.value])).values()].reduce((a, b) => a + b, 0)),
      ...toRupees(sum(b2b)),
    },
    b2cl: {
      rows: b2cl.map(toRupees),
      invoices: new Set(b2cl.map((row) => row.invoice_number)).size,
      value: rupees([...new Map(b2cl.map((row) => [row.invoice_number, row.value])).values()].reduce((a, b) => a + b, 0)),
      ...toRupees(sum(b2cl)),
    },
    b2cs: { rows: b2csRows.map(toRupees), ...toRupees(sum(b2csRows)) },
    exempt: {
      rows: exemptRows.map(toRupees),
      nil: rupees(exemptRows.reduce((a, row) => a + row.nil, 0)),
      exempt: rupees(exemptRows.reduce((a, row) => a + row.exempt, 0)),
      non_gst: rupees(exemptRows.reduce((a, row) => a + row.non_gst, 0)),
    },
    hsn_b2b: { rows: hsnRows(hsn.b2b).map(toRupees), ...toRupees(sum(hsnRows(hsn.b2b))) },
    hsn_b2c: { rows: hsnRows(hsn.b2c).map(toRupees), ...toRupees(sum(hsnRows(hsn.b2c))) },
    docs: { rows: docs, total: docs.reduce((a, row) => a + row.total, 0), cancelled: docs.reduce((a, row) => a + row.cancelled, 0) },
  };

  const all = sum([...b2b, ...b2cl, ...b2csRows]);

  return {
    sections,
    totals: toRupees(all),
    // Bills in the report: not cancelled, and with an invoice type.
    bills: invoices.filter(
      (invoice) =>
        invoice.status !== "CANCELLED" &&
        ["GST_TAX_INVOICE", "BILL_OF_SUPPLY", "NON_GST_INVOICE"].includes(invoice.invoice_type),
    ).length,
    warnings,
  };
}

/** Load the shop and its bills for the period, and build the report. */
async function loadGstr1(businessId, period) {
  const [[settings]] = await pool.execute(
    `SELECT s.gstin, s.gst_registration_type, s.gst_legal_name, s.gst_trade_name,
            s.state_code AS settings_state_code, s.state_name AS settings_state_name,
            b.state_code AS business_state_code, b.state_name AS business_state_name,
            b.name AS business_name
       FROM businesses b
       LEFT JOIN business_settings s ON s.business_id = b.id
      WHERE b.id = ?`,
    [businessId],
  );

  const shop = {
    name: settings?.gst_trade_name || settings?.gst_legal_name || settings?.business_name || "",
    gstin: settings?.gstin || "",
    registration: settings?.gst_registration_type || "",
    stateCode: settings ? getShopState(settings).state_code || "" : "",
  };

  if (shop.registration !== "REGULAR" || !shop.gstin) {
    return { shop, period, eligible: false };
  }

  const [invoices] = await pool.execute(
    `SELECT i.id, i.invoice_number, DATE_FORMAT(i.invoice_date, '%Y-%m-%d') AS invoice_date,
            i.invoice_type, i.status, i.total_amount, i.recipient_gstin,
            COALESCE(NULLIF(i.recipient_legal_name, ''), NULLIF(i.recipient_trade_name, ''), c.name)
              AS recipient_name,
            i.place_of_supply_state_code, i.recipient_state_code, i.tax_type,
            i.place_of_supply_review_status
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id
      WHERE i.business_id = ? AND i.invoice_date >= ? AND i.invoice_date < ?
        AND i.invoice_type <> 'OPENING_BALANCE'
      ORDER BY i.invoice_date, i.id`,
    [businessId, period.from, period.to],
  );

  let items = [];
  if (invoices.length) {
    [items] = await pool.execute(
      `SELECT it.invoice_id, it.hsn_sac_code, it.quantity, it.tax_treatment, it.tax_rate,
              it.taxable_amount, it.cgst_amount, it.sgst_amount, it.igst_amount,
              it.product_id, p.unit
         FROM invoice_items it
         JOIN invoices i ON i.id = it.invoice_id
         LEFT JOIN products p ON p.id = it.product_id AND p.business_id = i.business_id
        WHERE i.business_id = ? AND i.invoice_date >= ? AND i.invoice_date < ?
        ORDER BY it.id`,
      [businessId, period.from, period.to],
    );
  }

  return { shop, period, eligible: true, ...buildGstr1({ invoices, items, shop }) };
}

// ---------------------------------------------------------------------------
// Excel, laid out like the GST offline tool's sheets: a title in row 1, the
// sheet's totals in rows 2 and 3, the column names in row 4, and data below.
// ---------------------------------------------------------------------------

function sheet(name, title, headers, summary, rows, widths) {
  const labels = headers.map((header) => (summary[header] ? summary[header][0] : ""));
  const values = headers.map((header) => (summary[header] ? summary[header][1] : ""));
  return {
    name,
    rows: [[title], labels, values, headers, ...rows],
    bold: [0, 1, 3],
    widths: widths || headers.map((header) => Math.max(12, Math.min(40, header.length + 2))),
  };
}

function gstr1Workbook(report) {
  const { sections: s, shop, period } = report;

  const b2b = sheet(
    "b2b",
    "Summary For B2B(4)",
    ["GSTIN/UIN of Recipient", "Receiver Name", "Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Reverse Charge", "Applicable % of Tax Rate", "Invoice Type", "E-Commerce GSTIN", "Rate", "Taxable Value", "Cess Amount"],
    {
      "GSTIN/UIN of Recipient": ["No. of Recipients", s.b2b.recipients],
      "Invoice Number": ["No. of Invoices", s.b2b.invoices],
      "Invoice Value": ["Total Invoice Value", s.b2b.value],
      "Taxable Value": ["Total Taxable Value", s.b2b.taxable],
      "Cess Amount": ["Total Cess", 0],
    },
    s.b2b.rows.map((row) => [row.gstin, row.name, row.invoice_number, gstDate(row.invoice_date), row.value, placeLabel(row.place_of_supply), "N", "", "Regular B2B", "", row.rate, row.taxable, 0]),
  );

  const b2cl = sheet(
    "b2cl",
    "Summary For B2CL(5)",
    ["Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount", "E-Commerce GSTIN"],
    {
      "Invoice Number": ["No. of Invoices", s.b2cl.invoices],
      "Invoice Value": ["Total Inv Value", s.b2cl.value],
      "Taxable Value": ["Total Taxable Value", s.b2cl.taxable],
      "Cess Amount": ["Total Cess", 0],
    },
    s.b2cl.rows.map((row) => [row.invoice_number, gstDate(row.invoice_date), row.value, placeLabel(row.place_of_supply), "", row.rate, row.taxable, 0, ""]),
  );

  const b2cs = sheet(
    "b2cs",
    "Summary For B2CS(7)",
    ["Type", "Place Of Supply", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount", "E-Commerce GSTIN"],
    { "Taxable Value": ["Total Taxable Value", s.b2cs.taxable], "Cess Amount": ["Total Cess", 0] },
    s.b2cs.rows.map((row) => ["OE", placeLabel(row.place_of_supply), "", row.rate, row.taxable, 0, ""]),
  );

  const exemp = sheet(
    "exemp",
    "Summary For Nil rated, exempted and non GST outward supplies (8)",
    ["Description", "Nil Rated Supplies", "Exempted(other than nil rated/non GST supply)", "Non-GST Supplies"],
    {
      "Nil Rated Supplies": ["Total Nil Rated Supplies", s.exempt.nil],
      "Exempted(other than nil rated/non GST supply)": ["Total Exempted Supplies", s.exempt.exempt],
      "Non-GST Supplies": ["Total Non-GST Supplies", s.exempt.non_gst],
    },
    s.exempt.rows.map((row) => [row.description, row.nil, row.exempt, row.non_gst]),
    [45, 20, 25, 20],
  );

  const hsnHeaders = ["HSN", "Description", "UQC", "Total Quantity", "Total Value", "Rate", "Taxable Value", "Integrated Tax Amount", "Central Tax Amount", "State/UT Tax Amount", "Cess Amount"];
  const hsnSheet = (name, part) =>
    sheet(
      name,
      "Summary For HSN(12)",
      hsnHeaders,
      {
        HSN: ["No. of HSN", part.rows.length],
        "Total Value": ["Total Value", rupees(part.rows.reduce((a, row) => a + paise(row.total_value), 0))],
        "Taxable Value": ["Total Taxable Value", part.taxable],
        "Integrated Tax Amount": ["Total Integrated Tax", part.igst],
        "Central Tax Amount": ["Total Central Tax", part.cgst],
        "State/UT Tax Amount": ["Total State/UT Tax", part.sgst],
        "Cess Amount": ["Total Cess", 0],
      },
      part.rows.map((row) => [row.hsn, "", row.uqc, row.quantity, row.total_value, row.rate, row.taxable, row.igst, row.cgst, row.sgst, 0]),
    );

  const docs = sheet(
    "docs",
    "Summary of documents issued during the tax period (13)",
    ["Nature of Document", "Sr. No. From", "Sr. No. To", "Total Number", "Cancelled"],
    { "Total Number": ["Total Number", s.docs.total], Cancelled: ["Total Cancelled", s.docs.cancelled] },
    s.docs.rows.map((row) => [row.nature, row.from, row.to, row.total, row.cancelled]),
    [32, 16, 16, 14, 12],
  );

  const about = {
    name: "About",
    rows: [
      ["GSTR-1 report from Balnex"],
      ["Shop", shop.name],
      ["GSTIN", shop.gstin],
      ["Period", period.label],
      ["Made on", new Date().toISOString().slice(0, 10)],
      [],
      ["Amounts come from the GST saved on each bill. Cancelled bills are left out, but counted in docs."],
      ["Credit notes (table 9B) aren't included yet."],
      ["Check this report, or have your accountant check it, before you file."],
      ...(report.warnings.length ? [[], ["Things to check"]] : []),
      ...report.warnings.map((w) => [w.message, w.invoices.join(", ")]),
    ],
    bold: [0],
    widths: [60, 60],
  };

  return createWorkbook([b2b, b2cl, b2cs, exemp, hsnSheet("hsn(b2b)", s.hsn_b2b), hsnSheet("hsn(b2c)", s.hsn_b2c), docs, about]);
}

module.exports = { buildGstr1, gstDate, gstr1Workbook, loadGstr1, placeLabel, readPeriod };
