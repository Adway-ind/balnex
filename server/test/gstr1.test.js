// Run from the server folder with:
//   node --test test/gstr1.test.js
// No database is used: the report is built from bills given here.
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");
const proxyquire = require("proxyquire").noCallThru();
const { crc32 } = require("../src/services/xlsxWriter");

const { buildGstr1, gstDate, gstr1Workbook, readPeriod } = proxyquire(
  "../src/services/gst/gstr1",
  { "../../config/db": {} },
);

const shop = { stateCode: "32", name: "Test Shop", gstin: "32ABCDE1234F1Z5" };

let nextId = 1;
function bill(number, fields, lines) {
  const id = nextId++;
  return {
    invoice: {
      id,
      invoice_number: number,
      invoice_date: "2026-11-10",
      invoice_type: "GST_TAX_INVOICE",
      status: "UNPAID",
      recipient_gstin: null,
      recipient_name: "Customer",
      place_of_supply_state_code: "32",
      recipient_state_code: "32",
      tax_type: "INTRA_STATE",
      place_of_supply_review_status: "NOT_REQUIRED",
      ...fields,
    },
    items: lines.map((line) => ({
      invoice_id: id,
      hsn_sac_code: "4911",
      quantity: 1,
      unit: "pcs",
      product_id: 1,
      tax_treatment: "TAXABLE",
      tax_rate: 18,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
      ...line,
    })),
  };
}

function build(bills) {
  return buildGstr1({
    invoices: bills.map((b) => b.invoice),
    items: bills.flatMap((b) => b.items),
    shop,
  });
}

test("bills go to B2B, B2C large and B2C others", () => {
  const report = build([
    // Registered customer, two rates.
    bill("BLX-0001", { recipient_gstin: "32AAACB1234C1Z1", total_amount: 1298 }, [
      { taxable_amount: 1000, cgst_amount: 90, sgst_amount: 90, tax_rate: 18 },
      { taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, tax_rate: 18 },
    ]),
    bill("BLX-0002", { recipient_gstin: "32AAACB1234C1Z1", total_amount: 105 }, [
      { taxable_amount: 100, cgst_amount: 2.5, sgst_amount: 2.5, tax_rate: 5 },
    ]),
    // Unregistered, another state, over 1 lakh: B2C large.
    bill("BLX-0003", { place_of_supply_state_code: "29", tax_type: "INTER_STATE", total_amount: 118000 }, [
      { taxable_amount: 100000, igst_amount: 18000 },
    ]),
    // Unregistered, another state, not over 1 lakh: B2C others.
    bill("BLX-0004", { place_of_supply_state_code: "29", tax_type: "INTER_STATE", total_amount: 1180 }, [
      { taxable_amount: 1000, igst_amount: 180 },
    ]),
    // Unregistered, same state: B2C others.
    bill("BLX-0005", { total_amount: 590 }, [{ taxable_amount: 500, cgst_amount: 45, sgst_amount: 45 }]),
    bill("BLX-0006", { total_amount: 590 }, [{ taxable_amount: 500, cgst_amount: 45, sgst_amount: 45 }]),
  ]);

  const { b2b, b2cl, b2cs } = report.sections;
  assert.equal(b2b.invoices, 2);
  assert.equal(b2b.recipients, 1);
  assert.equal(b2b.rows.length, 2);
  assert.equal(b2b.rows[0].taxable, 1100);
  assert.equal(b2b.rows[0].cgst, 99);
  assert.equal(b2b.value, 1403);

  assert.equal(b2cl.rows.length, 1);
  assert.equal(b2cl.rows[0].igst, 18000);

  assert.deepEqual(
    b2cs.rows.map((row) => [row.place_of_supply, row.rate, row.taxable]),
    [["29", 18, 1000], ["32", 18, 1000]],
  );
  assert.equal(report.totals.taxable, 1100 + 100 + 100000 + 1000 + 1000);
});

test("exempt, nil-rated and non-GST items go to table 8, not the GST tables", () => {
  const report = build([
    bill("BLX-0010", { invoice_type: "BILL_OF_SUPPLY", total_amount: 300 }, [
      { tax_treatment: "EXEMPT", taxable_amount: 200, tax_rate: 0 },
      { tax_treatment: "NIL_RATED", taxable_amount: 100, tax_rate: 0 },
    ]),
    bill("BLX-0011", { invoice_type: "NON_GST_INVOICE", total_amount: 50 }, [
      { tax_treatment: "NON_GST", taxable_amount: 50, tax_rate: 0 },
    ]),
  ]);

  const intra = report.sections.exempt.rows.find((row) => row.description.startsWith("Intra-State supplies to unregistered"));
  assert.equal(intra.exempt, 200);
  assert.equal(intra.nil, 100);
  assert.equal(intra.non_gst, 50);
  assert.equal(report.sections.b2cs.rows.length, 0);
  assert.ok(report.warnings.some((w) => w.code === "NON_GST" && w.invoices.includes("BLX-0011")));
  // Non-GST items aren't in the HSN summary.
  assert.equal(report.sections.hsn_b2c.rows.length, 1);
  assert.equal(report.sections.hsn_b2c.rows[0].taxable, 300);
});

test("cancelled bills are left out but counted in table 13", () => {
  const report = build([
    bill("BLX-0020", { total_amount: 118 }, [{ taxable_amount: 100, cgst_amount: 9, sgst_amount: 9 }]),
    bill("BLX-0021", { status: "CANCELLED", total_amount: 118 }, [{ taxable_amount: 100, cgst_amount: 9, sgst_amount: 9 }]),
    bill("BLX-0022", { total_amount: 118 }, [{ taxable_amount: 100, cgst_amount: 9, sgst_amount: 9 }]),
  ]);

  assert.equal(report.totals.taxable, 200);
  assert.deepEqual(report.sections.docs.rows, [
    { nature: "Invoices for outward supply", from: "BLX-0020", to: "BLX-0022", total: 3, cancelled: 1 },
  ]);
});

test("HSN summary splits B2B and B2C, and uses GST unit codes", () => {
  const report = build([
    bill("BLX-0030", { recipient_gstin: "32AAACB1234C1Z1", total_amount: 236 }, [
      { taxable_amount: 200, cgst_amount: 18, sgst_amount: 18, quantity: 4, unit: "kg" },
    ]),
    bill("BLX-0031", { total_amount: 118 }, [
      { taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, hsn_sac_code: "998912", product_id: null, unit: null },
    ]),
  ]);

  assert.deepEqual(
    report.sections.hsn_b2b.rows.map((r) => [r.hsn, r.uqc, r.quantity, r.total_value]),
    [["4911", "KGS", 4, 236]],
  );
  assert.deepEqual(
    report.sections.hsn_b2c.rows.map((r) => [r.hsn, r.uqc, r.quantity, r.total_value]),
    [["998912", "NA", 0, 118]],
  );
});

test("problems are listed as warnings", () => {
  const report = build([
    bill("OLD-1", { invoice_type: "LEGACY_UNCLASSIFIED", total_amount: 100 }, [{ taxable_amount: 100 }]),
    bill("BLX-0040", { place_of_supply_review_status: "REVIEW_REQUIRED", total_amount: 118 }, [
      { taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, hsn_sac_code: "" },
    ]),
  ]);

  const codes = report.warnings.map((w) => w.code).sort();
  assert.deepEqual(codes, ["HSN", "NO_TYPE", "PLACE_REVIEW"]);
  assert.equal(report.totals.taxable, 100);
  // The older bill isn't counted, because it isn't in the report.
  assert.equal(report.bills, 1);
});

test("periods are a month, or a quarter from April, July, October or January", () => {
  assert.deepEqual(readPeriod("2026-11", 1), { from: "2026-11-01", to: "2026-12-01", label: "Nov 2026", month: "2026-11", months: 1 });
  assert.equal(readPeriod("2026-12", 1).to, "2027-01-01");
  assert.equal(readPeriod("2026-10", 3).to, "2027-01-01");
  assert.equal(readPeriod("2027-01", 3).to, "2027-04-01");
  assert.equal(readPeriod("2026-11", 3), null);
  assert.equal(readPeriod("2026-13", 1), null);
  assert.equal(readPeriod("2026-11", 2), null);
  assert.equal(gstDate("2026-12-05"), "05-Dec-2026");
});

/** Read the files out of a zip, checking each one's CRC. */
function unzip(buffer) {
  const files = {};
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    const crc = buffer.readUInt32LE(at + 14);
    const size = buffer.readUInt32LE(at + 18);
    const nameLength = buffer.readUInt16LE(at + 26);
    const name = buffer.toString("utf8", at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength;
    const data = zlib.inflateRawSync(buffer.subarray(start, start + size));
    assert.equal(crc32(data), crc, name);
    files[name] = data.toString("utf8");
    at = start + size;
  }
  assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054b50);
  return files;
}

test("the Excel file has the offline tool's sheets and columns", () => {
  const report = build([
    bill("BLX-0050", { recipient_gstin: "32AAACB1234C1Z1", recipient_name: "A & B <Traders>", total_amount: 118 }, [
      { taxable_amount: 100, cgst_amount: 9, sgst_amount: 9 },
    ]),
  ]);
  const file = gstr1Workbook({ ...report, shop, period: readPeriod("2026-11", 1) });
  const files = unzip(file);

  const workbook = files["xl/workbook.xml"];
  for (const name of ["b2b", "b2cl", "b2cs", "exemp", "hsn(b2b)", "hsn(b2c)", "docs", "About"]) {
    assert.match(workbook, new RegExp(`name="${name.replace(/[()]/g, "\\$&")}"`));
  }
  const b2b = files["xl/worksheets/sheet1.xml"];
  assert.match(b2b, /GSTIN\/UIN of Recipient/);
  assert.match(b2b, /A &amp; B &lt;Traders&gt;/);
  assert.match(b2b, /10-Nov-2026/);
  assert.match(b2b, /32-Kerala/);
  assert.match(b2b, /Regular B2B/);
});
