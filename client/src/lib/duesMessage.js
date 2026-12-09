import { formatMoney } from "./shop";

const quantity = (value) =>
  Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** "CLEAR STICKER × 11 @ ₹50.00" for an invoice item. */
export function itemText(item) {
  const qty = Number(item.quantity);
  if (!Number.isFinite(qty) || qty === 1) return item.description;
  return `${item.description} × ${quantity(qty)} @ ${formatMoney(item.unit_price)}`;
}

/**
 * The WhatsApp message sent with a customer's unpaid invoices. `attached`
 * lists the invoice numbers whose PDFs go with it; `links` are
 * [{ number, url }] that open each PDF instead.
 */
export function duesMessage({
  customerName,
  shopName,
  total,
  attached = [],
  links = [],
}) {
  return [
    `Hello ${customerName || "Customer"},`,
    "",
    `This is a reminder${shopName ? ` from ${shopName}` : ""}. Your pending balance is ${formatMoney(total)}.`,
    // Links open each invoice's PDF, for WhatsApp Web, which can't take files.
    ...(links.length
      ? [
          "",
          links.length === 1 ? "View your invoice:" : "View your invoices:",
          ...links.map((link) => `${link.number}: ${link.url}`),
        ]
      : []),
    ...(attached.length
      ? [
          "",
          attached.length === 1
            ? `Invoice ${attached[0]} is attached.`
            : `Invoices attached: ${attached.join(", ")}.`,
        ]
      : []),
    "",
    "Please pay at your earliest convenience. Thank you.",
    "Powered by Balnex",
  ].join("\n");
}
