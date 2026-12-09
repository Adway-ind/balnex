import api from "../services/api";
import { formatDay, formatMoney } from "./shop";

export const getPendingBalance = (invoiceId) =>
  api
    .get(`/invoices/${invoiceId}/pending-balance`)
    .then(({ data }) => data.data);

const invoiceName = (invoice) => invoice.invoice_number || `INV-${invoice.id}`;

/** Return a phone number for a WhatsApp link, which needs the country code. */
export function whatsappPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

async function loadPdf(invoice, showPending) {
  const { data } = await api.get(`/email/invoice-pdf/${invoice.id}`, {
    params: showPending ? { show_pending: "1" } : undefined,
    responseType: "blob",
  });

  return new File([data], `invoice-${invoiceName(invoice)}.pdf`, {
    type: "application/pdf",
  });
}

function saveFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");

  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Print the PDF. Computers print it from a hidden frame. Phones and Safari
 * can't do that, so they open the PDF to print from there. Return a message
 * to show the user.
 */
export async function printInvoicePdf(invoice, showPending) {
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const safari = /^((?!chrome|chromium|android).)*safari/i.test(
    navigator.userAgent,
  );
  // Open the tab now, while the click still counts, so it isn't blocked.
  const tab = coarse || safari ? window.open("", "_blank") : null;

  try {
    const file = await loadPdf(invoice, showPending);
    const url = URL.createObjectURL(file);
    window.setTimeout(() => URL.revokeObjectURL(url), 120000);

    if (tab) {
      tab.location.href = url;
      return "The invoice PDF opened. Use its Print or Share button to print it.";
    }

    const frame = document.createElement("iframe");
    frame.title = "Invoice to print";
    frame.style.cssText =
      "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    document.body.appendChild(frame);

    await new Promise((resolve) => {
      frame.onload = () => {
        try {
          frame.contentWindow.focus();
          frame.contentWindow.print();
        } catch {
          window.open(url, "_blank");
        }
        resolve();
      };
      frame.src = url;
    });
    window.setTimeout(() => frame.remove(), 120000);

    return "";
  } catch (error) {
    if (tab && !tab.closed) tab.close();
    throw error;
  }
}

/** Download the PDF. Return a message to show the user. */
export async function downloadInvoice(invoice, showPending) {
  saveFile(await loadPdf(invoice, showPending));
  return `Invoice ${invoiceName(invoice)} PDF download started.`;
}

/**
 * Share the PDF. If this device can't share files, download it and open
 * WhatsApp. Return a message to show the user, or "" if they cancel.
 */
export async function shareInvoice({
  invoice,
  customerName,
  phone,
  shopName,
  showPending,
}) {
  const name = invoiceName(invoice);
  // Check again, because a payment may have been recorded since.
  const [file, pending] = await Promise.all([
    loadPdf(invoice, showPending),
    showPending ? getPendingBalance(invoice.id) : null,
  ]);
  const message = [
    `Hello ${customerName || "Customer"},`,
    "",
    `Please find your invoice ${name}${shopName ? ` from ${shopName}` : ""} attached.`,
    `Invoice amount: ${formatMoney(invoice.total_amount)}`,
    `Due date: ${invoice.due_date ? formatDay(invoice.due_date) : "Not set"}`,
    ...(pending?.other_count
      ? [
          "",
          `Balance on this invoice: ${formatMoney(pending.this_invoice)}`,
          `Other unpaid invoices (${pending.other_count}): ${formatMoney(pending.other_invoices)}`,
          `Total pending balance: ${formatMoney(pending.total)}`,
        ]
      : []),
    "",
    "Thank you for your business.",
    "Powered by Balnex",
  ].join("\n");

  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: `Invoice ${name}`,
        text: message,
      });
      return `Invoice ${name} shared using your device's share menu.`;
    } catch (error) {
      if (error?.name === "AbortError") return "";
      console.warn("Unable to share the file directly:", error);
    }
  }

  saveFile(file);

  const number = whatsappPhone(phone);
  window.open(
    number
      ? `https://web.whatsapp.com/send?phone=${number}&text=${encodeURIComponent(message)}`
      : "https://web.whatsapp.com/",
    "_blank",
    "noopener,noreferrer",
  );

  return `Invoice PDF downloaded. WhatsApp opened with the message; attach ${file.name} before sending.`;
}

// Quotations use the same bill design, titled QUOTATION.

async function loadQuotePdf(quote) {
  const { data } = await api.get(`/quotations/${quote.id}/pdf`, {
    responseType: "blob",
  });

  return new File([data], `quotation-${quote.quote_number}.pdf`, {
    type: "application/pdf",
  });
}

/** Download a quotation's PDF. Return a message to show the user. */
export async function downloadQuotation(quote) {
  saveFile(await loadQuotePdf(quote));
  return `Quotation ${quote.quote_number} PDF download started.`;
}

/**
 * Share a quotation's PDF. If this device can't share files, download it and
 * open WhatsApp. Return a message to show the user, or "" if they cancel.
 */
export async function shareQuotation({ quote, shopName }) {
  const file = await loadQuotePdf(quote);
  const message = [
    `Hello ${quote.customer_name || "Customer"},`,
    "",
    `Please find quotation ${quote.quote_number}${shopName ? ` from ${shopName}` : ""} attached.`,
    `Quoted amount: ${formatMoney(quote.total_amount)}`,
    quote.valid_until ? `Valid till: ${formatDay(quote.valid_until)}` : null,
    "",
    "This is a quotation, not a bill.",
    "Powered by Balnex",
  ]
    .filter((line) => line !== null)
    .join("\n");

  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: `Quotation ${quote.quote_number}`,
        text: message,
      });
      return `Quotation ${quote.quote_number} shared using your device's share menu.`;
    } catch (error) {
      if (error?.name === "AbortError") return "";
      console.warn("Unable to share the file directly:", error);
    }
  }

  saveFile(file);

  const number = whatsappPhone(quote.customer_phone);
  window.open(
    number
      ? `https://web.whatsapp.com/send?phone=${number}&text=${encodeURIComponent(message)}`
      : "https://web.whatsapp.com/",
    "_blank",
    "noopener,noreferrer",
  );

  return `Quotation PDF downloaded. WhatsApp opened with the message; attach ${file.name} before sending.`;
}
