const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { previewInvoice } = require("../services/gst/invoicePreview");
const { createInvoicePdf } = require("../services/invoicePdfService");
const {
  claimRequest,
  commitRequest,
  protectRequest,
  replyIfSaved,
  saveReply,
} = require("../middleware/requestKey");

// Quotations are price quotes. They aren't bills: they don't change stock,
// don't count towards plan limits, and have no payments. "Make invoice" fills
// in the New invoice form, and saving that bill marks the quote as invoiced.

const router = express.Router();
router.use(requireAuth);

const TYPES = ["GST_TAX_INVOICE", "NON_GST_INVOICE", "BILL_OF_SUPPLY"];
const TREATMENTS = [
  "TAXABLE",
  "EXEMPT",
  "NIL_RATED",
  "NON_GST",
  "COMPOSITION_SUPPLY",
];
const QUANTITY = /^\d{1,8}(?:\.\d{1,3})?$/;
const MONEY = /^\d{1,10}(?:\.\d{1,2})?$/;
const MAX_ITEMS = 100;
const MAX_FORM = 200000;

const quoteNumber = (seq) => `QT-${String(seq).padStart(4, "0")}`;

const readId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** Today in India, as YYYY-MM-DD. */
const today = () =>
  new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** Shown status. Expired isn't stored: it comes from the valid-till date. */
function shownStatus(quote, day = today()) {
  const valid = quote.valid_until ? String(quote.valid_until).slice(0, 10) : "";
  if (quote.status === "OPEN" && valid && valid < day) return "EXPIRED";
  return quote.status;
}

const fail = (res, status, message, extra = {}) =>
  res.status(status).json({ success: false, message, ...extra });

/** Check the quote. Return the cleaned details, or an error message. */
function readQuote(body) {
  const customerId = readId(body.customer_id);
  if (!customerId) return { error: "Choose a customer." };
  if (!TYPES.includes(body.invoice_type)) {
    return { error: "Choose an invoice type." };
  }

  const quoteDate = body.quote_date ?? today();
  if (!validDate(quoteDate)) return { error: "Choose a valid quote date." };

  const validUntil = body.valid_until || null;
  if (validUntil && (!validDate(validUntil) || validUntil < quoteDate)) {
    return { error: "The valid-till date can't be before the quote date." };
  }

  if (!Array.isArray(body.items) || !body.items.length) {
    return { error: "Add at least one item." };
  }
  if (body.items.length > MAX_ITEMS) {
    return { error: `A quotation can have at most ${MAX_ITEMS} items.` };
  }

  const items = [];
  for (const [index, item] of body.items.entries()) {
    const name = `item ${index + 1}`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { error: `Check ${name}.` };
    }
    const description =
      typeof item.description === "string" ? item.description.trim() : "";
    if (!description || description.length > 255) {
      return { error: `Enter a description of at most 255 characters for ${name}.` };
    }
    if (!QUANTITY.test(String(item.quantity)) || Number(item.quantity) <= 0) {
      return { error: `Enter a quantity above 0 for ${name}.` };
    }
    if (!MONEY.test(String(item.unit_price))) {
      return { error: `Enter a valid price for ${name}.` };
    }
    if (!TREATMENTS.includes(item.tax_treatment)) {
      return { error: `Choose a tax type for ${name}.` };
    }
    const hsn = item.hsn_sac_code ? String(item.hsn_sac_code).trim() : "";
    if (hsn && !/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) {
      return { error: `The HSN/SAC code for ${name} must have 4, 6 or 8 digits.` };
    }

    items.push({
      service_id: readId(item.service_id),
      product_id: readId(item.product_id),
      description,
      hsn_sac_code: hsn || null,
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      tax_treatment: item.tax_treatment,
      tax_rate: Number(item.tax_rate) || 0,
    });
  }

  const discount = body.discount_value ?? 0;
  if (!MONEY.test(String(discount))) return { error: "Enter a valid discount." };

  const deliveryState = /^\d{2}$/.test(String(body.delivery_state_code ?? ""))
    ? String(body.delivery_state_code)
    : null;
  const deliveryAddress =
    typeof body.delivery_address === "string"
      ? body.delivery_address.trim().slice(0, 500) || null
      : null;
  const notes =
    typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) || null : null;

  let form = null;
  if (body.form !== undefined && body.form !== null) {
    form = JSON.stringify(body.form);
    if (form.length > MAX_FORM) return { error: "This quotation is too large." };
  }

  return {
    customerId,
    invoiceType: body.invoice_type,
    billReason:
      body.invoice_type === "BILL_OF_SUPPLY" && body.bill_of_supply_reason
        ? String(body.bill_of_supply_reason).slice(0, 40)
        : null,
    quoteDate,
    validUntil,
    items,
    discount: Number(discount),
    deliveryState,
    deliveryAddress,
    notes,
    form,
  };
}

const LIST_FILTERS = {
  ALL: "",
  OPEN: "AND q.status = 'OPEN' AND (q.valid_until IS NULL OR q.valid_until >= ?)",
  EXPIRED: "AND q.status = 'OPEN' AND q.valid_until < ?",
  ACCEPTED: "AND q.status = 'ACCEPTED'",
  INVOICED: "AND q.status = 'INVOICED'",
  CANCELLED: "AND q.status = 'CANCELLED'",
};

// GET /api/quotations?status=ALL|OPEN|EXPIRED|ACCEPTED|INVOICED|CANCELLED
router.get("/", async (req, res) => {
  const status = String(req.query.status || "ALL").toUpperCase();
  if (!(status in LIST_FILTERS)) return fail(res, 400, "Unknown status filter.");

  const day = today();
  const params = [req.user.businessId];
  if (status === "OPEN" || status === "EXPIRED") params.push(day);

  try {
    const [rows] = await pool.execute(
      `SELECT q.id, q.quote_number, q.customer_id, q.status, q.invoice_type,
              DATE_FORMAT(q.quote_date, '%Y-%m-%d') AS quote_date,
              DATE_FORMAT(q.valid_until, '%Y-%m-%d') AS valid_until,
              q.total_amount, q.invoice_id, q.created_at,
              c.name AS customer_name, c.phone AS customer_phone,
              i.invoice_number
         FROM quotations q
         LEFT JOIN customers c
           ON c.id = q.customer_id AND c.business_id = q.business_id
         LEFT JOIN invoices i
           ON i.id = q.invoice_id AND i.business_id = q.business_id
        WHERE q.business_id = ? ${LIST_FILTERS[status]}
        ORDER BY q.seq DESC
        LIMIT 500`,
      params,
    );

    return res.json({
      success: true,
      data: rows.map((row) => ({ ...row, shown_status: shownStatus(row, day) })),
    });
  } catch (error) {
    console.error("List quotations error:", error.message);
    return fail(res, 500, "Unable to load quotations.");
  }
});

async function loadQuote(db, businessId, id, lock = false) {
  const [rows] = await db.execute(
    `SELECT q.*,
            DATE_FORMAT(q.quote_date, '%Y-%m-%d') AS quote_date,
            DATE_FORMAT(q.valid_until, '%Y-%m-%d') AS valid_until
       FROM quotations q
      WHERE q.id = ? AND q.business_id = ?
      LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [id, businessId],
  );
  return rows[0] || null;
}

// GET /api/quotations/:id
router.get("/:id", async (req, res) => {
  const id = readId(req.params.id);
  if (!id) return fail(res, 400, "Invalid quotation.");

  try {
    const quote = await loadQuote(pool, req.user.businessId, id);
    if (!quote) return fail(res, 404, "Quotation not found.");

    const { items_json: items, form_json: form, ...rest } = quote;
    return res.json({
      success: true,
      data: {
        ...rest,
        shown_status: shownStatus(quote),
        items: JSON.parse(items),
        form: form ? JSON.parse(form) : null,
      },
    });
  } catch (error) {
    console.error("Get quotation error:", error.message);
    return fail(res, 500, "Unable to load this quotation.");
  }
});

// POST /api/quotations
router.post("/", protectRequest("CREATE_QUOTE"), async (req, res) => {
  const quote = readQuote(req.body || {});
  if (quote.error) return fail(res, 400, quote.error);

  const businessId = req.user.businessId;
  let connection;

  try {
    const [[customer]] = await pool.execute(
      `SELECT id FROM customers
        WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
      [quote.customerId, businessId],
    );
    if (!customer) return fail(res, 400, "Choose a customer.");

    if (quote.invoiceType === "GST_TAX_INVOICE") {
      const [[settings]] = await pool.execute(
        `SELECT gstin, gst_registration_type, gst_verification_status
           FROM business_settings WHERE business_id = ?`,
        [businessId],
      );
      if (
        settings?.gst_registration_type !== "REGULAR" ||
        !settings.gstin ||
        settings.gst_verification_status !== "VERIFIED"
      ) {
        return fail(
          res,
          400,
          "A verified regular GST registration is required for a GST quotation.",
        );
      }
    }

    // The API works out the totals and GST, the same way as for bills.
    const totals = await previewInvoice(businessId, {
      customer_id: quote.customerId,
      invoice_type: quote.invoiceType,
      delivery_state_code: quote.deliveryState,
      discount_value: quote.discount,
      items: quote.items,
    });
    if (totals.total === null || !totals.lines) {
      return fail(res, 400, totals.message || "Balnex couldn't work out the GST.");
    }
    if (quote.discount > totals.subtotal) {
      return fail(res, 400, "The discount can't be more than the subtotal.");
    }
    if (!(totals.total > 0)) {
      return fail(res, 400, "The quotation total must be more than 0.");
    }
    const expected = req.body.expected_total;
    if (
      expected !== undefined &&
      expected !== null &&
      Math.round(Number(expected) * 100) !== Math.round(totals.total * 100)
    ) {
      return fail(res, 409, "The total changed. Check the quotation and save it again.", {
        code: "TOTAL_CHANGED",
      });
    }

    const items = quote.items.map((item, index) => ({
      ...item,
      ...totals.lines[index],
    }));

    connection = await pool.getConnection();
    await connection.beginTransaction();
    await claimRequest(connection, req);

    // Lock this shop's quotes, so two saves can't get the same number.
    await connection.execute("SELECT id FROM businesses WHERE id = ? FOR UPDATE", [
      businessId,
    ]);
    const [[{ last }]] = await connection.execute(
      "SELECT COALESCE(MAX(seq), 0) AS last FROM quotations WHERE business_id = ?",
      [businessId],
    );
    const seq = Number(last) + 1;
    const number = quoteNumber(seq);

    const [result] = await connection.execute(
      `INSERT INTO quotations
         (business_id, customer_id, seq, quote_number, quote_date, valid_until,
          invoice_type, bill_of_supply_reason, delivery_state_code,
          delivery_address, tax_type, subtotal_amount, discount_amount,
          tax_total, cgst_total, sgst_total, igst_total, total_amount,
          items_json, form_json, notes, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        businessId,
        quote.customerId,
        seq,
        number,
        quote.quoteDate,
        quote.validUntil,
        quote.invoiceType,
        quote.billReason,
        quote.deliveryState,
        quote.deliveryAddress,
        totals.tax_type || "NONE",
        totals.subtotal,
        totals.discount,
        totals.tax_total,
        totals.cgst_total,
        totals.sgst_total,
        totals.igst_total,
        totals.total,
        JSON.stringify(items),
        quote.form,
        quote.notes,
        req.user.userId || null,
      ],
    );

    const reply = {
      success: true,
      message: `Quotation ${number} saved.`,
      data: {
        id: result.insertId,
        quote_number: number,
        customer_id: quote.customerId,
        quote_date: quote.quoteDate,
        valid_until: quote.validUntil,
        status: "OPEN",
        total_amount: totals.total.toFixed(2),
      },
    };

    await saveReply(connection, req, reply);
    await commitRequest(connection, req);
    return res.status(201).json(reply);
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (await replyIfSaved(error, req, res)) return;

    console.error("Create quotation error:", error);
    if (error.commitFailed || req.savedRequest?.mayBeSaved) {
      return fail(res, 500, "Balnex couldn't confirm this quotation. Check Quotations before you try again.", {
        code: "QUOTE_NOT_CONFIRMED",
      });
    }
    return fail(res, 500, "Unable to save this quotation.");
  } finally {
    if (connection) connection.release();
  }
});

// The shop can mark a quote as accepted, open again, or cancelled. An invoiced
// quote can't change.
const NEXT_STATUS = {
  OPEN: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["OPEN", "CANCELLED"],
  CANCELLED: ["OPEN"],
  INVOICED: [],
};

// POST /api/quotations/:id/status  { status }
router.post("/:id/status", async (req, res) => {
  const id = readId(req.params.id);
  const status = String(req.body?.status || "");
  if (!id) return fail(res, 400, "Invalid quotation.");

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const quote = await loadQuote(connection, req.user.businessId, id, true);
    if (!quote) {
      await connection.rollback();
      return fail(res, 404, "Quotation not found.");
    }
    if (!NEXT_STATUS[quote.status].includes(status)) {
      await connection.rollback();
      return fail(
        res,
        409,
        quote.status === "INVOICED"
          ? "This quotation is already invoiced."
          : "This quotation can't be changed to that status.",
      );
    }

    await connection.execute("UPDATE quotations SET status = ? WHERE id = ?", [
      status,
      id,
    ]);
    await connection.commit();

    const updated = { ...quote, status };
    return res.json({
      success: true,
      data: { id, status, shown_status: shownStatus(updated) },
    });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    console.error("Quotation status error:", error.message);
    return fail(res, 500, "Unable to change this quotation.");
  } finally {
    if (connection) connection.release();
  }
});

// GET /api/quotations/:id/pdf
router.get("/:id/pdf", async (req, res) => {
  const id = readId(req.params.id);
  if (!id) return fail(res, 400, "Invalid quotation.");

  try {
    const [rows] = await pool.execute(
      `SELECT q.*,
              DATE_FORMAT(q.quote_date, '%Y-%m-%d') AS quote_date,
              DATE_FORMAT(q.valid_until, '%Y-%m-%d') AS valid_until,
              b.name AS business_name, b.email AS business_email,
              b.phone AS business_phone, b.address AS business_address,
              b.logo_url AS business_logo_url,
              bs.gstin AS supplier_gstin,
              bs.gst_legal_name AS supplier_legal_name,
              bs.gst_trade_name AS supplier_trade_name,
              COALESCE(bs.gst_registered_address, b.address)
                AS supplier_registered_address,
              c.name AS customer_name, c.phone AS customer_phone,
              c.gstin AS recipient_gstin,
              CASE WHEN c.gstin <> '' THEN COALESCE(c.gst_registered_address, c.billing_address)
                   ELSE c.billing_address END
                AS recipient_registered_address,
              c.state_code AS recipient_state_code,
              c.state_name AS recipient_state_name
         FROM quotations q
         JOIN businesses b ON b.id = q.business_id
         LEFT JOIN business_settings bs ON bs.business_id = q.business_id
         LEFT JOIN customers c
           ON c.id = q.customer_id AND c.business_id = q.business_id
        WHERE q.id = ? AND q.business_id = ?
        LIMIT 1`,
      [id, req.user.businessId],
    );
    if (!rows.length) return fail(res, 404, "Quotation not found.");

    const quote = rows[0];
    const items = JSON.parse(quote.items_json);
    const pdf = await createInvoicePdf(
      {
        ...quote,
        is_quotation: true,
        invoice_number: quote.quote_number,
        invoice_date: quote.quote_date,
        due_date: null,
        payment_details_enabled: 0,
      },
      items,
      null,
    );

    const safe = String(quote.quote_number).replace(/[^a-zA-Z0-9_-]/g, "-");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="quotation-${safe}.pdf"`);
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).send(pdf);
  } catch (error) {
    console.error("Quotation PDF error:", error);
    return fail(res, 500, "Unable to make the quotation PDF.");
  }
});

/**
 * Mark a quote as invoiced inside the bill's transaction. Throws a plain Error
 * (a rule error) if it can't be.
 */
async function markInvoiced(connection, { businessId, quotationId, customerId, invoiceId }) {
  const quote = await loadQuote(connection, businessId, quotationId, true);
  if (!quote) throw new Error("Quotation not found.");
  if (quote.status === "INVOICED" || quote.invoice_id) {
    throw Object.assign(new Error("This quotation is already invoiced."), {
      quoteInvoiced: true,
    });
  }
  if (quote.status === "CANCELLED") {
    throw new Error("This quotation is cancelled. Open it again first.");
  }
  if (Number(quote.customer_id) !== Number(customerId)) {
    throw new Error("The bill must be for the same customer as the quotation.");
  }
  await connection.execute(
    "UPDATE quotations SET status = 'INVOICED', invoice_id = ? WHERE id = ?",
    [invoiceId, quotationId],
  );
}

module.exports = router;
module.exports.markInvoiced = markInvoiced;
module.exports.shownStatus = shownStatus;
module.exports.readQuote = readQuote;
