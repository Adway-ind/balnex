
const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { hasAdvances, keepAdvance } = require("../services/customerAdvances");

router.use(requireAuth);

// The shop must agree to keep extra money, so a mistyped amount is caught.
const NOT_READY = {
  code: "ADVANCES_NOT_READY",
  message:
    "Balnex can't keep extra money yet. It needs the customer advances database update. Enter the balance or less."
};

const ALLOWED_PAYMENT_METHODS = [
  "CASH",
  "BANK_TRANSFER",
  "UPI",
  "CARD",
  "OTHER"
];

function buildPaymentResponse(data) {
  return {
    success: true,
    message: "Payment recorded successfully",
    data
  };
}

// GET invoice payments
router.get("/invoices/:id/payments", async (req, res) => {
  try {
    const invoiceId = Number(req.params.id);

    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid invoice ID"
      });
    }

    const [invoiceRows] = await pool.execute(
      `SELECT id FROM invoices
       WHERE id = ? AND business_id = ?`,
      [invoiceId, req.user.businessId]
    );

    if (!invoiceRows.length) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found"
      });
    }

    const [payments] = await pool.execute(
      `SELECT id, invoice_id, amount, payment_method,
              payment_date, notes, created_at
       FROM payments
       WHERE invoice_id = ?
       ORDER BY payment_date DESC, id DESC`,
      [invoiceId]
    );

    return res.json({
      success: true,
      data: payments
    });
  } catch (error) {
    console.error("Get invoice payments error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch invoice payments"
    });
  }
});

// POST invoice payment with idempotency protection
router.post("/invoices/:id/payments", async (req, res) => {
  let connection;
  let transactionStarted = false;

  try {
    const invoiceId = Number(req.params.id);
    const {
      amount,
      payment_method,
      payment_date,
      notes = null
    } = req.body || {};
    const keepExtra = req.body?.keep_advance === true;

    const idempotencyKey = req.get("Idempotency-Key");

    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid invoice ID"
      });
    }

    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.length < 16 ||
      idempotencyKey.length > 100 ||
      !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_IDEMPOTENCY_KEY",
        message: "A valid Idempotency-Key header is required."
      });
    }

    if (
      amount === undefined ||
      amount === null ||
      amount === "" ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(amount)) ||
      !Number.isFinite(Number(amount)) ||
      Number(amount) <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid payment amount with up to 2 decimal places."
      });
    }

    if (!ALLOWED_PAYMENT_METHODS.includes(payment_method)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment method."
      });
    }

    if (
      notes !== null &&
      (typeof notes !== "string" || notes.length > 255)
    ) {
      return res.status(400).json({
        success: false,
        message: "Notes must be 255 characters or fewer."
      });
    }

    const dateValue =
      payment_date || new Date().toISOString().slice(0, 10);

    if (
      typeof dateValue !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dateValue) ||
      Number.isNaN(Date.parse(`${dateValue}T00:00:00Z`)) ||
      new Date(`${dateValue}T00:00:00Z`).toISOString().slice(0, 10) !== dateValue
    ) {
      return res.status(400).json({
        success: false,
        message: "payment_date must be a valid YYYY-MM-DD date."
      });
    }

    const paymentAmount = Number(Number(amount).toFixed(2));

    const requestHash = crypto
      .createHash("sha256")
      .update(JSON.stringify({
        amount: paymentAmount,
        payment_method,
        payment_date: dateValue,
        notes,
        ...(keepExtra ? { keep_advance: true } : {})
      }))
      .digest("hex");

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    // Lock invoice first. This serializes payment requests
    // against the same invoice.
    const [invoiceRows] = await connection.execute(
      `SELECT id, customer_id, total_amount, status
       FROM invoices
       WHERE id = ? AND business_id = ?
       FOR UPDATE`,
      [invoiceId, req.user.businessId]
    );

    if (!invoiceRows.length) {
      await connection.rollback();
      transactionStarted = false;

      return res.status(404).json({
        success: false,
        message: "Invoice not found"
      });
    }

    const invoice = invoiceRows[0];

    if (invoice.status === "CANCELLED") {
      await connection.rollback();
      transactionStarted = false;

      return res.status(409).json({
        success: false,
        code: "INVOICE_CANCELLED",
        message: "Payments cannot be recorded against a cancelled invoice."
      });
    }

    // Check for an existing request BEFORE checking balance.
    const [existingRows] = await connection.execute(
      `SELECT idempotency_request_hash, idempotency_response
       FROM payments
       WHERE invoice_id = ? AND idempotency_key = ?
       LIMIT 1`,
      [invoiceId, idempotencyKey]
    );

    if (existingRows.length) {
      const existing = existingRows[0];

      await connection.rollback();
      transactionStarted = false;

      if (existing.idempotency_request_hash !== requestHash) {
        return res.status(409).json({
          success: false,
          code: "IDEMPOTENCY_KEY_REUSED",
          message: "This Idempotency-Key was already used with different payment details."
        });
      }

      if (!existing.idempotency_response) {
        return res.status(409).json({
          success: false,
          code: "IDEMPOTENCY_RESPONSE_UNAVAILABLE",
          message: "The original payment response is unavailable. Please contact support."
        });
      }

      return res.status(200).json(
        JSON.parse(existing.idempotency_response)
      );
    }

    const [[paymentSummary]] = await connection.execute(
      `SELECT COALESCE(SUM(amount), 0) AS total_paid
       FROM payments
       WHERE invoice_id = ?`,
      [invoiceId]
    );

    const totalPaid = Number(paymentSummary.total_paid || 0);
    const outstanding = Math.max(
      0,
      Number(invoice.total_amount) - totalPaid
    );

    const extraPaise = Math.max(0, toPaise(paymentAmount) - toPaise(outstanding));

    if (extraPaise > 0) {
      const refuse = async (body) => {
        await connection.rollback();
        transactionStarted = false;
        return res.status(400).json({ success: false, ...body });
      };

      // An advance is always the extra part of a payment on a bill.
      if (!keepExtra || toPaise(outstanding) <= 0) {
        return refuse({
          code: "PAYMENT_ABOVE_BALANCE",
          message: `Payment exceeds outstanding balance of ${outstanding.toFixed(2)}.`
        });
      }

      if (!(await hasAdvances(connection))) return refuse(NOT_READY);

      // Pay the customer's other bills before keeping money for the next one.
      const [[others]] = await connection.execute(
        `SELECT COALESCE(SUM(
                  GREATEST(0, i.total_amount - COALESCE(p.total_paid, 0))
                ), 0) AS owed
           FROM invoices i
           LEFT JOIN (
             SELECT invoice_id, SUM(amount) AS total_paid
               FROM payments
              GROUP BY invoice_id
           ) p ON p.invoice_id = i.id
          WHERE i.business_id = ? AND i.customer_id = ?
            AND i.id <> ? AND i.status <> 'CANCELLED'`,
        [req.user.businessId, invoice.customer_id, invoiceId]
      );

      if (toPaise(others.owed) > 0) {
        return refuse({
          code: "OTHER_BILLS_UNPAID",
          message: `This customer still owes ${Number(others.owed).toFixed(2)} on other bills. Choose "Several invoices" to pay those with the extra money.`
        });
      }
    }

    // What goes on this bill. Any extra is kept as the customer's advance.
    const appliedAmount = fromPaise(toPaise(paymentAmount) - extraPaise);

    const newTotalPaid = Number(
      (totalPaid + appliedAmount).toFixed(2)
    );

    const newStatus =
      newTotalPaid >= Number(invoice.total_amount)
        ? "PAID"
        : "PARTIAL";

    const responseBody = buildPaymentResponse({
      id: null,
      invoice_id: invoiceId,
      amount: appliedAmount,
      payment_method,
      payment_date: dateValue,
      total_paid: newTotalPaid,
      outstanding_balance: Math.max(
        0,
        Number(invoice.total_amount) - newTotalPaid
      ),
      invoice_status: newStatus
    });

    // Insert payment and its idempotency data atomically.
    const [insertResult] = await connection.execute(
      `INSERT INTO payments (
        invoice_id,
        amount,
        payment_method,
        payment_date,
        notes,
        idempotency_key,
        idempotency_request_hash,
        idempotency_response
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        invoiceId,
        appliedAmount,
        payment_method,
        dateValue,
        notes,
        idempotencyKey,
        requestHash
      ]
    );

    responseBody.data.id = insertResult.insertId;

    if (extraPaise > 0) {
      const advancePaise = await keepAdvance(connection, {
        businessId: req.user.businessId,
        customerId: invoice.customer_id,
        invoiceId,
        paymentId: insertResult.insertId,
        paise: extraPaise,
        userId: req.user.userId
      });

      responseBody.data.amount_received = paymentAmount;
      responseBody.data.advance_kept = fromPaise(extraPaise);
      responseBody.data.customer_advance = fromPaise(advancePaise);
    }

    await connection.execute(
      `UPDATE invoices
       SET status = ?
       WHERE id = ? AND business_id = ?`,
      [newStatus, invoiceId, req.user.businessId]
    );

    await connection.execute(
      `UPDATE payments
       SET idempotency_response = ?
       WHERE id = ? AND invoice_id = ?`,
      [
        JSON.stringify(responseBody),
        insertResult.insertId,
        invoiceId
      ]
    );

    await connection.commit();
    transactionStarted = false;

    return res.status(201).json(responseBody);

  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Payment rollback error:", rollbackError.message);
      }
    }

    // Unique-index protection is the final safeguard against
    // concurrent duplicate keys.
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        code: "DUPLICATE_PAYMENT_REQUEST",
        message: "This payment request has already been processed. Retry with the same key to retrieve its result."
      });
    }

    console.error("Record invoice payment error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to record payment"
    });
  } finally {
    if (connection) connection.release();
  }
});

/**
 * Split one amount across a customer's unpaid invoices, newest or oldest
 * first. Works in paise so the parts always add up to the amount.
 */
function splitPayment(invoices, amountPaise, order) {
  const sorted = [...invoices].sort((a, b) => {
    const byDate =
      String(a.invoice_date).localeCompare(String(b.invoice_date)) ||
      a.id - b.id;
    return order === "newest" ? -byDate : byDate;
  });

  let left = amountPaise;
  const parts = [];

  for (const invoice of sorted) {
    if (left <= 0) break;
    if (invoice.outstandingPaise <= 0) continue;

    const paise = Math.min(left, invoice.outstandingPaise);
    parts.push({ invoice, paise });
    left -= paise;
  }

  return { parts, left };
}

const toPaise = (value) => Math.round(Number(value || 0) * 100);
const fromPaise = (paise) => Number((paise / 100).toFixed(2));

// Ignores the time of day, which the database adds to a date.
const dateKey = (value) =>
  value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
    : String(value || "").slice(0, 10);

// POST one payment that covers several of a customer's invoices.
router.post("/invoice-payments/split", async (req, res) => {
  let connection;
  let transactionStarted = false;

  const fail = async (status, body) => {
    if (connection && transactionStarted) {
      await connection.rollback();
      transactionStarted = false;
    }
    return res.status(status).json({ success: false, ...body });
  };

  try {
    const {
      customer_id,
      amount,
      order = "newest",
      payment_method,
      payment_date,
      notes = null
    } = req.body || {};
    const keepExtra = req.body?.keep_advance === true;

    const customerId = Number(customer_id);
    const idempotencyKey = req.get("Idempotency-Key");

    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return fail(400, { message: "Choose a customer." });
    }

    // Each part gets this key plus ":1", ":2" and so on, which must fit
    // in 100 characters.
    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.length < 16 ||
      idempotencyKey.length > 90 ||
      !/^[A-Za-z0-9._-]+$/.test(idempotencyKey)
    ) {
      return fail(400, {
        code: "INVALID_IDEMPOTENCY_KEY",
        message: "A valid Idempotency-Key header is required."
      });
    }

    if (
      amount === undefined ||
      amount === null ||
      amount === "" ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(amount)) ||
      !(Number(amount) > 0)
    ) {
      return fail(400, {
        message: "Enter a valid payment amount with up to 2 decimal places."
      });
    }

    if (!["newest", "oldest"].includes(order)) {
      return fail(400, { message: "Choose newest or oldest bill first." });
    }

    if (!ALLOWED_PAYMENT_METHODS.includes(payment_method)) {
      return fail(400, { message: "Invalid payment method." });
    }

    if (
      notes !== null &&
      (typeof notes !== "string" || notes.length > 255)
    ) {
      return fail(400, { message: "Notes must be 255 characters or fewer." });
    }

    const dateValue =
      payment_date || new Date().toISOString().slice(0, 10);

    if (
      typeof dateValue !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dateValue) ||
      Number.isNaN(Date.parse(`${dateValue}T00:00:00Z`)) ||
      new Date(`${dateValue}T00:00:00Z`).toISOString().slice(0, 10) !== dateValue
    ) {
      return fail(400, {
        message: "payment_date must be a valid YYYY-MM-DD date."
      });
    }

    const amountPaise = toPaise(amount);
    const requestHash = crypto
      .createHash("sha256")
      .update(JSON.stringify({
        split: true,
        customer_id: customerId,
        amount: fromPaise(amountPaise),
        order,
        payment_method,
        payment_date: dateValue,
        notes,
        ...(keepExtra ? { keep_advance: true } : {})
      }))
      .digest("hex");

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [customerRows] = await connection.execute(
      `SELECT id, name FROM customers
       WHERE id = ? AND business_id = ?`,
      [customerId, req.user.businessId]
    );

    if (!customerRows.length) {
      return fail(404, { message: "Customer not found." });
    }

    // Lock the customer's invoices, in ID order so two payments can't
    // wait on each other.
    const [invoiceRows] = await connection.execute(
      `SELECT id, invoice_number, invoice_date, total_amount, status
       FROM invoices
       WHERE business_id = ? AND customer_id = ? AND status <> 'CANCELLED'
       ORDER BY id
       FOR UPDATE`,
      [req.user.businessId, customerId]
    );

    // A repeat of a payment that was already recorded gets the same reply.
    const [existingRows] = await connection.execute(
      `SELECT p.idempotency_request_hash, p.idempotency_response
       FROM payments p
       INNER JOIN invoices i ON i.id = p.invoice_id
       WHERE i.business_id = ? AND p.idempotency_key = ?
       LIMIT 1`,
      [req.user.businessId, `${idempotencyKey}:1`]
    );

    if (existingRows.length) {
      const existing = existingRows[0];

      if (existing.idempotency_request_hash !== requestHash) {
        return fail(409, {
          code: "IDEMPOTENCY_KEY_REUSED",
          message: "This Idempotency-Key was already used with different payment details."
        });
      }

      if (!existing.idempotency_response) {
        return fail(409, {
          code: "IDEMPOTENCY_RESPONSE_UNAVAILABLE",
          message: "The original payment response is unavailable. Please contact support."
        });
      }

      await connection.rollback();
      transactionStarted = false;
      return res.status(200).json(JSON.parse(existing.idempotency_response));
    }

    const paidById = new Map();
    if (invoiceRows.length) {
      const ids = invoiceRows.map((row) => row.id);
      const [paidRows] = await connection.query(
        `SELECT invoice_id, COALESCE(SUM(amount), 0) AS total_paid
         FROM payments
         WHERE invoice_id IN (?)
         GROUP BY invoice_id`,
        [ids]
      );
      paidRows.forEach((row) =>
        paidById.set(Number(row.invoice_id), toPaise(row.total_paid))
      );
    }

    const invoices = invoiceRows.map((row) => {
      const totalPaise = toPaise(row.total_amount);
      const paidPaise = paidById.get(Number(row.id)) || 0;
      return {
        id: Number(row.id),
        invoice_number: row.invoice_number,
        invoice_date: dateKey(row.invoice_date),
        totalPaise,
        paidPaise,
        outstandingPaise: Math.max(0, totalPaise - paidPaise)
      };
    });

    const owedPaise = invoices.reduce(
      (sum, invoice) => sum + invoice.outstandingPaise,
      0
    );

    if (owedPaise <= 0) {
      return fail(400, {
        message: "This customer has no unpaid invoices."
      });
    }

    const extraPaise = Math.max(0, amountPaise - owedPaise);

    if (extraPaise > 0 && !keepExtra) {
      return fail(400, {
        code: "PAYMENT_ABOVE_BALANCE",
        message: `Payment exceeds the customer's outstanding balance of ${fromPaise(owedPaise).toFixed(2)}.`
      });
    }

    if (extraPaise > 0 && !(await hasAdvances(connection))) {
      return fail(400, NOT_READY);
    }

    const { parts } = splitPayment(invoices, amountPaise, order);
    const recorded = [];

    for (const [index, { invoice, paise }] of parts.entries()) {
      const newPaidPaise = invoice.paidPaise + paise;
      const status = newPaidPaise >= invoice.totalPaise ? "PAID" : "PARTIAL";

      const [insertResult] = await connection.execute(
        `INSERT INTO payments (
          invoice_id,
          amount,
          payment_method,
          payment_date,
          notes,
          idempotency_key,
          idempotency_request_hash,
          idempotency_response
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          invoice.id,
          fromPaise(paise),
          payment_method,
          dateValue,
          notes,
          `${idempotencyKey}:${index + 1}`,
          requestHash
        ]
      );

      await connection.execute(
        `UPDATE invoices
         SET status = ?
         WHERE id = ? AND business_id = ?`,
        [status, invoice.id, req.user.businessId]
      );

      recorded.push({
        id: insertResult.insertId,
        invoice_id: invoice.id,
        invoice_number: invoice.invoice_number,
        amount: fromPaise(paise),
        total_paid: fromPaise(newPaidPaise),
        outstanding_balance: fromPaise(
          Math.max(0, invoice.totalPaise - newPaidPaise)
        ),
        invoice_status: status
      });
    }

    const responseBody = buildPaymentResponse({
      customer_id: customerId,
      amount: fromPaise(amountPaise),
      order,
      payment_method,
      payment_date: dateValue,
      payments: recorded,
      customer_outstanding: fromPaise(Math.max(0, owedPaise - amountPaise))
    });

    // Everything is paid, so the rest waits for the next bill. It's saved
    // with the last part of this payment.
    if (extraPaise > 0) {
      const last = recorded.at(-1);
      const advancePaise = await keepAdvance(connection, {
        businessId: req.user.businessId,
        customerId,
        invoiceId: last.invoice_id,
        paymentId: last.id,
        paise: extraPaise,
        userId: req.user.userId
      });

      responseBody.data.advance_kept = fromPaise(extraPaise);
      responseBody.data.customer_advance = fromPaise(advancePaise);
    }

    // The first part keeps the reply, for repeats of this request.
    await connection.execute(
      `UPDATE payments
       SET idempotency_response = ?
       WHERE id = ?`,
      [JSON.stringify(responseBody), recorded[0].id]
    );

    await connection.commit();
    transactionStarted = false;

    return res.status(201).json(responseBody);
  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Split payment rollback error:", rollbackError.message);
      }
    }

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        code: "DUPLICATE_PAYMENT_REQUEST",
        message: "This payment request has already been processed. Retry with the same key to retrieve its result."
      });
    }

    console.error("Record split payment error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to record payment"
    });
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;
module.exports.splitPayment = splitPayment;
