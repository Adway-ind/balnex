const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { createInvoicePdf } = require("../services/invoicePdfService");
const { sendEmailReminder } = require("../services/emailReminderService");
const { getPendingBalance } = require("../services/pendingBalanceService");
const requirePlatformFeature = require("../middleware/requirePlatformFeature");
const { loadInvoiceForPdf, pdfFileName } = require("../services/invoicePdfData");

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

    const loaded = await loadInvoiceForPdf(invoiceId, businessId);

    if (!loaded) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found.",
      });
    }

    const { invoice, items } = loaded;

      if (String(invoice.status || "").trim().toUpperCase() === "CANCELLED") {
        return res.status(409).json({
          success: false,
          code: "INVOICE_CANCELLED",
          message: "Payment reminder emails cannot be sent for a cancelled invoice.",
        });
      }
    // Only add this when the user chooses to show it.
    const pending =
      req.query.show_pending === "1"
        ? await getPendingBalance({ businessId, invoiceId: invoice.id })
        : null;

    const pdfBuffer = await createInvoicePdf(invoice, items, pending);

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${pdfFileName(invoice)}"`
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