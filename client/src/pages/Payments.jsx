import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import api from "../services/api";
import { PageHeader } from "../components/ui";
import {
  indiaToday,
  notifyPaymentRecorded,
  usePaymentRecorded,
} from "../lib/shop";
import {
  Wallet,
  Plus,
  Search,
  RefreshCw,
  X,
  IndianRupee,
  CalendarDays,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  CreditCard,
  ReceiptText,
  Banknote,
  Building,
  CircleDollarSign,
  QrCode,
} from "lucide-react";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

// A payment whose result is not known yet. Its ID stops the server recording
// it twice, so it must survive closing the form, changing page or reloading.
let pendingInMemory = null;

function pendingStorageKey() {
  try {
    const user = JSON.parse(localStorage.getItem("balnex_user") || "null");
    return `balnex:pending-payment:${user?.id ?? "user"}`;
  } catch {
    return "balnex:pending-payment:user";
  }
}

function readPending() {
  if (pendingInMemory) return pendingInMemory;

  try {
    const saved = JSON.parse(sessionStorage.getItem(pendingStorageKey()));
    if (
      saved?.key &&
      saved?.paymentDate &&
      (saved?.form?.invoice_id || saved?.form?.customer_id)
    ) {
      pendingInMemory = saved;
    }
  } catch {
    // Nothing usable is saved.
  }

  return pendingInMemory;
}

function writePending(attempt) {
  pendingInMemory = attempt;

  try {
    if (attempt) {
      sessionStorage.setItem(pendingStorageKey(), JSON.stringify(attempt));
    } else {
      sessionStorage.removeItem(pendingStorageKey());
    }
  } catch {
    // The copy in memory still works until the page is reloaded.
  }
}

// The server checks for an earlier payment with the same ID before it returns
// these balance errors, and cancelled invoices cannot have payments. So these
// replies prove that the payment was not recorded.
function wasRejected(error) {
  const { status, data } = error.response || {};

  return (
    data?.success === false &&
    ([400, 404].includes(status) || data.code === "INVOICE_CANCELLED")
  );
}

const PAYMENTS_PER_REQUEST = 500;

// "one" records a payment on one invoice. "split" spreads one amount across
// a customer's unpaid invoices.
const emptyForm = (overrides = {}) => ({
  mode: "one",
  invoice_id: "",
  customer_id: "",
  order: "newest",
  amount: "",
  payment_method: "UPI",
  notes: "",
  ...overrides,
});

const toPaise = (value) => Math.round(Number(value || 0) * 100);

/**
 * Show how an amount will be split across a customer's unpaid invoices. The
 * server works it out again when it saves, the same way.
 */
function previewSplit(invoices, amount, order) {
  const sorted = [...invoices].sort((a, b) => {
    const byDate =
      (new Date(a.invoice_date).getTime() || 0) -
        (new Date(b.invoice_date).getTime() || 0) || Number(a.id) - Number(b.id);
    return order === "newest" ? -byDate : byDate;
  });

  let left = Math.max(0, toPaise(amount));

  return sorted.map((invoice) => {
    const balance = toPaise(invoice.outstanding_balance);
    const paying = Math.min(left, balance);
    left -= paying;
    return { invoice, balance: balance / 100, paying: paying / 100, after: (balance - paying) / 100 };
  });
}

const paymentMethods = [
  { value: "CASH", label: "Cash", icon: Banknote },
  { value: "UPI", label: "UPI", icon: QrCode },
  { value: "BANK_TRANSFER", label: "Bank Transfer", icon: Building },
  { value: "CARD", label: "Card", icon: CreditCard },
  { value: "OTHER", label: "Other", icon: CircleDollarSign },
];

function formatMoney(value) {
  return currency.format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function getArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

function errorMessage(error) {
  return (
    error.response?.data?.message ||
    error.response?.data?.error ||
    error.message ||
    "Something went wrong. Please try again."
  );
}

function MethodBadge({ method }) {
  const norm = String(method || "UNSPECIFIED").toUpperCase();
  const config = {
    UPI: {
      label: "UPI",
      style: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
      dot: "bg-emerald-600",
    },
    BANK_TRANSFER: {
      label: "Bank Transfer",
      style: "bg-indigo-50 text-indigo-700 ring-indigo-600/20",
      dot: "bg-indigo-600",
    },
    CARD: {
      label: "Card",
      style: "bg-blue-50 text-blue-700 ring-blue-600/20",
      dot: "bg-blue-600",
    },
    CASH: {
      label: "Cash",
      style: "bg-amber-50 text-amber-700 ring-amber-600/20",
      dot: "bg-amber-600",
    },
    OTHER: {
      label: "Other",
      style: "bg-slate-100 text-slate-700 ring-slate-500/20",
      dot: "bg-slate-500",
    },
  }[norm] || {
    label: norm,
    style: "bg-slate-100 text-slate-600 ring-slate-500/20",
    dot: "bg-slate-400",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${config.style}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} />
      {config.label}
    </span>
  );
}

function StatCard({ label, value, detail, icon: Icon, accent, badge }) {
  const accentClasses =
    {
      indigo: "bg-indigo-50 text-indigo-600 border-indigo-100",
      emerald: "bg-emerald-50 text-emerald-600 border-emerald-100",
      amber: "bg-amber-50 text-amber-600 border-amber-100",
    }[accent] || "bg-indigo-50 text-indigo-600 border-indigo-100";

  return (
    <div className="relative rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          {label}
        </span>
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-xl border ${accentClasses}`}
        >
          <Icon size={17} />
        </div>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <p className="text-2xl font-black tracking-tight text-slate-900">
          {value}
        </p>
        {badge && (
          <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-800">
            {badge}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-400">{detail}</p>
    </div>
  );
}

function escapePrint(value) {
  return String(value ?? "—").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function writeReceipt(popup, title, body) {
  popup.document.open();
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapePrint(title)}</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#172033;font-family:Arial,Helvetica,sans-serif;padding:28px}.receipt{max-width:760px;margin:0 auto;background:#fff;padding:42px 48px;box-shadow:0 8px 30px rgba(15,23,42,.08);position:relative}.top-rule{height:6px;background:#273c78;position:absolute;top:0;left:0;right:0}.header{display:flex;justify-content:space-between;gap:24px;padding-bottom:28px;border-bottom:1px solid #e2e8f0}.brand-name{font-size:21px;font-weight:800;color:#172554;margin-bottom:9px}.business-meta{font-size:11px;line-height:1.7;color:#64748b}.receipt-title{text-align:right}.eyebrow,.section-label{font-size:10px;font-weight:700;letter-spacing:1.2px;color:#64748b}.receipt-title h1{font-size:25px;margin:7px 0;color:#172554}.receipt-no{font-size:12px;font-weight:700;color:#334155}.status{display:inline-block;margin:24px 0 4px;padding:8px 12px;background:#ecfdf5;color:#047857;border-radius:4px;font-size:10px;font-weight:800;letter-spacing:.8px}.customer-section{padding:18px 0 22px}.customer-name{font-size:17px;font-weight:700;margin:9px 0 4px}.muted{font-size:12px;color:#64748b}.details-section,.summary-section{border:1px solid #e2e8f0;border-radius:7px;padding:18px 20px;margin:14px 0 20px}.section-label{margin-bottom:12px}.detail-row{display:flex;justify-content:space-between;gap:20px;padding:10px 0;border-bottom:1px solid #f1f5f9;font-size:12px}.detail-row:last-child{border-bottom:0}.detail-row span{color:#64748b}.detail-row strong{text-align:right;color:#1e293b;overflow-wrap:anywhere}.amount-panel{background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:20px;margin:20px 0}.amount{font-size:30px;font-weight:800;color:#047857;margin:5px 0}.amount-caption{font-size:11px;color:#64748b}.summary-section{margin-top:20px}.summary-section .detail-row:last-child strong{color:#172554;font-weight:800}footer{margin-top:32px;padding-top:20px;border-top:1px solid #e2e8f0}.thank-you{font-size:13px;font-weight:700;color:#334155}.footer-note{font-size:10px;color:#64748b;margin-top:6px;max-width:430px;line-height:1.5}.signature{display:flex;flex-direction:column;align-items:flex-end;margin-top:30px;font-size:10px;color:#64748b}.signature i{display:block;width:170px;border-top:1px solid #94a3b8;margin-top:30px}@page{size:A4;margin:14mm}@media print{body{background:#fff;padding:0}.receipt{box-shadow:none;max-width:none;padding:24px 28px}.top-rule{print-color-adjust:exact;-webkit-print-color-adjust:exact}.status,.amount-panel{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
    </style></head><body>${body}<script>window.onload=()=>{window.focus();window.print();};</script></body></html>`);
  popup.document.close();
}

function printPaymentReceipt(payment, businessSettings, invoicePayments = []) {
  const receiptRef = `RCP-${String(payment.id).padStart(6, "0")}`;
  const esc = escapePrint;
  const popup = window.open("", "_blank");
  if (!popup) throw new Error("Print window was blocked. Allow pop-ups and try again.");

  const businessName = businessSettings?.business_name || businessSettings?.trade_name || "Business";
  const businessAddress = businessSettings?.registered_address || businessSettings?.business_address || businessSettings?.address || "";
  const businessPhone = businessSettings?.business_phone || businessSettings?.phone || "";
  const businessEmail = businessSettings?.business_email || businessSettings?.email || "";
  const businessGstin = businessSettings?.gstin || businessSettings?.gst_number || "";
  const invoiceTotal = Number(payment.invoice_total);

  // Reconstruct this payment's balance from the invoice's recorded payment history.
  // Ordering uses payment date, then payment ID as a deterministic tie-breaker.
  const chronological = [...invoicePayments].sort((a, b) => {
    const dateA = new Date(a.payment_date || 0).getTime() || 0;
    const dateB = new Date(b.payment_date || 0).getTime() || 0;
    return dateA - dateB || Number(a.id) - Number(b.id);
  });
  const index = chronological.findIndex((item) => String(item.id) === String(payment.id));
  const previousPayments = index >= 0
    ? chronological.slice(0, index).reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
    : null;
  const hasBalanceSnapshot = Number.isFinite(invoiceTotal) && invoiceTotal >= 0 && previousPayments !== null;
  const previousBalance = hasBalanceSnapshot ? Math.max(0, invoiceTotal - previousPayments) : null;
  const remainingBalance = hasBalanceSnapshot
    ? Math.max(0, previousBalance - (Number(payment.amount) || 0))
    : null;

  const line = (label, value) => `<div class="detail-row"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  const businessMeta = [businessAddress, businessPhone, businessEmail, businessGstin ? `GSTIN: ${businessGstin}` : ""]
    .filter(Boolean).map(esc).map((value) => `<div>${value}</div>`).join("");
  const balanceRows = hasBalanceSnapshot
    ? `${line("Previous balance", formatMoney(previousBalance))}${line("Amount received", formatMoney(payment.amount))}${line("Balance after this payment", formatMoney(remainingBalance))}`
    : `${line("Invoice total", Number.isFinite(invoiceTotal) ? formatMoney(invoiceTotal) : "Not available")}${line("Current outstanding balance", payment.current_outstanding == null ? "Not available" : formatMoney(payment.current_outstanding))}`;

  const body = `<main class="receipt">
    <div class="top-rule"></div>
    <header class="header">
      <div class="brand"><div class="brand-name">${esc(businessName)}</div><div class="business-meta">${businessMeta}</div></div>
      <div class="receipt-title"><div class="eyebrow">PAYMENT CONFIRMATION</div><h1>Payment Receipt</h1><div class="receipt-no">${esc(receiptRef)}</div></div>
    </header>
    <div class="status">PAYMENT RECEIVED</div>
    <section class="customer-section"><div class="section-label">RECEIVED FROM</div><div class="customer-name">${esc(payment.customer_name || "Customer")}</div><div class="muted">${esc(payment.customer_phone || "")}</div></section>
    <section class="details-section"><div class="section-label">PAYMENT DETAILS</div>
      ${line("Receipt date", formatDate(payment.payment_date))}
      ${line("Invoice number", payment.invoice_number || `Invoice #${payment.invoice_id}`)}
      ${line("Payment method", String(payment.payment_method || "—").replaceAll("_", " "))}
      ${payment.transaction_reference ? line("Transaction reference", payment.transaction_reference) : ""}
      ${payment.notes ? line("Payment note", payment.notes) : ""}
    </section>
    <div class="amount-panel"><div class="section-label">AMOUNT RECEIVED</div><div class="amount">${esc(formatMoney(payment.amount))}</div><div class="amount-caption">Recorded successfully against the invoice above</div></div>
    <section class="summary-section"><div class="section-label">INVOICE BALANCE SUMMARY</div>${balanceRows}</section>
    <footer><div class="thank-you">Thank you for your business.</div><div class="footer-note">This receipt confirms that the payment shown above has been recorded in the business account.</div><div class="signature"><span>Authorized signature</span><i></i></div></footer>
  </main>`;

  writeReceipt(popup, `Payment Receipt ${receiptRef}`, body);
}

const byDateThenId = (a, b) =>
  (new Date(a.payment_date || 0).getTime() || 0) -
    (new Date(b.payment_date || 0).getTime() || 0) ||
  Number(a.id) - Number(b.id);

/**
 * One receipt for a payment that was split across several invoices: the
 * total, each invoice it paid, and what the customer still owes today.
 */
function printSplitReceipt(parts, businessSettings, allPayments, owedNow) {
  const esc = escapePrint;
  const sorted = [...parts].sort((a, b) => Number(a.id) - Number(b.id));
  const first = sorted[0];
  const receiptRef = `RCP-${String(first.id).padStart(6, "0")}`;
  const popup = window.open("", "_blank");
  if (!popup) throw new Error("Print window was blocked. Allow pop-ups and try again.");

  const businessName = businessSettings?.business_name || businessSettings?.trade_name || "Business";
  const businessAddress = businessSettings?.registered_address || businessSettings?.business_address || businessSettings?.address || "";
  const businessPhone = businessSettings?.business_phone || businessSettings?.phone || "";
  const businessEmail = businessSettings?.business_email || businessSettings?.email || "";
  const businessGstin = businessSettings?.gstin || businessSettings?.gst_number || "";
  const businessMeta = [businessAddress, businessPhone, businessEmail, businessGstin ? `GSTIN: ${businessGstin}` : ""]
    .filter(Boolean).map(esc).map((value) => `<div>${value}</div>`).join("");
  const line = (label, value) => `<div class="detail-row"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  const total = sorted.reduce((sum, part) => sum + toPaise(part.amount), 0) / 100;

  // Each invoice's balance just after its part, from its payment history.
  const rows = sorted.map((part) => {
    const history = allPayments
      .filter((item) => String(item.invoice_id) === String(part.invoice_id))
      .sort(byDateThenId);
    const index = history.findIndex((item) => String(item.id) === String(part.id));
    const paidSoFar = history
      .slice(0, index + 1)
      .reduce((sum, item) => sum + toPaise(item.amount), 0);
    const after = Math.max(0, toPaise(part.invoice_total) - paidSoFar) / 100;
    const afterText = index < 0 ? "—" : after === 0 ? "Paid" : formatMoney(after);

    return `<tr><td>${esc(part.invoice_number || `Invoice #${part.invoice_id}`)}</td><td class="num">${esc(formatMoney(part.amount))}</td><td class="num${after === 0 && index >= 0 ? " paid" : ""}">${esc(afterText)}</td></tr>`;
  }).join("");

  const body = `<style>.parts{width:100%;border-collapse:collapse;font-size:12px}.parts th{text-align:left;color:#64748b;font-weight:600;padding:8px 0;border-bottom:1px solid #e2e8f0}.parts td{padding:10px 0;border-bottom:1px solid #f1f5f9}.parts .num{text-align:right}.parts .paid{color:#047857;font-weight:700}.parts tfoot td{border-bottom:0;border-top:1px solid #e2e8f0;font-weight:800;color:#172554}</style>
  <main class="receipt">
    <div class="top-rule"></div>
    <header class="header">
      <div class="brand"><div class="brand-name">${esc(businessName)}</div><div class="business-meta">${businessMeta}</div></div>
      <div class="receipt-title"><div class="eyebrow">PAYMENT CONFIRMATION</div><h1>Payment Receipt</h1><div class="receipt-no">${esc(receiptRef)}</div></div>
    </header>
    <div class="status">PAYMENT RECEIVED</div>
    <section class="customer-section"><div class="section-label">RECEIVED FROM</div><div class="customer-name">${esc(first.customer_name || "Customer")}</div><div class="muted">${esc(first.customer_phone || "")}</div></section>
    <section class="details-section"><div class="section-label">PAYMENT DETAILS</div>
      ${line("Receipt date", formatDate(first.payment_date))}
      ${line("Payment method", String(first.payment_method || "—").replaceAll("_", " "))}
      ${first.notes ? line("Payment note", first.notes) : ""}
    </section>
    <div class="amount-panel"><div class="section-label">AMOUNT RECEIVED</div><div class="amount">${esc(formatMoney(total))}</div><div class="amount-caption">Applied to ${sorted.length} invoices, shown below</div></div>
    <section class="summary-section"><div class="section-label">APPLIED TO</div>
      <table class="parts"><thead><tr><th>Invoice</th><th class="num">Paid now</th><th class="num">Balance after</th></tr></thead>
      <tbody>${rows}</tbody>
      ${owedNow == null ? "" : `<tfoot><tr><td colspan="2">Still owed on all invoices today</td><td class="num">${esc(formatMoney(owedNow))}</td></tr></tfoot>`}</table>
    </section>
    <footer><div class="thank-you">Thank you for your business.</div><div class="footer-note">This receipt confirms that the payment shown above has been recorded in the business account.</div><div class="signature"><span>Authorized signature</span><i></i></div></footer>
  </main>`;

  writeReceipt(popup, `Payment Receipt ${receiptRef}`, body);
}

export default function Payments({
  embedded = false,
  initialCustomerId = null,
  onClose,
  onPaymentRecorded,
}) {
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [businessSettings, setBusinessSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");
  const [search, setSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState("ALL");
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [embeddedInitialized, setEmbeddedInitialized] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [invoiceDropdownOpen, setInvoiceDropdownOpen] = useState(false);
  const [activeInvoiceIndex, setActiveInvoiceIndex] = useState(-1);
  const [pending, setPending] = useState(readPending);
  const submitLockRef = useRef(false);

  const [form, setForm] = useState(() => emptyForm());

  const fetchData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    setPageError("");

    try {
      const [invoiceResponse, settingsResponse] = await Promise.all([
        api.get("/invoices"),
        api.get("/settings").catch(() => null),
      ]);
      const invoiceList = getArray(invoiceResponse.data);

      setInvoices(invoiceList);
      setBusinessSettings(settingsResponse?.data?.data || null);

      // The pop-up form does not show past payments.
      if (embedded) return;

      const allPayments = [];
      let totalPages = 1;

      for (let page = 1; page <= totalPages; page += 1) {
        const response = await api.get("/payments", {
          params: { page, limit: PAYMENTS_PER_REQUEST },
        });
        allPayments.push(...getArray(response.data));
        totalPages = response.data.pagination.totalPages;
      }

      setPayments(allPayments);
    } catch (error) {
      setPageError(errorMessage(error));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [embedded]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  usePaymentRecorded(() => {
    setPending(readPending());
    if (!embedded) fetchData(true);
  });

  const outstandingInvoices = useMemo(
    () => invoices.filter((invoice) => Number(invoice.outstanding_balance) > 0),
    [invoices],
  );

  // Payments that were one amount split across invoices, by their group.
  const splitGroups = useMemo(() => {
    const groups = new Map();
    payments.forEach((payment) => {
      if (!payment.split_group) return;
      const list = groups.get(payment.split_group) || [];
      list.push(payment);
      groups.set(payment.split_group, list);
    });
    return groups;
  }, [payments]);

  // The other parts of this payment's split, or null if it wasn't split.
  const splitParts = (payment) => {
    const parts = payment.split_group && splitGroups.get(payment.split_group);
    return parts && parts.length > 1 ? parts : null;
  };

  const customerOwedNow = (customerId) =>
    invoices
      .filter((invoice) => String(invoice.customer_id) === String(customerId))
      .reduce((sum, invoice) => sum + toPaise(invoice.outstanding_balance), 0) /
    100;

  const companyOutstandingInvoices = useMemo(
    () =>
      outstandingInvoices.filter(
        (invoice) =>
          initialCustomerId == null ||
          String(invoice.customer_id) === String(initialCustomerId),
      ),
    [outstandingInvoices, initialCustomerId],
  );

  useEffect(() => {
    if (!embedded || loading || embeddedInitialized) return;

    const saved = readPending();
    setPending(saved);

    if (saved) {
      setForm(emptyForm(saved.form));
    } else {
      setForm(
        emptyForm({
          // Choose an invoice only when the customer is already known.
          invoice_id:
            initialCustomerId != null && companyOutstandingInvoices.length
              ? String(companyOutstandingInvoices[0].id)
              : "",
          customer_id:
            initialCustomerId != null ? String(initialCustomerId) : "",
        }),
      );
      setFormError(
        pageError ||
          (companyOutstandingInvoices.length
            ? ""
            : "There are no unpaid invoices to collect."),
      );
    }

    setModalOpen(true);
    setEmbeddedInitialized(true);
  }, [
    embedded,
    loading,
    embeddedInitialized,
    companyOutstandingInvoices,
    initialCustomerId,
    pageError,
  ]);

  const filteredPayments = useMemo(() => {
    const term = search.trim().toLowerCase();

    return payments.filter((payment) => {
      const matchesSearch =
        !term ||
        String(payment.customer_name || "")
          .toLowerCase()
          .includes(term) ||
        String(payment.invoice_number || "")
          .toLowerCase()
          .includes(term) ||
        String(payment.payment_method || "")
          .toLowerCase()
          .includes(term) ||
        String(payment.notes || "")
          .toLowerCase()
          .includes(term);

      const matchesMethod =
        methodFilter === "ALL" || payment.payment_method === methodFilter;

      return matchesSearch && matchesMethod;
    });
  }, [payments, search, methodFilter]);

  const totalCollected = useMemo(
    () =>
      payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0),
    [payments],
  );

  const upiCollected = useMemo(
    () =>
      payments.reduce(
        (sum, payment) =>
          payment.payment_method === "UPI"
            ? sum + (Number(payment.amount) || 0)
            : sum,
        0,
      ),
    [payments],
  );

  function updateForm(event) {
    const { name, value } = event.target;
    setForm((current) => ({
      ...current,
      [name]: value,
    }));
  }

  const selectedInvoice = invoices.find(
    (invoice) => String(invoice.id) === String(form.invoice_id),
  );

  const availableInvoices = embedded
    ? companyOutstandingInvoices
    : outstandingInvoices;

  const filteredOutstandingInvoices = useMemo(() => {
    const query = invoiceSearch.trim().toLowerCase();

    if (!query) return availableInvoices;

    return availableInvoices.filter((invoice) =>
      [
        invoice.invoice_number,
        invoice.customer_name,
        invoice.customer_phone,
      ].some((value) =>
        String(value || "")
          .toLowerCase()
          .includes(query),
      ),
    );
  }, [availableInvoices, invoiceSearch]);

  const selectedOutstanding = selectedInvoice
    ? Math.max(0, Number(selectedInvoice.outstanding_balance) || 0)
    : 0;

  // Customers with unpaid invoices, for paying several at once.
  const customersWithDues = useMemo(() => {
    const byCustomer = new Map();

    availableInvoices.forEach((invoice) => {
      const id = String(invoice.customer_id);
      const entry = byCustomer.get(id) || {
        id,
        name: invoice.customer_name || "Customer",
        phone: invoice.customer_phone || "",
        invoices: [],
        total: 0,
      };
      entry.invoices.push(invoice);
      entry.total += Number(invoice.outstanding_balance) || 0;
      byCustomer.set(id, entry);
    });

    return [...byCustomer.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [availableInvoices]);

  const selectedCustomer = customersWithDues.find(
    (customer) => customer.id === String(form.customer_id),
  );
  const customerOwes = selectedCustomer
    ? toPaise(selectedCustomer.total) / 100
    : 0;
  const splitRows = useMemo(
    () =>
      selectedCustomer
        ? previewSplit(selectedCustomer.invoices, form.amount, form.order)
        : [],
    [selectedCustomer, form.amount, form.order],
  );
  const isSplit = form.mode === "split";

  function openModal() {
    const saved = readPending();

    setPending(saved);
    setForm(emptyForm(saved ? saved.form : {}));
    setFormError("");
    setModalOpen(true);
    setInvoiceSearch("");
    setInvoiceDropdownOpen(false);
    setActiveInvoiceIndex(-1);
  }

  function closeModal() {
    if (saving) return;

    setModalOpen(false);
    setFormError("");

    if (embedded) {
      onClose?.();
    }
  }

  // Returns an error message, or an empty string if the payment is valid.
  function checkForm() {
    const amount = Number(form.amount);

    if (isSplit && !selectedCustomer) return "Choose a customer.";
    if (!isSplit && !selectedInvoice) return "Choose an invoice.";

    if (!/^\d+(\.\d{1,2})?$/.test(form.amount) || amount <= 0) {
      return "Enter an amount above zero, with up to 2 decimal places.";
    }

    if (isSplit) {
      if (toPaise(form.amount) > toPaise(customerOwes)) {
        return `That's more than ${selectedCustomer.name} owes. Enter ${formatMoney(customerOwes)} or less.`;
      }
    } else if (amount > selectedOutstanding) {
      return `The payment can't be more than the ${formatMoney(selectedOutstanding)} balance.`;
    }

    return form.notes.length > 255 ? "Notes can have up to 255 characters." : "";
  }

  async function finishPayment(message) {
    writePending(null);
    setPending(null);
    setModalOpen(false);
    setFormError("");
    notifyPaymentRecorded();

    if (embedded) {
      await onPaymentRecorded?.();
    } else {
      setSuccessMessage(message);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    // Prevent two submissions at once.
    if (submitLockRef.current) return;

    setFormError("");
    setSuccessMessage("");

    let attempt = readPending();

    // Another form has an unconfirmed payment, so that one must be checked first.
    if (attempt && attempt.key !== pending?.key) {
      setPending(attempt);
      setForm(attempt.form);
      return;
    }

    if (!attempt) {
      const problem = checkForm();

      if (problem) {
        setFormError(problem);
        return;
      }

      if (!globalThis.crypto?.randomUUID) {
        setFormError(
          "This browser can't record payments safely. Open Balnex using HTTPS, or update your browser.",
        );
        return;
      }

      attempt = {
        key: globalThis.crypto.randomUUID(),
        paymentDate: indiaToday(),
        form: isSplit
          ? {
              mode: "split",
              customer_id: selectedCustomer.id,
              order: form.order,
              amount: form.amount,
              payment_method: form.payment_method,
              notes: form.notes.trim(),
            }
          : {
              mode: "one",
              invoice_id: String(selectedInvoice.id),
              amount: form.amount,
              payment_method: form.payment_method,
              notes: form.notes.trim(),
            },
      };

      // Save it before sending, in case the reply never arrives.
      writePending(attempt);
      setPending(attempt);
    }

    submitLockRef.current = true;
    setSaving(true);

    try {
      const details = {
        amount: attempt.form.amount,
        payment_method: attempt.form.payment_method,
        payment_date: attempt.paymentDate,
        notes: attempt.form.notes || null,
      };
      const splitting = attempt.form.mode === "split";
      const response = await api.post(
        splitting
          ? "/invoice-payments/split"
          : `/invoices/${attempt.form.invoice_id}/payments`,
        splitting
          ? {
              ...details,
              customer_id: Number(attempt.form.customer_id),
              order: attempt.form.order,
            }
          : details,
        { headers: { "Idempotency-Key": attempt.key } },
      );

      if (response.data?.success !== true) {
        throw new Error("The server did not confirm the payment.");
      }

      const parts = response.data.data?.payments;
      await finishPayment(
        splitting && Array.isArray(parts)
          ? `${formatMoney(attempt.form.amount)} recorded across ${parts.length} ${parts.length === 1 ? "invoice" : "invoices"}: ${parts
              .map(
                (part) =>
                  `${part.invoice_number || `Invoice #${part.invoice_id}`} ${formatMoney(part.amount)}${part.invoice_status === "PAID" ? " (paid)" : ""}`,
              )
              .join(", ")}.`
          : "Payment recorded.",
      );
    } catch (error) {
      if (
        error.response?.data?.code === "IDEMPOTENCY_RESPONSE_UNAVAILABLE"
      ) {
        // The server has this payment, but not a copy of its first reply.
        await finishPayment("This payment was already recorded.");
        return;
      }

      if (wasRejected(error)) {
        writePending(null);
        setPending(null);
      }

      setFormError(errorMessage(error));
      await fetchData(true);
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className={embedded ? "contents" : undefined}>
      {!embedded && (
        <div className="space-y-6">
          {/* Header */}
          <PageHeader
            title="Payments"
            description="Find past payments, print receipts and record new ones."
          >
              <button
                type="button"
                onClick={() => fetchData(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
              >
                <RefreshCw
                  size={15}
                  className={refreshing ? "animate-spin" : ""}
                />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                onClick={openModal}
                disabled={
                  !pending && outstandingInvoices.length === 0 && !loading
                }
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-600/25 transition hover:bg-indigo-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus size={16} />
                <span>Record payment</span>
              </button>
          </PageHeader>

          {/* Feedback */}
          {successMessage && (
            <div
              role="status"
              className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-4 text-sm text-emerald-800 shadow-sm backdrop-blur"
            >
              <div className="flex items-center gap-3">
                <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
                <p className="font-medium">{successMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => setSuccessMessage("")}
                className="rounded-lg p-1 text-emerald-600 transition hover:bg-emerald-100"
              >
                <X size={16} />
              </button>
            </div>
          )}

          {/* Metric Cards */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              icon={Wallet}
              label="Total Collections"
              value={loading ? "—" : formatMoney(totalCollected)}
              detail={`${payments.length} payments recorded`}
              accent="indigo"
            />

            <StatCard
              icon={CreditCard}
              label="Received by UPI"
              value={loading ? "—" : formatMoney(upiCollected)}
              detail="All UPI payments"
              accent="emerald"
            />

            <StatCard
              icon={ReceiptText}
              label="Unpaid invoices"
              value={loading ? "—" : outstandingInvoices.length}
              detail="Invoices with pending balance"
              accent="amber"
              badge={outstandingInvoices.length > 0 ? "Receivable" : null}
            />
          </div>

          {/* Main Table Container */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            {/* Filter toolbar */}
            <div className="flex flex-col gap-4 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "ALL", label: `All (${payments.length})` },
                  {
                    id: "UPI",
                    label: `UPI (${payments.filter((p) => p.payment_method === "UPI").length})`,
                  },
                  {
                    id: "BANK_TRANSFER",
                    label: `Bank (${payments.filter((p) => p.payment_method === "BANK_TRANSFER").length})`,
                  },
                  {
                    id: "CASH",
                    label: `Cash (${payments.filter((p) => p.payment_method === "CASH").length})`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setMethodFilter(tab.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      methodFilter === tab.id
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-72">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search customer, invoice or notes"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-4 text-xs font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-50"
                />
              </div>
            </div>

            {pageError && (
              <div className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertCircle size={15} /> Unable to load payments
                </div>
                <p className="mt-1 opacity-90">{pageError}</p>
              </div>
            )}

            {loading ? (
              <div className="flex flex-col items-center justify-center py-24 text-slate-400">
                <LoaderCircle
                  size={32}
                  className="animate-spin text-indigo-600"
                />
                <p className="mt-3 text-xs font-medium tracking-wide">
                  Loading payments...
                </p>
              </div>
            ) : filteredPayments.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                  <Wallet size={22} />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-800">
                  No payments recorded
                </p>
                <p className="mt-1 max-w-xs text-xs text-slate-500">
                  {search || methodFilter !== "ALL"
                    ? "No records found matching your filters."
                    : "Payments registered against invoices will appear here."}
                </p>
                {outstandingInvoices.length > 0 && !search && (
                  <button
                    type="button"
                    onClick={openModal}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Plus size={14} /> Record First Payment
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-3.5 pl-6 pr-4">Invoice & Customer</th>
                      <th className="px-4 py-3.5">Payment Date</th>
                      <th className="px-4 py-3.5">Channel</th>
                      <th className="px-4 py-3.5">Notes</th>
                      <th className="py-3.5 pl-4 pr-6 text-right">
                        Amount Credited
                      </th>
                      <th className="px-4 py-3.5 text-right">Receipt</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {filteredPayments.map((payment) => (
                      <tr
                        key={payment.id}
                        className="group transition hover:bg-slate-50/70"
                      >
                        <td className="py-4 pl-6 pr-4">
                          <div className="flex items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-slate-100 to-indigo-50 font-bold text-indigo-700 ring-1 ring-inset ring-slate-200/50">
                              {String(payment.customer_name || "?")
                                .trim()
                                .charAt(0)
                                .toUpperCase()}
                            </div>
                            <div>
                              <p className="font-semibold text-slate-900 group-hover:text-indigo-600 transition">
                                {payment.customer_name || "Unknown customer"}
                              </p>
                              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                                <span className="font-medium text-indigo-600">
                                  {payment.invoice_number ||
                                    `Invoice #${payment.invoice_id}`}
                                </span>
                                {payment.customer_phone && (
                                  <>
                                    <span>•</span>
                                    <span>{payment.customer_phone}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-4 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                            <CalendarDays
                              size={13}
                              className="text-slate-400"
                            />
                            {formatDate(payment.payment_date)}
                          </span>
                        </td>

                        <td className="px-4 py-4">
                          <MethodBadge method={payment.payment_method} />
                        </td>

                        <td className="max-w-xs px-4 py-4 text-xs text-slate-500">
                          <span className="line-clamp-1 italic">
                            {payment.notes || "No notes"}
                          </span>
                        </td>

                        <td className="py-4 pl-4 pr-6 text-right whitespace-nowrap">
                          <span className="text-sm font-bold text-emerald-700">
                            +{formatMoney(payment.amount)}
                          </span>
                          {splitParts(payment) && (
                            <span className="mt-1 block text-xs font-semibold text-indigo-700">
                              Part of{" "}
                              {formatMoney(
                                splitParts(payment).reduce(
                                  (sum, part) => sum + toPaise(part.amount),
                                  0,
                                ) / 100,
                              )}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                const parts = splitParts(payment);
                                if (parts) {
                                  printSplitReceipt(parts, businessSettings, payments, customerOwedNow(payment.customer_id));
                                  return;
                                }
                                const invoicePayments = payments.filter((item) => String(item.invoice_id) === String(payment.invoice_id));
                                printPaymentReceipt(payment, businessSettings, invoicePayments);
                              }
                              catch (error) { setPageError(error.message || "Unable to print receipt."); }
                            }}
                            title="Print Payment Receipt"
                            aria-label="Print Payment Receipt"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <ReceiptText size={14} /> Print
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!loading && !pageError && filteredPayments.length > 0 && (
              <div className="border-t border-slate-100 px-6 py-3.5 text-xs text-slate-500">
                Showing {filteredPayments.length} of {payments.length} payments
                recorded.
              </div>
            )}
          </section>
        </div>
      )}

      {/* Payment Entry Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-xs"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-payment-title"
            className="my-auto w-full max-w-lg rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"
          >
            <div className="flex items-center justify-between border-b border-slate-100 p-5">
              <div>
                <h2
                  id="record-payment-title"
                  className="font-bold text-slate-900"
                >
                  Collect payment
                </h2>
                <p className="text-xs text-slate-500">
                  Record money a customer has paid you
                </p>
              </div>

              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                aria-label="Close dialog"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 p-5">
              {pending && !saving && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
                >
                  <p className="font-semibold">
                    Check this {formatMoney(pending.form.amount)} payment
                  </p>
                  <p className="mt-1">
                    We couldn&apos;t confirm whether it was recorded. Select
                    Check payment to confirm it. It won&apos;t be recorded
                    twice.
                  </p>
                </div>
              )}

              <fieldset
                disabled={Boolean(pending)}
                className="m-0 min-w-0 space-y-4 border-0 p-0 disabled:opacity-70"
              >
              <div
                role="radiogroup"
                aria-label="What is this payment for?"
                className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
              >
                {[
                  ["one", "One invoice"],
                  ["split", "Several invoices of a customer"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={form.mode === value}
                    onClick={() => {
                      setForm((current) => ({
                        ...current,
                        mode: value,
                        amount: "",
                      }));
                      setFormError("");
                    }}
                    className={`min-h-9 rounded-lg px-2 text-xs font-semibold transition ${
                      form.mode === value
                        ? "bg-white text-indigo-700 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {isSplit ? (
                <div>
                  <label
                    htmlFor="payment-customer"
                    className="mb-1 block text-xs font-bold text-slate-700"
                  >
                    Customer
                  </label>
                  <select
                    id="payment-customer"
                    value={form.customer_id}
                    onChange={(event) => {
                      setForm((current) => ({
                        ...current,
                        customer_id: event.target.value,
                        amount: "",
                      }));
                      setFormError("");
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                  >
                    <option value="">Choose a customer</option>
                    {customersWithDues.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                        {customer.phone ? ` · ${customer.phone}` : ""} ·{" "}
                        {customer.invoices.length} unpaid ·{" "}
                        {formatMoney(customer.total)}
                      </option>
                    ))}
                  </select>
                  {selectedCustomer && (
                    <div className="mt-2 flex items-center justify-between rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5">
                      <p className="text-xs text-amber-900">
                        {selectedCustomer.name} owes{" "}
                        <span className="font-black">
                          {formatMoney(customerOwes)}
                        </span>{" "}
                        on {selectedCustomer.invoices.length}{" "}
                        {selectedCustomer.invoices.length === 1
                          ? "invoice"
                          : "invoices"}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((current) => ({
                            ...current,
                            amount: customerOwes.toFixed(2),
                          }))
                        }
                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 shadow-2xs transition hover:bg-amber-100"
                      >
                        Use full amount
                      </button>
                    </div>
                  )}
                </div>
              ) : (
              <>
              <div>
                <div className="relative">
                  <label
                    htmlFor="payment-invoice-search"
                    className="mb-1 block text-xs font-bold text-slate-700"
                  >
                    Invoice
                  </label>

                  <div className="relative">
                    <Search
                      size={15}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                    />

                    <input
                      id="payment-invoice-search"
                      type="text"
                      role="combobox"
                      aria-expanded={invoiceDropdownOpen}
                      aria-controls="payment-invoice-options"
                      aria-autocomplete="list"
                      autoComplete="off"
                      value={
                        invoiceDropdownOpen
                          ? invoiceSearch
                          : selectedInvoice
                            ? `${selectedInvoice.invoice_number || `Invoice #${selectedInvoice.id}`} — ${selectedInvoice.customer_name || "Customer"}`
                            : invoiceSearch
                      }
                      placeholder="Search invoice number or customer..."
                      onFocus={() => setInvoiceDropdownOpen(true)}
                      onChange={(event) => {
                        setInvoiceSearch(event.target.value);
                        setInvoiceDropdownOpen(true);
                        setActiveInvoiceIndex(-1);

                        setForm((current) => ({
                          ...current,
                          invoice_id: "",
                          amount: "",
                        }));

                        setFormError("");
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setInvoiceDropdownOpen(true);
                          setActiveInvoiceIndex((index) =>
                            Math.min(
                              index + 1,
                              filteredOutstandingInvoices.length - 1,
                            ),
                          );
                        } else if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setActiveInvoiceIndex((index) =>
                            Math.max(index - 1, 0),
                          );
                        } else if (
                          event.key === "Enter" &&
                          invoiceDropdownOpen &&
                          activeInvoiceIndex >= 0
                        ) {
                          event.preventDefault();

                          const invoice =
                            filteredOutstandingInvoices[activeInvoiceIndex];

                          if (invoice) {
                            setForm((current) => ({
                              ...current,
                              invoice_id: String(invoice.id),
                              amount: "",
                            }));

                            setInvoiceDropdownOpen(false);
                            setInvoiceSearch("");
                            setActiveInvoiceIndex(-1);
                          }
                        } else if (event.key === "Escape") {
                          setInvoiceDropdownOpen(false);
                          setActiveInvoiceIndex(-1);
                        }
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                    />
                  </div>

                  {invoiceDropdownOpen && (
                    <div
                      id="payment-invoice-options"
                      role="listbox"
                      className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
                    >
                      {filteredOutstandingInvoices.length === 0 ? (
                        <p className="px-3 py-4 text-center text-xs text-slate-500">
                          {invoiceSearch.trim()
                            ? "No matching outstanding invoices found."
                            : "No outstanding invoices available."}
                        </p>
                      ) : (
                        filteredOutstandingInvoices.map((invoice, index) => (
                          <button
                            key={invoice.id}
                            type="button"
                            role="option"
                            aria-selected={
                              String(invoice.id) === String(form.invoice_id)
                            }
                            onMouseEnter={() => setActiveInvoiceIndex(index)}
                            onClick={() => {
                              setForm((current) => ({
                                ...current,
                                invoice_id: String(invoice.id),
                                amount: "",
                              }));

                              setInvoiceDropdownOpen(false);
                              setInvoiceSearch("");
                              setActiveInvoiceIndex(-1);
                              setFormError("");
                            }}
                            className={`w-full rounded-lg px-3 py-2.5 text-left transition ${
                              activeInvoiceIndex === index
                                ? "bg-indigo-50"
                                : "hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-slate-800">
                                  {invoice.invoice_number ||
                                    `Invoice #${invoice.id}`}
                                </p>

                                <p className="mt-0.5 truncate text-xs text-slate-500">
                                  {invoice.customer_name || "Unknown customer"}
                                  {invoice.customer_phone
                                    ? ` · ${invoice.customer_phone}`
                                    : ""}
                                </p>
                              </div>

                              <div className="shrink-0 text-right">
                                <p className="text-xs text-slate-400">
                                  Outstanding
                                </p>
                                <p className="text-xs font-bold text-rose-600">
                                  {formatMoney(invoice.outstanding_balance)}
                                </p>
                              </div>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>

              {selectedInvoice && (
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                        Balance
                      </p>
                      <p className="mt-0.5 text-lg font-black text-amber-900">
                        {formatMoney(selectedOutstanding)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((current) => ({
                          ...current,
                          amount: selectedOutstanding.toFixed(2),
                        }))
                      }
                      className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 shadow-2xs hover:bg-amber-100 transition"
                    >
                      Use full amount
                    </button>
                  </div>
                </div>
              )}
              </>
              )}

              <div>
                <label
                  htmlFor="payment-amount"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Amount received (₹)
                </label>
                <div className="relative">
                  <IndianRupee
                    size={15}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    id="payment-amount"
                    name="amount"
                    type="number"
                    min="0.01"
                    max={
                      (isSplit ? customerOwes : selectedOutstanding) ||
                      undefined
                    }
                    step="0.01"
                    value={form.amount}
                    onChange={(event) => {
                      updateForm(event);
                      setFormError("");
                    }}
                    placeholder="0.00"
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-xs font-bold text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                  />
                </div>
              </div>

              {isSplit && selectedCustomer && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="payment-order"
                      className="mb-1 block text-xs font-bold text-slate-700"
                    >
                      Pay first
                    </label>
                    <select
                      id="payment-order"
                      value={form.order}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          order: event.target.value,
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                    >
                      <option value="newest">Newest invoice first</option>
                      <option value="oldest">Oldest invoice first</option>
                    </select>
                  </div>

                  {toPaise(form.amount) > toPaise(customerOwes) && (
                    <p role="alert" className="text-xs font-medium text-rose-700">
                      That&apos;s more than {selectedCustomer.name} owes. Enter{" "}
                      {formatMoney(customerOwes)} or less.
                    </p>
                  )}

                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    <p className="border-b border-slate-100 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700">
                      How it will be split
                    </p>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-slate-500">
                          <th className="px-3.5 py-2 font-semibold">Invoice</th>
                          <th className="hidden px-2 py-2 text-right font-semibold sm:table-cell">
                            Balance
                          </th>
                          <th className="px-2 py-2 text-right font-semibold">
                            Paying now
                          </th>
                          <th className="px-3.5 py-2 text-right font-semibold">
                            After
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {splitRows.map(({ invoice, balance, paying, after }) => (
                          <tr
                            key={invoice.id}
                            className="border-t border-slate-100"
                          >
                            <td className="px-3.5 py-2">
                              <p className="whitespace-nowrap font-semibold text-slate-800">
                                {invoice.invoice_number ||
                                  `Invoice #${invoice.id}`}
                              </p>
                              <p className="text-slate-500">
                                {formatDate(invoice.invoice_date)}
                              </p>
                            </td>
                            <td className="hidden px-2 py-2 text-right text-slate-700 sm:table-cell">
                              {formatMoney(balance)}
                            </td>
                            <td className="px-2 py-2 text-right font-bold text-slate-900">
                              {paying > 0 ? formatMoney(paying) : "—"}
                            </td>
                            <td className="px-3.5 py-2 text-right">
                              {paying === 0 ? (
                                <span className="text-slate-400">No change</span>
                              ) : after === 0 ? (
                                <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                                  Paid
                                </span>
                              ) : (
                                <span className="rounded-md bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                                  {formatMoney(after)} left
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="payment-method"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Payment method
                </label>
                <select
                  id="payment-method"
                  name="payment_method"
                  value={form.payment_method}
                  onChange={updateForm}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                >
                  {paymentMethods.map((method) => (
                    <option key={method.value} value={method.value}>
                      {method.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="payment-notes"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Notes{" "}
                  <span className="font-normal text-slate-400">(Optional)</span>
                </label>
                <textarea
                  id="payment-notes"
                  name="notes"
                  value={form.notes}
                  onChange={updateForm}
                  rows={2}
                  maxLength={255}
                  placeholder="For example, the UPI reference number"
                  className="w-full resize-none rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                />
                <p className="mt-1 text-right text-xs text-slate-400">
                  {form.notes.length}/255
                </p>
              </div>

              </fieldset>

              {formError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700"
                >
                  <AlertCircle size={15} />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    saving || (!pending && outstandingInvoices.length === 0)
                  }
                  className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {saving && (
                    <LoaderCircle size={14} className="animate-spin" />
                  )}
                  {saving
                    ? "Saving..."
                    : pending
                      ? "Check payment"
                      : "Record payment"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
