import { formatDay, formatMoney } from "./shop";

const OPENING = "OPENING_BALANCE";
// A WhatsApp link stops working when it gets too long, so the message lists
// a limited number of bills and items.
const MAX_BILLS = 15;
const MAX_ITEMS = 6;

const quantity = (value) =>
  Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** "CLEAR STICKER × 11 @ ₹50.00" for an invoice item. */
export function itemText(item) {
  const qty = Number(item.quantity);
  if (!Number.isFinite(qty) || qty === 1) return item.description;
  return `${item.description} × ${quantity(qty)} @ ${formatMoney(item.unit_price)}`;
}

/** "CLEAR STICKER × 11 No" for an item on a Tally bill. */
export const tallyItemText = (item) =>
  item.qty ? `${item.name} × ${item.qty}` : item.name;

function itemLines(names) {
  const shown = names.slice(0, MAX_ITEMS).map((name) => `   - ${name}`);
  const more = names.length - MAX_ITEMS;
  return more > 0 ? [...shown, `   - and ${more} more`] : shown;
}

/** One opening balance, as the Tally bills behind it, or one line. */
function openingLines(bill, start) {
  const lines = bill.tally_lines || [];
  if (!lines.length) {
    return [`${start}. Opening balance – ${formatMoney(bill.outstanding_balance)}`];
  }
  return lines.map((line, index) => {
    const name =
      line.kind === "BILL"
        ? `Bill${line.bill_number ? ` ${line.bill_number}` : ""}`
        : line.kind === "OLD_BILL"
          ? `Earlier bill${line.bill_number ? ` ${line.bill_number}` : ""}`
          : line.kind === "PAID_OUT"
            ? "Amount paid to you"
            : line.kind === "EARLIER"
              ? "Earlier balance"
              : line.voucher_type || "Other entry";
    const date = line.kind !== "EARLIER" && line.bill_date ? ` dated ${formatDay(line.bill_date)}` : "";
    const partial =
      line.bill_total !== null && Number(line.bill_total) - Number(line.amount_due) > 0.004
        ? ` (of ${formatMoney(line.bill_total)})`
        : "";
    return [
      `${start + index}. ${name}${date} – ${formatMoney(line.amount_due)}${partial}`,
      ...itemLines((line.items || []).map(tallyItemText)),
    ].join("\n");
  });
}

/**
 * A WhatsApp message listing what a customer owes, bill by bill, with the
 * items on each bill. `bills` come from GET /invoices/customer/:id/dues.
 */
export function duesMessage({ customerName, shopName, bills }) {
  const total = bills.reduce((sum, bill) => sum + Number(bill.outstanding_balance), 0);
  const entries = [];

  for (const bill of bills) {
    if (bill.invoice_type === OPENING) {
      entries.push(...openingLines(bill, entries.length + 1));
      continue;
    }
    const partial =
      Number(bill.total_paid) > 0 ? ` (of ${formatMoney(bill.total_amount)})` : "";
    entries.push(
      [
        `${entries.length + 1}. Invoice ${bill.invoice_number} dated ${formatDay(bill.invoice_date)} – ${formatMoney(bill.outstanding_balance)}${partial}`,
        ...itemLines((bill.items || []).map(itemText)),
      ].join("\n"),
    );
  }

  const shown = entries.slice(0, MAX_BILLS);
  const more = entries.length - shown.length;

  return [
    `Hello ${customerName || "Customer"},`,
    "",
    `This is a reminder${shopName ? ` from ${shopName}` : ""}. Your pending balance is ${formatMoney(total)}, for:`,
    "",
    ...shown.flatMap((entry) => [entry, ""]),
    ...(more > 0 ? [`and ${more} more ${more === 1 ? "bill" : "bills"}.`, ""] : []),
    "Please pay at your earliest convenience. Thank you.",
    "Powered by Balnex",
  ].join("\n");
}
