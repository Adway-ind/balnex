// The payment receipt, opened in its own window so it can be printed, saved as
// a PDF or shared. The page is plain HTML, so it prints the same in every
// browser.

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const withPaise = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// Whole rupees as "₹500", and paise always with two digits, as "₹12,550.50".
export const formatMoney = (value) => {
  const amount = Math.round((Number(value) || 0) * 100) / 100;
  return (Number.isInteger(amount) ? rupees : withPaise).format(amount);
};

export function formatReceiptDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = [
  "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty",
  "Ninety",
];

function belowHundred(n) {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n) {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""]
    .filter(Boolean)
    .join(" ");
}

/** Whole rupees in words, the Indian way: crore, lakh, thousand. */
function rupeesInWords(n) {
  if (n === 0) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${rupeesInWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(" ");
}

/** Such as "Rupees Five Thousand and Fifty Paise Only". */
export function amountInWords(value) {
  const paise = Math.round(Math.abs(Number(value) || 0) * 100);
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return `Rupees ${rupeesInWords(rupees)}${
    rest ? ` and ${belowHundred(rest)} Paise` : ""
  } Only`;
}

const METHOD_LABELS = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CARD: "Card",
  ADVANCE: "Advance",
  OTHER: "Other",
};

export const methodName = (method) =>
  METHOD_LABELS[String(method || "").toUpperCase()] ||
  String(method || "—").replaceAll("_", " ");

/** The shop's details, from the settings the page already loaded. */
export function businessFrom(settings) {
  return {
    name: settings?.business_name || settings?.trade_name || "Business",
    address:
      settings?.registered_address ||
      settings?.business_address ||
      settings?.address ||
      "",
    phone: settings?.business_phone || settings?.phone || "",
    email: settings?.business_email || settings?.email || "",
    gstin: settings?.gstin || settings?.gst_number || "",
  };
}

// A phone number that WhatsApp can open, or "" if it doesn't look right.
function whatsAppNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return "";
}

function shareText(receipt) {
  const lines = [
    `Payment receipt ${receipt.ref} from ${receipt.business.name}`,
    "",
    `Received ${formatMoney(receipt.amount)} from ${receipt.customer.name} on ${formatReceiptDate(receipt.date)} by ${methodName(receipt.method)}.`,
  ];
  if (receipt.invoices.length === 1) {
    const [invoice] = receipt.invoices;
    lines.push(
      `Invoice ${invoice.number}${
        invoice.after == null
          ? ""
          : invoice.after <= 0
            ? " is now fully paid."
            : ` · Balance due: ${formatMoney(invoice.after)}`
      }`,
    );
  } else {
    lines.push(`Paid towards ${receipt.invoices.length} invoices:`);
    for (const invoice of receipt.invoices) {
      lines.push(
        `• ${invoice.number}: ${formatMoney(invoice.paid)}${
          invoice.after == null
            ? ""
            : invoice.after <= 0
              ? " (paid)"
              : ` (${formatMoney(invoice.after)} left)`
        }`,
      );
    }
  }
  if (receipt.advance > 0) {
    lines.push(`Kept as advance for the next bill: ${formatMoney(receipt.advance)}`);
  }
  if (receipt.owedNow != null) {
    lines.push(`Still owed on all invoices: ${formatMoney(receipt.owedNow)}`);
  }
  if (receipt.reference) lines.push(`Reference: ${receipt.reference}`);
  lines.push("", "Thank you for your business.");
  return lines.join("\n");
}

const STYLES = `
*{box-sizing:border-box}
:root{--ink:#0f1f27;--muted:#5b6b78;--line:#e3e9ed;--soft:#f4f7f8;--brand:#155668;--deep:#0a2631;--gold:#f8b62d;--good:#166534;--goodsoft:#e7f6ec}
body{margin:0;background:#e9eef1;color:var(--ink);font-family:"Segoe UI",Roboto,Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased}
.toolbar{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:center;padding:12px 16px;background:var(--deep);box-shadow:0 2px 12px rgba(10,38,49,.25)}
.toolbar .title{color:#d8edf1;font-size:13px;font-weight:600;margin-right:auto}
.toolbar button{display:inline-flex;align-items:center;gap:7px;border:0;border-radius:10px;padding:10px 14px;font:600 13px/1 inherit;cursor:pointer;background:rgba(255,255,255,.1);color:#fff;transition:background .15s}
.toolbar button:hover{background:rgba(255,255,255,.2)}
.toolbar button.primary{background:var(--gold);color:var(--deep)}
.toolbar button.primary:hover{background:#ffc94d}
.toolbar button.whatsapp{background:#1f9d55}
.toolbar svg{width:16px;height:16px;flex:none}
.sizes{display:inline-flex;background:rgba(255,255,255,.1);border-radius:10px;padding:3px}
.sizes button{padding:7px 11px;background:transparent}
.sizes button[aria-pressed="true"]{background:#fff;color:var(--deep)}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(20px);background:var(--deep);color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;opacity:0;transition:all .2s;pointer-events:none}
.toast.show{opacity:1;transform:translateX(-50%)}
.page{padding:28px 16px 48px}
.receipt{position:relative;max-width:780px;margin:0 auto;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 12px 40px rgba(10,38,49,.12)}
.band{position:relative;background:var(--deep);color:#fff;padding:30px 36px 26px;overflow:hidden}
.band:after{content:"";position:absolute;right:-60px;top:-60px;width:220px;height:220px;border-radius:50%;background:radial-gradient(circle,rgba(248,182,45,.28),transparent 70%)}
.band-row{position:relative;display:flex;justify-content:space-between;gap:24px;align-items:flex-start}
.biz{font-size:22px;font-weight:800;letter-spacing:-.2px}
.biz-meta{margin-top:8px;font-size:12px;line-height:1.65;color:#c6dde3;max-width:380px}
.doc{text-align:right;flex:none}
.doc-kind{display:inline-block;font-size:10px;font-weight:800;letter-spacing:1.6px;color:var(--deep);background:var(--gold);padding:5px 9px;border-radius:6px}
.doc-no{margin-top:10px;font-size:18px;font-weight:800}
.doc-date{margin-top:3px;font-size:12px;color:#c6dde3}
.hero{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:26px 36px;border-bottom:1px dashed var(--line);background:linear-gradient(180deg,#fbfdfd,#fff)}
.label{font-size:10.5px;font-weight:800;letter-spacing:1.3px;color:var(--muted);text-transform:uppercase}
.amount{margin:6px 0 4px;font-size:40px;font-weight:800;letter-spacing:-1px;color:var(--good);font-variant-numeric:tabular-nums}
.words{font-size:12.5px;color:var(--muted);font-style:italic}
.stamp{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;width:112px;height:112px;border:3px solid var(--good);border-radius:50%;color:var(--good);transform:rotate(-12deg);text-align:center;opacity:.9}
.stamp b{font-size:20px;letter-spacing:2px}
.stamp span{font-size:9px;font-weight:700;letter-spacing:1px;margin-top:2px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:24px 36px 6px}
.box{border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.who{font-size:17px;font-weight:800;margin-top:8px}
.sub{font-size:12.5px;color:var(--muted);margin-top:3px;line-height:1.5}
.rows{margin-top:8px}
.row{display:flex;justify-content:space-between;gap:16px;padding:7px 0;font-size:13px;border-bottom:1px solid #f1f4f6}
.row:last-child{border-bottom:0}
.row span{color:var(--muted)}
.row strong{text-align:right;overflow-wrap:anywhere}
.method{display:inline-flex;align-items:center;gap:6px;background:var(--soft);border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;color:var(--brand)}
.section{padding:18px 36px 4px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:10px}
th{text-align:left;font-size:10.5px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-weight:800;padding:9px 12px;background:var(--soft)}
th:first-child{border-radius:10px 0 0 10px}th:last-child{border-radius:0 10px 10px 0}
td{padding:11px 12px;border-bottom:1px solid #f1f4f6;font-variant-numeric:tabular-nums}
.num{text-align:right}
.tag{display:inline-block;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px}
.tag.paid{background:var(--goodsoft);color:var(--good)}
.tag.due{background:#fff6dd;color:#854d0e}
tfoot td{border-bottom:0;font-weight:800;padding-top:14px}
.progress{margin-top:14px}
.bar{height:10px;border-radius:6px;background:#edf1f4;overflow:hidden;display:flex}
.bar i{display:block;height:100%}
.bar .before{background:#8fb8c3}.bar .now{background:var(--good)}
.legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:8px;font-size:11.5px;color:var(--muted)}
.legend b{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.foot{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-top:22px;padding:22px 36px 26px;border-top:1px solid var(--line)}
.thanks{font-size:15px;font-weight:800;color:var(--brand)}
.note{font-size:11px;color:var(--muted);margin-top:5px;max-width:380px;line-height:1.55}
.sign{text-align:center;font-size:11px;color:var(--muted)}
.sign i{display:block;width:170px;border-top:1px solid #9fb0bb;margin:36px auto 6px}
.made{text-align:center;font-size:10.5px;color:#93a3ae;padding:0 0 18px}
/* The small slip for 80 mm shop printers. */
body.slip .page{padding:20px 8px}
body.slip .receipt{max-width:320px;border-radius:10px}
body.slip .band{padding:18px 16px;text-align:center}
body.slip .band:after{display:none}
body.slip .band-row{flex-direction:column;align-items:center;gap:10px}
body.slip .doc{text-align:center}
body.slip .biz{font-size:17px}
body.slip .biz-meta{font-size:10.5px;margin:4px auto 0}
body.slip .hero{flex-direction:column;text-align:center;padding:16px}
body.slip .amount{font-size:28px}
body.slip .stamp{display:none}
body.slip .grid{grid-template-columns:1fr;padding:12px 14px 0;gap:10px}
body.slip .box{padding:10px 12px;border-radius:10px}
body.slip .section{padding:10px 14px 0}
body.slip th,body.slip td{padding:7px 6px;font-size:11.5px}
body.slip .foot{flex-direction:column;align-items:center;text-align:center;padding:14px}
body.slip .sign i{margin-top:22px}
@page{size:A4;margin:12mm}
@media (max-width:640px){
  .band,.hero,.grid,.section,.foot{padding-left:18px;padding-right:18px}
  .grid{grid-template-columns:1fr}
  .band-row,.hero{flex-direction:column;align-items:flex-start}
  .doc{text-align:left}
  .amount{font-size:32px}
  .stamp{display:none}
  .toolbar .title{width:100%;text-align:center;margin:0}
}
@media print{
  body{background:#fff}
  .toolbar,.toast,.made{display:none!important}
  .page{padding:0}
  .receipt{box-shadow:none;border-radius:0;max-width:none}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body.slip .receipt{max-width:none}
}
`;

const ICONS = {
  print:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  share:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
  whatsapp:
    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.5-.3Z"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
};

function receiptBody(receipt) {
  const { business } = receipt;
  const row = (label, value) =>
    value ? `<div class="row"><span>${esc(label)}</span><strong>${value}</strong></div>` : "";
  const bizMeta = [
    business.address,
    [business.phone, business.email].filter(Boolean).join(" · "),
    business.gstin ? `GSTIN: ${business.gstin}` : "",
  ]
    .filter(Boolean)
    .map((line) => `<div>${esc(line)}</div>`)
    .join("");

  const single = receipt.invoices.length === 1 ? receipt.invoices[0] : null;

  let details;
  if (single && single.total != null && single.before != null) {
    // How much of the invoice was paid before, now, and what's left.
    const total = Math.max(single.total, 0.01);
    const before = Math.max(0, single.total - single.before);
    const pct = (value) => `${Math.min(100, Math.max(0, (value / total) * 100)).toFixed(2)}%`;
    details = `<section class="section">
      <div class="label">Invoice ${esc(single.number)}</div>
      <table>
        <tbody>
          <tr><td>Invoice total</td><td class="num">${esc(formatMoney(single.total))}</td></tr>
          <tr><td>Balance before this payment</td><td class="num">${esc(formatMoney(single.before))}</td></tr>
          <tr><td>Paid now</td><td class="num"><strong style="color:var(--good)">− ${esc(formatMoney(single.paid))}</strong></td></tr>
        </tbody>
        <tfoot><tr><td>Balance due</td><td class="num">${
          single.after <= 0
            ? '<span class="tag paid">Fully paid</span>'
            : esc(formatMoney(single.after))
        }</td></tr></tfoot>
      </table>
      <div class="progress">
        <div class="bar"><i class="before" style="width:${pct(before)}"></i><i class="now" style="width:${pct(single.paid)}"></i></div>
        <div class="legend">
          ${before > 0 ? `<span><b style="background:#8fb8c3"></b>Paid earlier ${esc(formatMoney(before))}</span>` : ""}
          <span><b style="background:var(--good)"></b>This payment ${esc(formatMoney(single.paid))}</span>
          ${single.after > 0 ? `<span><b style="background:#edf1f4;border:1px solid #d5dde2"></b>Still due ${esc(formatMoney(single.after))}</span>` : ""}
        </div>
      </div>
    </section>`;
  } else if (single) {
    details = `<section class="section"><div class="label">Invoice ${esc(single.number)}</div>
      <table><tbody>
        <tr><td>Invoice total</td><td class="num">${single.total == null ? "Not available" : esc(formatMoney(single.total))}</td></tr>
        <tr><td>Paid now</td><td class="num">${esc(formatMoney(single.paid))}</td></tr>
        <tr><td>Balance due today</td><td class="num">${single.current == null ? "Not available" : esc(formatMoney(single.current))}</td></tr>
      </tbody></table></section>`;
  } else {
    const rows = receipt.invoices
      .map(
        (invoice) => `<tr><td>${esc(invoice.number)}</td><td class="num">${esc(
          formatMoney(invoice.paid),
        )}</td><td class="num">${
          invoice.after == null
            ? "—"
            : invoice.after <= 0
              ? '<span class="tag paid">Paid</span>'
              : `<span class="tag due">${esc(formatMoney(invoice.after))}</span>`
        }</td></tr>`,
      )
      .join("");
    details = `<section class="section"><div class="label">Applied to ${receipt.invoices.length} invoices</div>
      <table>
        <thead><tr><th>Invoice</th><th class="num">Paid now</th><th class="num">Balance after</th></tr></thead>
        <tbody>${rows}</tbody>
        ${
          receipt.owedNow == null
            ? ""
            : `<tfoot><tr><td colspan="2">Still owed on all invoices today</td><td class="num">${esc(
                formatMoney(receipt.owedNow),
              )}</td></tr></tfoot>`
        }
      </table></section>`;
  }

  return `<main class="receipt">
    <header class="band"><div class="band-row">
      <div><div class="biz">${esc(business.name)}</div><div class="biz-meta">${bizMeta}</div></div>
      <div class="doc"><span class="doc-kind">PAYMENT RECEIPT</span><div class="doc-no">${esc(receipt.ref)}</div><div class="doc-date">${esc(formatReceiptDate(receipt.date))}</div></div>
    </div></header>

    <section class="hero">
      <div>
        <div class="label">Amount received</div>
        <div class="amount">${esc(formatMoney(receipt.amount))}</div>
        <div class="words">${esc(amountInWords(receipt.amount))}</div>
      </div>
      <div class="stamp" aria-hidden="true"><b>PAID</b><span>${esc(formatReceiptDate(receipt.date))}</span></div>
    </section>

    <section class="grid">
      <div class="box">
        <div class="label">Received from</div>
        <div class="who">${esc(receipt.customer.name)}</div>
        ${receipt.customer.phone ? `<div class="sub">${esc(receipt.customer.phone)}</div>` : ""}
      </div>
      <div class="box">
        <div class="label">Payment details</div>
        <div class="rows">
          ${row("Paid by", `<span class="method">${esc(methodName(receipt.method))}</span>`)}
          ${row("Date", esc(formatReceiptDate(receipt.date)))}
          ${single ? row("Invoice", esc(single.number)) : ""}
          ${receipt.advance > 0 ? row("Kept for next bill", esc(formatMoney(receipt.advance))) : ""}
          ${receipt.reference ? row("Reference", esc(receipt.reference)) : ""}
          ${receipt.notes ? row("Note", esc(receipt.notes)) : ""}
        </div>
      </div>
    </section>

    ${details}

    <footer class="foot">
      <div><div class="thanks">Thank you for your payment!</div><div class="note">This receipt confirms that the payment above has been received and recorded by ${esc(business.name)}.</div></div>
      <div class="sign"><i></i>Authorised signature</div>
    </footer>
    <div class="made">Receipt made with Balnex</div>
  </main>`;
}

/**
 * Open the receipt in a new window. Call this straight from a click, or the
 * browser may block the window.
 */
export function openReceipt(receipt) {
  const popup = window.open("", "_blank");
  if (!popup) {
    throw new Error("The receipt window was blocked. Allow pop-ups and try again.");
  }

  const text = shareText(receipt);
  const phone = whatsAppNumber(receipt.customer.phone);
  const fileName = `Receipt ${receipt.ref}`;
  // Safe to put inside a script tag.
  const data = JSON.stringify({ text, phone, title: fileName }).replace(/</g, "\\u003c");

  popup.document.open();
  popup.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fileName)}</title><style>${STYLES}</style></head>
<body>
<div class="toolbar" role="toolbar" aria-label="Receipt actions">
  <span class="title">${esc(receipt.ref)} · ${esc(formatMoney(receipt.amount))} from ${esc(receipt.customer.name)}</span>
  <span class="sizes" role="group" aria-label="Paper size">
    <button type="button" data-size="a4" aria-pressed="true">A4</button>
    <button type="button" data-size="slip" aria-pressed="false">80 mm slip</button>
  </span>
  <button type="button" id="share" hidden>${ICONS.share}Share</button>
  <button type="button" id="whatsapp" class="whatsapp">${ICONS.whatsapp}WhatsApp</button>
  <button type="button" id="copy">${ICONS.copy}Copy text</button>
  <button type="button" id="print" class="primary">${ICONS.print}Print / Save PDF</button>
</div>
<div class="page">${receiptBody(receipt)}</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script>
(function(){
  var data=${data};
  var toast=document.getElementById("toast");
  function say(message){toast.textContent=message;toast.classList.add("show");setTimeout(function(){toast.classList.remove("show")},2200);}
  var pageStyle=document.createElement("style");document.head.appendChild(pageStyle);
  function setSize(size){
    document.body.classList.toggle("slip",size==="slip");
    pageStyle.textContent=size==="slip"?"@page{size:80mm auto;margin:3mm}":"@page{size:A4;margin:12mm}";
    document.querySelectorAll("[data-size]").forEach(function(b){b.setAttribute("aria-pressed",String(b.dataset.size===size))});
  }
  document.querySelectorAll("[data-size]").forEach(function(b){b.addEventListener("click",function(){setSize(b.dataset.size)})});
  document.getElementById("print").addEventListener("click",function(){window.print()});
  var share=document.getElementById("share");
  if(navigator.share){share.hidden=false;share.addEventListener("click",function(){navigator.share({title:data.title,text:data.text}).catch(function(){})});}
  document.getElementById("whatsapp").addEventListener("click",function(){
    window.open("https://wa.me/"+(data.phone||"")+"?text="+encodeURIComponent(data.text),"_blank","noopener");
  });
  document.getElementById("copy").addEventListener("click",function(){
    if(navigator.clipboard){navigator.clipboard.writeText(data.text).then(function(){say("Receipt text copied")},function(){say("Unable to copy")});}
    else{say("Copying isn't available in this browser")}
  });
})();
</script>
</body></html>`);
  popup.document.close();
  popup.focus();
}
