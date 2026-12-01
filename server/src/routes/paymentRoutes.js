
const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");

router.use(requireAuth);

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
        notes
      }))
      .digest("hex");

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    // Lock invoice first. This serializes payment requests
    // against the same invoice.
    const [invoiceRows] = await connection.execute(
      `SELECT id, total_amount, status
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

    if (paymentAmount > outstanding + 0.000001) {
      await connection.rollback();
      transactionStarted = false;

      return res.status(400).json({
        success: false,
        message: `Payment exceeds outstanding balance of ${outstanding.toFixed(2)}.`
      });
    }

    const newTotalPaid = Number(
      (totalPaid + paymentAmount).toFixed(2)
    );

    const newStatus =
      newTotalPaid >= Number(invoice.total_amount)
        ? "PAID"
        : "PARTIAL";

    const responseBody = buildPaymentResponse({
      id: null,
      invoice_id: invoiceId,
      amount: paymentAmount,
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
        paymentAmount,
        payment_method,
        dateValue,
        notes,
        idempotencyKey,
        requestHash
      ]
    );

    responseBody.data.id = insertResult.insertId;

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

module.exports = router;
