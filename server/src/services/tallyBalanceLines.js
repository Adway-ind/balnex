const pool = require("../config/db");

/**
 * The Tally entries behind an opening balance invoice, newest first, or []
 * if there are none. Before migration 020 there are never any.
 */
async function loadBalanceLines(invoiceId, db = pool) {
  try {
    const [rows] = await db.execute(
      `SELECT kind, voucher_type, bill_number,
              DATE_FORMAT(bill_date, '%Y-%m-%d') AS bill_date,
              bill_total, amount_due, items_json
         FROM tally_balance_lines
        WHERE invoice_id = ?
        ORDER BY line_no`,
      [invoiceId],
    );
    return rows.map((row) => {
      let items = [];
      try {
        items = row.items_json ? JSON.parse(row.items_json) : [];
      } catch {
        items = [];
      }
      return {
        kind: row.kind,
        voucher_type: row.voucher_type,
        bill_number: row.bill_number,
        bill_date: row.bill_date,
        bill_total: row.bill_total === null ? null : Number(row.bill_total),
        amount_due: Number(row.amount_due),
        items: Array.isArray(items) ? items : [],
      };
    });
  } catch (error) {
    if (error.code === "ER_NO_SUCH_TABLE") return [];
    throw error;
  }
}

/**
 * A short title for one line, such as "Bill 2699", "Paid to customer" or
 * "Cash receipt 512".
 */
function describeLine(line) {
  const number = line.bill_number ? ` ${line.bill_number}` : "";
  switch (line.kind) {
    case "BILL":
      return line.bill_number ? `Bill${number}` : "Bill (no number)";
    case "PAID_OUT":
      return `Paid to customer${line.bill_number ? ` (${line.voucher_type || "Payment"}${number})` : ""}`;
    case "OLD_BILL":
      return `Earlier bill${number}`;
    case "EARLIER":
      return "Balance from before";
    case "RECEIPT":
      // Tally's "Receipt" is a cash receipt; other credits keep their name.
      return `${/^receipt$/i.test(line.voucher_type || "") ? "Cash receipt" : line.voucher_type || "Payment received"}${number}`;
    default:
      return `${line.voucher_type || "Other entry"}${number}`;
  }
}

module.exports = { loadBalanceLines, describeLine };
