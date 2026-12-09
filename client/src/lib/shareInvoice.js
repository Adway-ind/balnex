import api from "../services/api";
import { formatDay, formatMoney } from "./shop";
import { duesMessage } from "./duesMessage";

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

/**
 * Share files with the device's share menu only on phones and tablets.
 * Computers (Windows too) also have a share menu, but it hands files to the
 * installed WhatsApp app, which many shops don't have, so computers use
 * WhatsApp Web instead.
 */
function shouldUseShareMenu(files) {
  const touch = window.matchMedia?.("(pointer: coarse)").matches;
  return Boolean(touch && navigator.share && navigator.canShare?.({ files }));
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
  const share = shouldUseShareMenu([
    new File(["%PDF"], "test.pdf", { type: "application/pdf" }),
  ]);
  // Open the tab now, while the click still counts, so it isn't blocked.
  const tab = share ? null : window.open("", "_blank");

  try {
    // Check again, because a payment may have been recorded since.
    const pending = showPending ? await getPendingBalance(invoice.id) : null;
    // Computers get a link, since WhatsApp Web can't take files.
    const link = share ? null : await createLinks([invoice.id]).then(
      (links) => links[0]?.url || null,
      () => null,
    );
    const message = [
      `Hello ${customerName || "Customer"},`,
      "",
      link
        ? `Here is your invoice ${name}${shopName ? ` from ${shopName}` : ""}:`
        : `Please find your invoice ${name}${shopName ? ` from ${shopName}` : ""} attached.`,
      ...(link ? [link, ""] : []),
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

    if (share) {
      const file = await loadPdf(invoice, showPending);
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
        saveFile(file);
      }
    } else if (!link) {
      saveFile(await loadPdf(invoice, showPending));
    }

    openWhatsAppWeb(tab, phone, message);
    return link
      ? `WhatsApp opened with a link to invoice ${name}. Check the message and send it.`
      : `Invoice PDF downloaded. WhatsApp opened with the message; attach invoice-${name}.pdf before sending.`;
  } catch (error) {
    if (tab && !tab.closed) tab.close();
    throw error;
  }
}

// A share sheet or WhatsApp chat gets awkward with many files.
const MAX_DUE_PDFS = 10;

/** Private links that open invoice PDFs, made by the API. */
const createLinks = (invoiceIds) =>
  api
    .post("/invoices/share-links", { invoice_ids: invoiceIds })
    .then(({ data }) => data.data || []);

/** Show the chat in the tab opened on click, or a new one. */
function openWhatsAppWeb(tab, phone, message) {
  const number = whatsappPhone(phone);
  const url = number
    ? `https://web.whatsapp.com/send?phone=${number}&text=${encodeURIComponent(message)}`
    : "https://web.whatsapp.com/";
  if (tab && !tab.closed) {
    tab.opener = null;
    tab.location.href = url;
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * Send a customer what they owe with their unpaid invoices. Phones share
 * the PDFs and message together, so the user picks WhatsApp. WhatsApp Web
 * can't take files, so computers send private links that open each PDF;
 * if links can't be made, the PDFs download to attach by hand. `bills` are
 * the customer's unpaid invoices, oldest first. Return a message to show,
 * or "" if cancelled.
 */
export async function shareDues({ customerName, phone, shopName, bills }) {
  const share = shouldUseShareMenu([
    new File(["%PDF"], "test.pdf", { type: "application/pdf" }),
  ]);
  // Open the tab now, while the click still counts, so it isn't blocked.
  const tab = share ? null : window.open("", "_blank");

  try {
    const sent = bills.slice(0, MAX_DUE_PDFS);
    const total = bills.reduce(
      (sum, bill) => sum + Number(bill.outstanding_balance || 0),
      0,
    );
    const more =
      bills.length > sent.length
        ? ` The first ${sent.length} of ${bills.length} invoices are included.`
        : "";

    if (!share) {
      const links = await createLinks(sent.map((bill) => bill.id)).catch(
        (error) => {
          console.warn("Unable to make invoice links:", error);
          return null;
        },
      );
      if (links?.length) {
        openWhatsAppWeb(
          tab,
          phone,
          duesMessage({
            customerName,
            shopName,
            total,
            links: links.map((link) => ({
              number: link.invoice_number,
              url: link.url,
            })),
          }),
        );
        return `WhatsApp Web opened with links to ${links.length === 1 ? "the invoice" : `${links.length} invoices`}. Check the message and send it.${more}`;
      }
    }

    const files = await Promise.all(sent.map((bill) => loadPdf(bill, false)));
    const message = duesMessage({
      customerName,
      shopName,
      total,
      attached: sent.map(invoiceName),
    });

    if (share) {
      try {
        await navigator.share({
          files,
          title: `Pending balance for ${customerName}`,
          text: message,
        });
        return `Shared ${files.length === 1 ? "the invoice PDF" : `${files.length} invoice PDFs`} using your device's share menu.${more}`;
      } catch (error) {
        if (error?.name === "AbortError") return "";
        console.warn("Unable to share the files directly:", error);
      }
    }

    files.forEach(saveFile);
    openWhatsAppWeb(tab, phone, message);
    const names = files.map((file) => file.name).join(", ");
    return `WhatsApp opened with the message. ${files.length === 1 ? "The invoice PDF" : `${files.length} invoice PDFs`} downloaded: attach ${names} before sending.${more}`;
  } catch (error) {
    if (tab && !tab.closed) tab.close();
    throw error;
  }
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

  if (shouldUseShareMenu([file])) {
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
