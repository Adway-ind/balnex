const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { createInvoicePdf } = require("../services/invoicePdfService");
const { sendEmailReminder } = require("../services/emailReminderService");
const { getPendingBalance } = require("../services/pendingBalanceService");
const requirePlatformFeature = require("../middleware/requirePlatformFeature");
const { loadBalanceLines } = require("../services/tallyBalanceLines");

router.use(requireAuth);

router.get("/invoice-pdf/:invoiceId", async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const businessId = req.user.businessId;

    if (!/^\d+$/.test(invoiceId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid invoice ID.",
      });
    }

    const [rows] = await pool.execute(
      `SELECT
         i.*,
         b.name AS business_name,
         b.email AS business_email,
         b.phone AS business_phone,
         b.address AS business_address,
         b.logo_url AS business_logo_url,
         c.name AS customer_name,
         c.phone AS customer_phone,
         c.email AS customer_email,

         COALESCE(i.supplier_gstin, bs.gstin)
           AS supplier_gstin,

         COALESCE(i.supplier_legal_name, bs.gst_legal_name)
           AS supplier_legal_name,

         COALESCE(i.supplier_trade_name, bs.gst_trade_name)
           AS supplier_trade_name,

         COALESCE(
           i.supplier_registered_address,
           bs.gst_registered_address,
           b.address
         ) AS supplier_registered_address,

         COALESCE(
           i.supplier_state_code,
           SUBSTRING(COALESCE(i.supplier_gstin, bs.gstin), 1, 2)
         ) AS supplier_state_code,

         COALESCE(p.total_paid, 0) AS total_paid,

         CASE
              WHEN i.status = 'CANCELLED' THEN 0
              ELSE GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0)
            END AS outstanding_balance

       FROM invoices i

       INNER JOIN businesses b
         ON b.id = i.business_id

       INNER JOIN customers c
         ON c.id = i.customer_id
        AND c.business_id = i.business_id

       LEFT JOIN business_settings bs
         ON bs.business_id = i.business_id

       LEFT JOIN (
         SELECT invoice_id, SUM(amount) AS total_paid
         FROM payments
         GROUP BY invoice_id
       ) p ON p.invoice_id = i.id

       WHERE i.id = ?
         AND i.business_id = ?

       LIMIT 1`,
      [invoiceId, businessId]
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found.",
      });
    }

    const invoice = rows[0];


      if (String(invoice.status || "").trim().toUpperCase() === "CANCELLED") {
        return res.status(409).json({
          success: false,
          code: "INVOICE_CANCELLED",
          message: "Payment reminder emails cannot be sent for a cancelled invoice.",
        });
      }
    const [items] = await pool.execute(
      `SELECT *
       FROM invoice_items
       WHERE invoice_id = ?
       ORDER BY id`,
      [invoice.id]
    );

    invoice.cgst_total = items.reduce(
      (sum, item) => sum + Number(item.cgst_amount || 0),
      0
    );

    invoice.sgst_total = items.reduce(
      (sum, item) => sum + Number(item.sgst_amount || 0),
      0
    );

    invoice.igst_total = items.reduce(
      (sum, item) => sum + Number(item.igst_amount || 0),
      0
    );

    // Only add this when the user chooses to show it.
    const pending =
      req.query.show_pending === "1"
        ? await getPendingBalance({ businessId, invoiceId: invoice.id })
        : null;

    // An opening balance from Tally lists the bills behind it.
    if (invoice.invoice_type === "OPENING_BALANCE") {
      invoice.tally_lines = await loadBalanceLines(invoice.id);
    }

    const pdfBuffer = await createInvoicePdf(invoice, items, pending);

    const safeInvoiceNumber = String(
      invoice.invoice_number || invoice.id
    )
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .slice(0, 80);

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="invoice-${safeInvoiceNumber}.pdf"`
    );

    res.setHeader("Cache-Control", "private, no-store");

    return res.status(200).send(pdfBuffer);
  } catch (error) {
    console.error("Invoice PDF generation error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to generate invoice PDF.",
    });
  }
});

/**
 * POST /api/email/remind/:invoiceId
 *
 * Trial allowance: two email reminders per business.
 * Trial and paid subscriptions must be within their valid periods.
 */

router.post(
  "/remind/:invoiceId",
  requirePlatformFeature("EMAIL"),
  async (req, res) => {
    const result = await sendEmailReminder({
      businessId: req.user.businessId,
      invoiceId: req.params.invoiceId,
      userId: req.user.userId,
      showPending: req.body?.show_pending === true,
    });

    return res.status(result.status).json(result.body);
  }
);

module.exports = router;