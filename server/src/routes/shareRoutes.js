const express = require("express");
const router = express.Router();
const { createInvoicePdf } = require("../services/invoicePdfService");
const { loadInvoiceForPdf, pdfFileName } = require("../services/invoicePdfData");
const { openShareLink } = require("../services/invoiceShareLinks");

// Public: anyone with a link can open it, so no login. Each link holds a
// long random code; see invoiceShareLinks.js.

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** A small page for when there's no PDF to show. */
function sendNote(res, status, title, text) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  );
  return res
    .status(status)
    .type("html")
    .send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)}</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f7f8;
    font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f1f27}
  main{max-width:420px;margin:24px;padding:28px;background:#fff;border:1px solid #dbe3e8;
    border-radius:14px;text-align:center}
  h1{margin:0 0 8px;font-size:20px}
  p{margin:0;color:#526371;line-height:1.5}
  small{display:block;margin-top:20px;color:#7b8a96}
</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>
<small>Powered by Balnex</small></main></body></html>`);
}

// GET /api/share/i/:token — the invoice's PDF, opened in the browser.
router.get("/i/:token", async (req, res) => {
  try {
    const link = await openShareLink(req.params.token);
    if (!link) {
      return sendNote(
        res,
        404,
        "This link has expired",
        "Invoice links work for 30 days. Ask the shop to send a new one.",
      );
    }

    const loaded = await loadInvoiceForPdf(link.invoiceId, link.businessId);
    if (!loaded) {
      return sendNote(
        res,
        404,
        "Invoice not found",
        "This invoice is no longer available. Please contact the shop.",
      );
    }

    const { invoice, items } = loaded;
    const shop =
      invoice.supplier_trade_name || invoice.business_name || "the shop";
    const number = invoice.invoice_number || `INV-${invoice.id}`;

    if (String(invoice.status || "").toUpperCase() === "CANCELLED") {
      return sendNote(
        res,
        410,
        "Invoice cancelled",
        `Invoice ${number} from ${shop} was cancelled. Please contact the shop if you have questions.`,
      );
    }
    if (Number(invoice.outstanding_balance) <= 0) {
      return sendNote(
        res,
        200,
        "Paid in full",
        `Invoice ${number} from ${shop} has been paid. Thank you.`,
      );
    }

    const pdf = await createInvoicePdf(invoice, items, null);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${pdfFileName(invoice)}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Referrer-Policy", "no-referrer");
    return res.status(200).send(pdf);
  } catch (error) {
    console.error("Shared invoice error:", error.message);
    if (error.code === "ER_NO_SUCH_TABLE") {
      return sendNote(res, 503, "Not available yet", "Invoice links aren't set up on this server yet.");
    }
    return sendNote(res, 500, "Something went wrong", "The invoice couldn't be opened. Please try again later.");
  }
});

module.exports = router;
