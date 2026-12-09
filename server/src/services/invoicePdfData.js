const pool = require("../config/db");
const { loadBalanceLines } = require("./tallyBalanceLines");

/**
 * Everything an invoice PDF shows: the invoice with the shop's and
 * customer's details, what's been paid, and its items. Returns
 * { invoice, items }, or null if this business has no such invoice.
 */
async function loadInvoiceForPdf(invoiceId, businessId) {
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
    [invoiceId, businessId],
  );

  if (!rows.length) return null;
  const invoice = rows[0];

  const [items] = await pool.execute(
    `SELECT *
     FROM invoice_items
     WHERE invoice_id = ?
     ORDER BY id`,
    [invoice.id],
  );

  const total = (field) =>
    items.reduce((sum, item) => sum + Number(item[field] || 0), 0);
  invoice.cgst_total = total("cgst_amount");
  invoice.sgst_total = total("sgst_amount");
  invoice.igst_total = total("igst_amount");

  // An opening balance from Tally lists the bills behind it.
  if (invoice.invoice_type === "OPENING_BALANCE") {
    invoice.tally_lines = await loadBalanceLines(invoice.id);
  }

  return { invoice, items };
}

/** "invoice-INV-0021.pdf", safe to use as a file name. */
const pdfFileName = (invoice) =>
  `invoice-${String(invoice.invoice_number || invoice.id)
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .slice(0, 80)}.pdf`;

module.exports = { loadInvoiceForPdf, pdfFileName };
