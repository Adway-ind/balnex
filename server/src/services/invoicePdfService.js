const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const { describeLine } = require("./tallyBalanceLines");

// Noto Sans has a rupee sign, which the built-in PDF fonts don't. Loaded
// once. If the files are missing, bills use Helvetica and "Rs." instead.
const FONTS = (() => {
  try {
    const dir = path.join(__dirname, "..", "assets", "fonts");
    return {
      regular: fs.readFileSync(path.join(dir, "NotoSans-Regular.ttf")),
      bold: fs.readFileSync(path.join(dir, "NotoSans-Bold.ttf")),
    };
  } catch (error) {
    console.error("Bill fonts not found, using Rs.:", error.message);
    return null;
  }
})();

// A UPI ID looks like name@bank.
const UPI_ID = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

/**
 * The UPI link a payment app opens when the QR is scanned, with the bill
 * number filled in. Without an amount, the customer types how much to pay,
 * so they can pay part of the balance or other bills too. Return "" if the
 * UPI ID isn't valid.
 */
function upiPayLink({ upiId, payee, amount = null, invoiceNumber }) {
  const id = String(upiId || "").trim();
  if (!UPI_ID.test(id)) return "";

  const params = [
    ["pa", id],
    ["pn", String(payee || "").trim().slice(0, 50)],
    ["am", amount > 0 ? amount.toFixed(2) : ""],
    ["cu", "INR"],
    ["tn", `Invoice ${invoiceNumber}`.slice(0, 50)],
  ].filter(([, value]) => value);

  // Keep "@" as it is: some UPI apps don't read "%40".
  return `upi://pay?${params
    .map(
      ([key, value]) =>
        `${key}=${encodeURIComponent(value).replace(/%40/g, "@")}`,
    )
    .join("&")}`;
}

/**
 * Draw an invoice as an A4 PDF. This is the only bill design: download,
 * share, print, email and the phone app all use it.
 *
 * `pending` is what the customer owes, from getPendingBalance. It's shown
 * separately, and never changes the invoice's total or GST.
 */
function createInvoicePdf(invoice, items = [], pending = null) {
  return new Promise((resolve, reject) => {
    if (!items.length) {
      reject(new Error("Cannot generate an invoice PDF without invoice items."));
      return;
    }

    const text = (v, fallback = "") =>
      v === null || v === undefined || String(v).trim() === ""
        ? fallback
        : String(v).trim();

    const num = (v) => Number(v || 0);

    const amount = (v) =>
      num(v).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    const RUPEE = FONTS ? "₹" : "Rs.";
    const money = (v) => (FONTS ? `₹${amount(v)}` : `Rs. ${amount(v)}`);

    const MONTHS = [
      "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];

    const date = (v) => {
      if (!v) return "—";
      const match = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (match) {
        return `${match[3]} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
      }
      const parsed = new Date(v);
      return Number.isNaN(parsed.getTime())
        ? "—"
        : parsed.toLocaleDateString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            year: "numeric",
          });
    };

    const state = (name, code) =>
      name && code ? `${name} (${code})` : text(name, text(code));

    // The invoice type decides this. A shop with a GSTIN can also create
    // non-GST invoices. Older invoices don't have a type, so use their tax.
    const titles = {
      GST_TAX_INVOICE: "TAX INVOICE",
      BILL_OF_SUPPLY: "BILL OF SUPPLY",
      NON_GST_INVOICE: "INVOICE",
      // What a customer owed when the shop moved from Tally. Not a sale.
      OPENING_BALANCE: "OPENING BALANCE STATEMENT",
    };
    // A quotation uses the same design, with no payments.
    const isQuote = invoice.is_quotation === true;
    const documentTitle = isQuote
      ? "QUOTATION"
      : titles[invoice.invoice_type] ||
      (invoice.supplier_gstin && num(invoice.tax_total) > 0
        ? "TAX INVOICE"
        : "INVOICE");

    const invoiceNumber = text(invoice.invoice_number, `INV-${invoice.id}`);
    const company = text(
      invoice.supplier_trade_name,
      text(invoice.supplier_legal_name, text(invoice.business_name, "Business")),
    );
    const customer = text(
      invoice.recipient_trade_name,
      text(invoice.customer_name, "Customer"),
    );

    const doc = new PDFDocument({
      size: "A4",
      margin: 0,
      bufferPages: true,
      info: {
        Title: `${invoiceNumber} - ${documentTitle}`,
        Author: company,
        Subject: documentTitle,
      },
    });

    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // Sizes match the print design: CSS pixels times 0.75.
    const PAGE_W = 595.28;
    const PAGE_H = 841.89;
    const SIDE = 39.7; // 14 mm
    const TOP = 36.85; // 13 mm
    const BOTTOM = PAGE_H - 36.85;
    const LEFT = SIDE;
    const RIGHT = PAGE_W - SIDE;
    const W = RIGHT - LEFT;

    const C = {
      ink: "#18243A",
      navy: "#172B4D",
      gold: "#B99A59",
      label: "#344256",
      value: "#1B2B45",
      body: "#26364E",
      party: "#344054",
      line: "#DCE3EC",
      soft: "#EDF0F4",
      panel: "#F5F7FA",
      stripe: "#F8FAFC",
      balance: "#F1F4F8",
      balanceLine: "#CBD5E1",
      paid: "#18745A",
      note: "#526371",
      sign: "#718096",
      header: "#E8EDF5",
      headerText: "#F3F6FA",
      white: "#FFFFFF",
    };

    let REGULAR = "Helvetica";
    let BOLD = "Helvetica-Bold";
    if (FONTS) {
      doc.registerFont("Noto", FONTS.regular);
      doc.registerFont("Noto-Bold", FONTS.bold);
      REGULAR = "Noto";
      BOLD = "Noto-Bold";
    }

    let y = TOP;

    function newPage() {
      doc.addPage();
      y = TOP;
    }

    /** Start a new page if `height` won't fit on this one. */
    function ensure(height) {
      if (y + height > BOTTOM) newPage();
    }

    // Small uppercase label, like the print design's eyebrow.
    function eyebrow(label, x, top, opts = {}) {
      doc
        .font(BOLD)
        .fontSize(6)
        .fillColor(opts.color || C.label)
        .text(label.toUpperCase(), x, top, {
          width: opts.width,
          align: opts.align || "left",
          characterSpacing: 0.84,
          lineBreak: false,
        });
    }

    // "Label: value" with a bold label.
    function labelled(label, value, x, top, width, color, size = 7.9) {
      doc
        .font(BOLD)
        .fontSize(size)
        .fillColor(color)
        .text(`${label}: `, x, top, { width, continued: true, lineGap: 1.5 })
        .font(REGULAR)
        .text(value, { lineGap: 1.5 });
      return doc.y;
    }

    function labelledHeight(label, value, width, size = 7.9) {
      return doc
        .font(BOLD)
        .fontSize(size)
        .heightOfString(`${label}: ${value}`, { width, lineGap: 1.5 });
    }

    // ---------------------------------------------------------------
    // Copy label and header band
    // ---------------------------------------------------------------

    eyebrow("Original for recipient", LEFT, 24, { width: W, align: "right" });

    const bandTop = 37;
    const bandPadX = 16.5;
    const bandPadY = 15;
    const supplierW = (PAGE_W - bandPadX * 2) * 0.62;
    const docBlockW = 150;
    const supplierAddress = text(
      invoice.supplier_registered_address,
      text(invoice.business_address),
    );
    const supplierGstin = text(invoice.supplier_gstin);

    // Work out the band's height before filling it.
    let leftH = 6 + 5.25;
    leftH += doc.font(BOLD).fontSize(15).heightOfString(company, {
      width: supplierW,
    });
    leftH += 5.25;
    if (supplierAddress) {
      leftH +=
        3.75 +
        doc.font(REGULAR).fontSize(7.9).heightOfString(supplierAddress, {
          width: supplierW,
          lineGap: 2,
        });
    }
    if (supplierGstin) {
      leftH += 3.75 + labelledHeight("GSTIN", supplierGstin, supplierW);
    }
    const rightH = 15 + 6 + 10;
    const bandH = Math.max(leftH, rightH) + bandPadY * 2;

    doc.rect(0, bandTop, PAGE_W, bandH).fill(C.navy);
    doc.rect(0, bandTop + bandH, PAGE_W, 3).fill(C.gold);

    let ly = bandTop + bandPadY;
    eyebrow("From", bandPadX, ly, { color: C.header });
    ly += 6 + 5.25;
    doc
      .font(BOLD)
      .fontSize(15)
      .fillColor(C.white)
      .text(company, bandPadX, ly, { width: supplierW });
    ly = doc.y + 5.25;
    if (supplierAddress) {
      doc
        .font(REGULAR)
        .fontSize(7.9)
        .fillColor(C.headerText)
        .text(supplierAddress, bandPadX, ly, { width: supplierW, lineGap: 2 });
      ly = doc.y + 3.75;
    }
    if (supplierGstin) {
      labelled("GSTIN", supplierGstin, bandPadX, ly, supplierW, C.headerText);
    }

    const docX = PAGE_W - bandPadX - docBlockW;
    doc
      .font(BOLD)
      .fontSize(15)
      .fillColor(C.white)
      .text(documentTitle, docX, bandTop + bandPadY, {
        width: docBlockW,
        align: "right",
        characterSpacing: 0.9,
      });
    doc
      .font(BOLD)
      .fontSize(9.75)
      .fillColor(C.white)
      .text(invoiceNumber, docX, doc.y + 6, {
        width: docBlockW,
        align: "right",
      });

    y = bandTop + bandH + 3 + 12.75;

    // ---------------------------------------------------------------
    // Dates and supply details
    // ---------------------------------------------------------------

    const placeOfSupply = state(
      invoice.place_of_supply_state_name,
      invoice.place_of_supply_state_code,
    );
    const rc = invoice.reverse_charge;
    const reverseCharge =
      rc === 1 || rc === true || rc === "1"
        ? "Yes"
        : typeof rc === "string" && rc.trim() && rc !== "0"
          ? rc.trim()
          : "";

    const metaCells = [
      isQuote
        ? ["Quote date", date(invoice.invoice_date)]
        : ["Invoice date", date(invoice.invoice_date)],
      isQuote
        ? ["Valid till", date(invoice.valid_until)]
        : ["Due date", date(invoice.due_date)],
      placeOfSupply ? ["Place of supply", placeOfSupply] : null,
      reverseCharge ? ["Reverse charge", reverseCharge] : null,
    ].filter(Boolean);

    const metaPadX = 10.5;
    const metaPadY = 9;
    const metaGap = 9;
    const metaColW = (W - 2.25 - metaPadX * 2 - metaGap * 3) / 4;
    const metaValueH = Math.max(
      ...metaCells.map(([, value]) =>
        doc.font(BOLD).fontSize(7.5).heightOfString(value, { width: metaColW }),
      ),
    );
    const metaH = metaPadY * 2 + 6 + 3.75 + metaValueH;

    doc.rect(LEFT, y, W, metaH).fill(C.panel);
    doc.rect(LEFT, y, W, metaH).lineWidth(0.75).strokeColor(C.line).stroke();
    doc.rect(LEFT, y, 2.25, metaH).fill(C.gold);

    metaCells.forEach(([label, value], index) => {
      const x = LEFT + 2.25 + metaPadX + index * (metaColW + metaGap);
      eyebrow(label, x, y + metaPadY, { width: metaColW });
      doc
        .font(BOLD)
        .fontSize(7.5)
        .fillColor(C.value)
        .text(value, x, y + metaPadY + 6 + 3.75, { width: metaColW });
    });

    y += metaH + 12;

    // ---------------------------------------------------------------
    // Bill to and invoice details
    // ---------------------------------------------------------------

    const cardGap = 9.75;
    const cardW = (W - cardGap) / 2;
    const cardPadX = 10.5;
    const cardPadY = 9.75;
    const innerW = cardW - cardPadX * 2;

    const recipientAddress = text(invoice.recipient_registered_address);
    const customerState = state(
      invoice.recipient_state_name,
      invoice.recipient_state_code,
    );
    const deliveryAddress = text(invoice.delivery_address);
    // Services don't have a delivery state, so use the customer's.
    const deliveryState = invoice.delivery_state_code
      ? state(invoice.delivery_state_name, invoice.delivery_state_code)
      : deliveryAddress
        ? customerState
        : "";
    const delivery = [deliveryAddress, deliveryState].filter(Boolean).join("\n");

    const billLines = [
      invoice.customer_phone ? ["Phone", text(invoice.customer_phone)] : null,
      recipientAddress ? ["", recipientAddress] : null,
      customerState ? ["State", customerState] : null,
      invoice.recipient_gstin ? ["GSTIN", text(invoice.recipient_gstin)] : null,
    ].filter(Boolean);

    const supplyType =
      invoice.invoice_type === "BILL_OF_SUPPLY"
        ? `Bill of Supply${
            invoice.bill_of_supply_reason
              ? ` · ${String(invoice.bill_of_supply_reason).replaceAll("_", " ")}`
              : ""
          }`
        : invoice.invoice_type === "NON_GST_INVOICE"
          ? "Non-GST invoice"
          : invoice.invoice_type === "OPENING_BALANCE"
            ? "Opening balance brought forward"
            : "";

    const detailLines = [
      ["Document", documentTitle],
      [isQuote ? "Quotation no." : "Invoice no.", invoiceNumber],
      supplyType ? ["Supply type", supplyType] : null,
    ].filter(Boolean);

    const lineH = (label, value) =>
      label
        ? labelledHeight(label, value, innerW)
        : doc
            .font(REGULAR)
            .fontSize(7.9)
            .heightOfString(value, { width: innerW, lineGap: 1.5 });

    let billH =
      cardPadY * 2 +
      6 +
      5.25 +
      doc.font(BOLD).fontSize(9.75).heightOfString(customer, { width: innerW }) +
      5.25;
    billLines.forEach(([label, value]) => {
      billH += 3.75 + lineH(label, value);
    });
    if (delivery) {
      billH +=
        3.75 +
        doc
          .font(BOLD)
          .fontSize(7.9)
          .heightOfString(`Delivered to:\n${delivery}`, {
            width: innerW,
            lineGap: 1.5,
          });
    }

    const detailValueW = innerW * 0.6;
    const detailRowH = (value) =>
      9 +
      Math.max(
        6,
        doc.font(BOLD).fontSize(7.5).heightOfString(value, {
          width: detailValueW,
        }),
      );
    const detailsH =
      cardPadY * 2 +
      6 +
      4 +
      detailLines.reduce((sum, [, value]) => sum + detailRowH(value), 0);

    const cardH = Math.max(70.5, billH, detailsH);
    ensure(cardH);

    const cardTop = y;
    const billX = LEFT;
    const detailX = LEFT + cardW + cardGap;
    doc.rect(billX, cardTop, cardW, cardH).lineWidth(0.75).strokeColor(C.line).stroke();
    doc.rect(detailX, cardTop, cardW, cardH).lineWidth(0.75).strokeColor(C.line).stroke();

    // Bill to
    let by = cardTop + cardPadY;
    eyebrow("Bill to", billX + cardPadX, by);
    by += 6 + 5.25;
    doc
      .font(BOLD)
      .fontSize(9.75)
      .fillColor(C.navy)
      .text(customer, billX + cardPadX, by, { width: innerW });
    by = doc.y + 5.25;
    billLines.forEach(([label, value]) => {
      if (label) {
        by = labelled(label, value, billX + cardPadX, by, innerW, C.party) + 3.75;
      } else {
        doc
          .font(REGULAR)
          .fontSize(7.9)
          .fillColor(C.party)
          .text(value, billX + cardPadX, by, { width: innerW, lineGap: 1.5 });
        by = doc.y + 3.75;
      }
    });
    if (delivery) {
      doc
        .font(BOLD)
        .fontSize(7.9)
        .fillColor(C.party)
        .text("Delivered to:", billX + cardPadX, by, { width: innerW, lineGap: 1.5 })
        .font(REGULAR)
        .text(delivery, { width: innerW, lineGap: 1.5 });
    }

    // Invoice details
    let dy = cardTop + cardPadY;
    eyebrow(isQuote ? "Quotation details" : "Invoice details", detailX + cardPadX, dy);
    dy += 6 + 4;
    detailLines.forEach(([label, value], index) => {
      const rowH = detailRowH(value);
      eyebrow(label, detailX + cardPadX, dy + 4.5 + 1, { width: innerW * 0.4 });
      doc
        .font(BOLD)
        .fontSize(7.5)
        .fillColor(C.value)
        .text(value, detailX + cardPadX + innerW - detailValueW, dy + 4.5, {
          width: detailValueW,
          align: "right",
        });
      dy += rowH;
      if (index < detailLines.length - 1) {
        doc
          .moveTo(detailX + cardPadX, dy)
          .lineTo(detailX + cardPadX + innerW, dy)
          .lineWidth(0.75)
          .strokeColor(C.soft)
          .stroke();
      }
    });

    y = cardTop + cardH + 12 + 11.25;

    // ---------------------------------------------------------------
    // Items table
    // ---------------------------------------------------------------

    const fixed = [21, 0, 50, 36, 62, 34, 72];
    const cols = [
      { label: "#", align: "center" },
      { label: "Description of goods / services", align: "left" },
      { label: "HSN/SAC", align: "left" },
      { label: "Qty", align: "right" },
      { label: `Rate (${RUPEE})`, align: "right" },
      { label: "GST", align: "right" },
      { label: `Amount (${RUPEE})`, align: "right" },
    ].map((col, index) => ({ ...col, w: fixed[index] }));
    cols[1].w = W - fixed.reduce((sum, value) => sum + value, 0);

    const cellPadX = 5.25;
    const cellPadY = 7.5;

    function tableHeader() {
      const h = 6 + 7.5 * 2 + 1;
      doc.rect(LEFT, y, W, h).fill(C.navy);
      let x = LEFT;
      cols.forEach((col) => {
        eyebrow(col.label, x + cellPadX, y + 7.5 + 0.5, {
          width: col.w - cellPadX * 2,
          align: col.align,
          color: C.white,
        });
        x += col.w;
      });
      y += h;
    }

    ensure(60);
    tableHeader();

    items.forEach((item, index) => {
      const values = [
        String(index + 1),
        text(item.description, "—"),
        text(item.hsn_sac_code, "—"),
        item.quantity === null || item.quantity === undefined
          ? "—"
          : num(item.quantity).toLocaleString("en-IN", {
              maximumFractionDigits: 3,
            }),
        amount(item.unit_price),
        `${num(item.tax_rate)}%`,
        amount(item.line_total),
      ];

      const fonts = values.map((_, i) => (i === 1 || i === 6 ? BOLD : REGULAR));
      const rowH =
        cellPadY * 2 +
        Math.max(
          ...values.map((value, i) =>
            doc
              .font(fonts[i])
              .fontSize(7.9)
              .heightOfString(value, {
                width: cols[i].w - cellPadX * 2,
                lineGap: 1.5,
              }),
          ),
        );

      if (y + rowH > BOTTOM) {
        newPage();
        tableHeader();
      }

      if (index % 2 === 1) doc.rect(LEFT, y, W, rowH).fill(C.stripe);

      let x = LEFT;
      values.forEach((value, i) => {
        doc
          .font(fonts[i])
          .fontSize(7.9)
          .fillColor(i === 6 ? C.navy : C.body)
          .text(value, x + cellPadX, y + cellPadY, {
            width: cols[i].w - cellPadX * 2,
            align: cols[i].align,
            lineGap: 1.5,
          });
        doc.rect(x, y, cols[i].w, rowH).lineWidth(0.75).strokeColor(C.line).stroke();
        x += cols[i].w;
      });

      y += rowH;
    });

    // ---------------------------------------------------------------
    // What makes up an opening balance from Tally
    // ---------------------------------------------------------------

    const allLines = Array.isArray(invoice.tally_lines) ? invoice.tally_lines : [];
    // What's still owed; paid bills and receipts are summed up after it.
    const tallyLines = allLines.filter((line) => num(line.amount_due) > 0);
    const paidBills = allLines.filter(
      (line) => line.kind !== "RECEIPT" && num(line.amount_due) <= 0,
    );
    const receipts = allLines.filter((line) => line.kind === "RECEIPT");
    const day = (value) => (value ? value.split("-").reverse().join("-") : "");

    // One row: a title, items under it, and an amount on the right.
    const tallyRows = (rows) => {
      const amountW = 150;
      const textW = W - amountW - cellPadX * 3;
      rows.forEach(({ title, itemText, amount }, index) => {
        const titleH = doc.font(BOLD).fontSize(7.9).heightOfString(title, { width: textW });
        const itemsH = itemText
          ? doc.font(REGULAR).fontSize(7.2).heightOfString(itemText, { width: textW, lineGap: 1 })
          : 0;
        const rowH = cellPadY + titleH + (itemsH ? itemsH + 2 : 0) + cellPadY;
        ensure(rowH);
        if (index % 2 === 1) doc.rect(LEFT, y, W, rowH).fill(C.stripe);

        doc.font(BOLD).fontSize(7.9).fillColor(C.body)
          .text(title, LEFT + cellPadX, y + cellPadY, { width: textW });
        if (itemText) {
          doc.font(REGULAR).fontSize(7.2).fillColor(C.note)
            .text(itemText, LEFT + cellPadX, y + cellPadY + titleH + 2, { width: textW, lineGap: 1 });
        }
        doc.font(BOLD).fontSize(7.9).fillColor(C.navy)
          .text(amount, LEFT + W - amountW - cellPadX, y + cellPadY, { width: amountW, align: "right" });
        doc.moveTo(LEFT, y + rowH).lineTo(LEFT + W, y + rowH).lineWidth(0.5).strokeColor(C.line).stroke();
        y += rowH;
      });
    };

    const sectionHead = (title, note) => {
      y += 13.5;
      ensure(40);
      eyebrow(title, LEFT, y, { width: W });
      y += 12;
      doc.font(REGULAR).fontSize(7).fillColor(C.note).text(note, LEFT, y, { width: W });
      y = doc.y + 6;
    };

    if (tallyLines.length) {
      sectionHead(
        "What makes up this balance (from Tally)",
        paidBills.length
          ? `Latest entries first. Payments are taken to clear the oldest bills first, so ${paidBills.length === 1 ? "1 earlier bill is" : `${paidBills.length} earlier bills are`} paid in full.`
          : "Latest entries first. Payments are taken to clear the oldest bills first.",
      );
      tallyRows(
        tallyLines.map((line) => {
          const title = [
            line.kind === "EARLIER"
              ? `Balance from before ${day(line.bill_date) || "the Day Book"}`
              : describeLine(line),
            line.kind === "EARLIER" ? "" : day(line.bill_date),
          ]
            .filter(Boolean)
            .join(" · ");
          const itemText = (line.items || [])
            .map((item) =>
              [item.name, item.qty && `${item.qty}`, item.rate && `@ ${item.rate}`]
                .filter(Boolean)
                .join(" "),
            )
            .join(", ");
          const partial =
            line.bill_total !== null && num(line.bill_total) - num(line.amount_due) > 0.004;
          return {
            title,
            itemText,
            amount: partial
              ? `${money(line.amount_due)} due of ${money(line.bill_total)}`
              : money(line.amount_due),
          };
        }),
      );
    }

    if (receipts.length) {
      const LATEST = 10;
      const received = receipts.reduce((sum, line) => sum + num(line.bill_total), 0);
      sectionHead(
        "Payments received (from Tally)",
        receipts.length > LATEST
          ? `The latest ${LATEST} of ${receipts.length} payments, ${money(received)} in all.`
          : `${receipts.length === 1 ? "1 payment" : `${receipts.length} payments`}, ${money(received)} in all.`,
      );
      tallyRows(
        receipts.slice(0, LATEST).map((line) => ({
          title: [describeLine(line), day(line.bill_date)].filter(Boolean).join(" · "),
          itemText: "",
          amount: money(line.bill_total),
        })),
      );
    }

    // ---------------------------------------------------------------
    // Notes and totals
    // ---------------------------------------------------------------

    y += 13.5;

    const total = num(invoice.total_amount);
    const paid = num(invoice.total_paid);
    const balance =
      invoice.outstanding_balance !== null &&
      invoice.outstanding_balance !== undefined
        ? Math.max(0, num(invoice.outstanding_balance))
        : Math.max(0, total - paid);
    const discount = num(invoice.discount_amount);
    const cgst = num(invoice.cgst_total);
    const sgst = num(invoice.sgst_total);
    const igst = num(invoice.igst_total);
    const tax = num(invoice.tax_total);

    const taxRows = [
      ["CGST", cgst],
      ["SGST", sgst],
      ["IGST", igst],
    ].filter(([, value]) => value > 0);
    if (!taxRows.length && tax > 0) taxRows.push(["GST", tax]);

    const rows = [
      { label: "Subtotal", value: money(invoice.subtotal_amount ?? total) },
      discount > 0 ? { label: "Discount", value: `-${money(discount)}` } : null,
      ...taxRows.map(([label, value]) => ({ label, value: money(value) })),
      { label: "Grand total", value: money(total), kind: "grand" },
      isQuote ? null : { label: "Total paid", value: money(paid), kind: "paid" },
      isQuote
        ? null
        : { label: "Balance due", value: money(balance), kind: "balance" },
    ].filter(Boolean);

    const today = new Date().toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    if (!isQuote && pending?.other_count) {
      rows.push(
        {
          label: `Other unpaid invoices (${pending.other_count})`,
          value: money(pending.other_invoices),
        },
        {
          label: "Total pending balance",
          value: money(pending.total),
          kind: "balance",
        },
        {
          note: `As of ${today}. Other invoices aren't part of this invoice's total or GST.`,
        },
      );
    }

    const colGap = 13.5;
    const halfW = (W - colGap) / 2;
    const totalsX = LEFT + halfW + colGap;
    const padX = 6;
    const valueW = halfW * 0.45;
    const labelW = halfW - padX * 2 - valueW;

    const rowHeight = (row) => {
      if (row.note) {
        return (
          9 +
          doc.font(REGULAR).fontSize(7.5).heightOfString(row.note, {
            width: halfW - padX * 2,
          })
        );
      }
      const size = row.kind === "grand" ? 9.75 : 7.9;
      const font = row.kind ? BOLD : REGULAR;
      const top = row.kind === "grand" ? 7.5 : 4.5;
      return (
        top +
        4.5 +
        doc.font(font).fontSize(size).heightOfString(row.label, { width: labelW })
      );
    };

    const totalsH = rows.reduce((sum, row) => sum + rowHeight(row), 0);

    // Notes and payment details go on the left of the totals.
    const notes = isQuote
      ? [text(invoice.notes), "This is a quotation, not a bill."]
          .filter(Boolean)
          .join(" ")
      : text(invoice.notes);
    const notesH = notes
      ? 6 +
        5.25 +
        doc.font(REGULAR).fontSize(7.9).heightOfString(notes, {
          width: halfW,
          lineGap: 2,
        })
      : 0;

    const paymentRows =
      Number(invoice.payment_details_enabled) === 1
        ? [
            ["Bank", invoice.payment_bank_name],
            ["Account holder", invoice.payment_account_holder],
            ["Account number", invoice.payment_account_number],
            ["IFSC", invoice.payment_ifsc],
            ["Branch", invoice.payment_branch],
          ].filter(([, value]) => text(value))
        : [];

    // A UPI QR so the customer can scan and pay. It has no amount: they type
    // it, so they can pay part of the balance, or older bills too. Once
    // nothing is owed, only the UPI ID is shown.
    const upiId =
      Number(invoice.payment_details_enabled) === 1
        ? text(invoice.payment_upi_id)
        : "";
    const totalPending = pending?.other_count ? num(pending.total) : 0;
    const upiLink =
      upiId && (balance > 0 || totalPending > 0)
        ? upiPayLink({ upiId, payee: company, invoiceNumber })
        : "";
    let upiQr = null;
    if (upiLink) {
      try {
        upiQr = QRCode.create(upiLink, { errorCorrectionLevel: "M" }).modules;
      } catch (error) {
        console.error("UPI QR error:", error.message);
      }
    }
    if (upiId && !upiQr) paymentRows.push(["UPI ID", upiId]);

    const QR_SIZE = 66;
    const padBX = 10.5;

    // The text beside the QR.
    const qrTextW = halfW - padBX * 2 - QR_SIZE - 10;
    const qrLines = [
      [BOLD, 9, C.navy, "Scan to pay with any UPI app"],
      [REGULAR, 7.5, C.body, `Balance on this bill: ${money(balance)}`],
      ...(totalPending > 0
        ? [[BOLD, 7.5, C.navy, `Total pending: ${money(totalPending)}`]]
        : []),
      [REGULAR, 7.5, C.body, `UPI ID: ${upiId}`],
      [REGULAR, 7, C.note, "Type the amount you're paying in your UPI app."],
    ];
    const qrLineH = ([font, size, , value]) =>
      doc.font(font).fontSize(size).heightOfString(value, { width: qrTextW });
    const qrTextH =
      qrLines.reduce((sum, line) => sum + qrLineH(line), 0) +
      3 * (qrLines.length - 1);
    const qrRowH = Math.max(QR_SIZE, qrTextH);
    const qrBlockH = upiQr ? qrRowH + 9 + (paymentRows.length ? 9 : 0) : 0;

    const padBY = 9;
    const gridGapX = 12;
    const cellW = (halfW - padBX * 2 - gridGapX) / 2;
    const pairs = [];
    for (let i = 0; i < paymentRows.length; i += 2) {
      pairs.push(paymentRows.slice(i, i + 2));
    }
    const pairH = (pair) =>
      6 +
      3 +
      Math.max(
        ...pair.map(([, value]) =>
          doc.font(BOLD).fontSize(7.5).heightOfString(text(value), {
            width: cellW,
          }),
        ),
      );
    const boxH =
      pairs.length || upiQr
        ? padBY * 2 +
          2.25 +
          6 +
          7.5 +
          qrBlockH +
          pairs.reduce((sum, pair) => sum + pairH(pair), 0) +
          6 * Math.max(pairs.length - 1, 0)
        : 0;
    const sideH = notesH + (notesH && boxH ? 12 : 0) + boxH;

    ensure(Math.min(Math.max(totalsH, sideH), BOTTOM - TOP));
    const summaryTop = y;
    const pageOfSummary = doc.bufferedPageRange().count - 1;
    let leftY = summaryTop;

    if (notes) {
      eyebrow("Notes", LEFT, leftY);
      doc
        .font(REGULAR)
        .fontSize(7.9)
        .fillColor(C.body)
        .text(notes, LEFT, leftY + 6 + 5.25, { width: halfW, lineGap: 2 });
      leftY = doc.y + 12;
    }

    if (boxH) {
      if (leftY + boxH > BOTTOM) {
        newPage();
        leftY = y;
      }
      const boxTop = leftY;
      doc.rect(LEFT, boxTop, halfW, boxH).lineWidth(0.75).strokeColor("#D5DDE8").stroke();
      doc.rect(LEFT, boxTop, halfW, 2.25).fill(C.navy);

      let py = boxTop + 2.25 + padBY;
      eyebrow("Payment details", LEFT + padBX, py);
      py += 6 + 7.5;

      if (upiQr) {
        const qx = LEFT + padBX;
        const n = upiQr.size;
        const quiet = 2;
        const cell = QR_SIZE / (n + quiet * 2);

        doc.rect(qx, py, QR_SIZE, QR_SIZE).fill("#FFFFFF");
        // Draw each run of dark squares in a row as one block.
        for (let r = 0; r < n; r += 1) {
          let c = 0;
          while (c < n) {
            if (!upiQr.get(r, c)) {
              c += 1;
              continue;
            }
            const start = c;
            while (c < n && upiQr.get(r, c)) c += 1;
            doc.rect(
              qx + (quiet + start) * cell,
              py + (quiet + r) * cell,
              (c - start) * cell,
              cell,
            );
          }
        }
        doc.fill("#000000");

        const tx = qx + QR_SIZE + 10;
        let ly = py + (qrRowH - qrTextH) / 2;
        qrLines.forEach(([font, size, color, value]) => {
          doc
            .font(font)
            .fontSize(size)
            .fillColor(color)
            .text(value, tx, ly, { width: qrTextW });
          ly = doc.y + 3;
        });

        py += qrRowH + 9;
        if (pairs.length) {
          doc
            .moveTo(LEFT + padBX, py)
            .lineTo(LEFT + halfW - padBX, py)
            .dash(2, { space: 2 })
            .lineWidth(0.75)
            .strokeColor("#D5DDE8")
            .stroke()
            .undash();
          py += 9;
        }
      }

      pairs.forEach((pair) => {
        pair.forEach(([label, value], i) => {
          const x = LEFT + padBX + i * (cellW + gridGapX);
          eyebrow(label, x, py, { width: cellW });
          doc
            .font(BOLD)
            .fontSize(7.5)
            .fillColor(C.navy)
            .text(text(value), x, py + 6 + 3, { width: cellW });
        });
        py += pairH(pair) + 6;
      });
      leftY = boxTop + boxH;
    }

    // If notes moved the payment box to a new page, the totals stay on the
    // page they started on.
    const leftPage = doc.bufferedPageRange().count;
    doc.switchToPage(doc.bufferedPageRange().start + pageOfSummary);

    let ty = summaryTop;
    rows.forEach((row) => {
      const h = rowHeight(row);

      if (row.note) {
        doc
          .font(REGULAR)
          .fontSize(7.5)
          .fillColor(C.note)
          .text(row.note, totalsX + padX, ty + 4.5, { width: halfW - padX * 2 });
        ty += h;
        return;
      }

      const size = row.kind === "grand" ? 9.75 : 7.9;
      const top = row.kind === "grand" ? 7.5 : 4.5;
      let color = C.body;
      let valueColor = C.body;
      let font = REGULAR;
      let valueFont = REGULAR;

      if (row.kind === "grand" || row.kind === "balance") {
        color = C.navy;
        valueColor = C.navy;
        font = BOLD;
        valueFont = BOLD;
      } else if (row.kind === "paid") {
        valueColor = C.paid;
        valueFont = BOLD;
      }

      if (row.kind === "balance") {
        doc.rect(totalsX, ty, halfW, h).fill(C.balance);
        doc
          .moveTo(totalsX, ty)
          .lineTo(totalsX + halfW, ty)
          .lineWidth(0.75)
          .strokeColor(C.balanceLine)
          .stroke();
      }

      if (row.kind === "grand") {
        doc
          .moveTo(totalsX, ty)
          .lineTo(totalsX + halfW, ty)
          .lineWidth(1.5)
          .strokeColor(C.navy)
          .stroke();
      }

      doc
        .font(font)
        .fontSize(size)
        .fillColor(color)
        .text(row.label, totalsX + padX, ty + top, { width: labelW });
      doc
        .font(valueFont)
        .fontSize(size)
        .fillColor(valueColor)
        .text(row.value, totalsX + padX + labelW, ty + top, {
          width: valueW,
          align: "right",
        });

      ty += h;

      if (!row.kind) {
        doc
          .moveTo(totalsX, ty)
          .lineTo(totalsX + halfW, ty)
          .lineWidth(0.75)
          .strokeColor(C.soft)
          .stroke();
      }
    });


    doc.switchToPage(doc.bufferedPageRange().start + leftPage - 1);
    y = leftPage - 1 === pageOfSummary ? Math.max(ty, leftY) : leftY;

    // ---------------------------------------------------------------
    // Footer and signature
    // ---------------------------------------------------------------

    const signW = 131;
    const footerH = 20 + 10.5 + 6 + 28.5 + 4.5 + 6 + 6;
    y += 20;
    ensure(footerH - 20);

    doc
      .moveTo(LEFT, y)
      .lineTo(RIGHT, y)
      .lineWidth(0.75)
      .strokeColor(C.line)
      .stroke();
    y += 10.5;

    const signX = RIGHT - signW;
    doc
      .font(BOLD)
      .fontSize(6)
      .fillColor(C.navy)
      .text(`For ${company}`, signX, y, { width: signW, align: "center" });
    const lineY = doc.y + 28.5;
    doc
      .moveTo(signX, lineY)
      .lineTo(RIGHT, lineY)
      .lineWidth(0.75)
      .strokeColor(C.sign)
      .stroke();
    eyebrow("Authorised signatory", signX, lineY + 4.5, {
      width: signW,
      align: "center",
      color: C.navy,
    });

    doc
      .font(REGULAR)
      .fontSize(6)
      .fillColor(C.label)
      .text("This is a computer-generated document.", LEFT, lineY + 4.5, {
        width: W - signW - 15,
      });

    // Number the pages when there's more than one.
    const range = doc.bufferedPageRange();
    if (range.count > 1) {
      for (let i = 0; i < range.count; i += 1) {
        doc.switchToPage(range.start + i);
        doc
          .font(REGULAR)
          .fontSize(6)
          .fillColor(C.label)
          .text(`Page ${i + 1} of ${range.count}`, LEFT, PAGE_H - 22, {
            width: W,
            align: "center",
            lineBreak: false,
          });
      }
    }

    doc.end();
  });
}

module.exports = { createInvoicePdf, upiPayLink };
