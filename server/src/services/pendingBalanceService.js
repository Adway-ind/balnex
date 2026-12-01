const pool = require("../config/db");

const toPaise = (value) => Math.round(Number(value || 0) * 100);

/**
 * Return what the customer owes on this invoice and on their other invoices
 * from the same shop. Return null if the shop doesn't have this invoice.
 *
 * Paid and cancelled invoices aren't counted. A cancelled invoice never shows
 * other balances, because it shouldn't be used to ask for payment.
 */
async function getPendingBalance({ businessId, invoiceId }) {
  const [rows] = await pool.execute(
    `SELECT
       i.id,
       i.status,
       GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) AS balance
     FROM invoices chosen
     JOIN invoices i
       ON i.business_id = chosen.business_id
      AND i.customer_id = chosen.customer_id
     LEFT JOIN (
       SELECT invoice_id, SUM(amount) AS total_paid
       FROM payments
       GROUP BY invoice_id
     ) p ON p.invoice_id = i.id
     WHERE chosen.id = ?
       AND chosen.business_id = ?`,
    [invoiceId, businessId],
  );
  const isCancelled = (row) =>
    String(row.status || "").trim().toUpperCase() === "CANCELLED";
  const chosen = rows.find((row) => Number(row.id) === Number(invoiceId));

  if (!chosen) return null;

  const cancelled = isCancelled(chosen);
  const others = cancelled
    ? []
    : rows.filter(
        (row) => row !== chosen && !isCancelled(row) && toPaise(row.balance) > 0,
      );
  const thisInvoice = cancelled ? 0 : toPaise(chosen.balance);
  const otherInvoices = others.reduce(
    (sum, row) => sum + toPaise(row.balance),
    0,
  );

  return {
    this_invoice: thisInvoice / 100,
    other_invoices: otherInvoices / 100,
    other_count: others.length,
    total: (thisInvoice + otherInvoices) / 100,
  };
}

module.exports = { getPendingBalance };
