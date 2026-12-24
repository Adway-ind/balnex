import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import api from "../services/api";
import { PageHeader } from "../components/ui";
import { businessFrom, openReceipt } from "../lib/receipt";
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
  payment_date: indiaToday(),
  payment_method: "UPI",
  notes: "",
  // Keep money above the balance for the customer's next bill.
  keep_advance: false,
  ...overrides,
});

const toPaise = (value) => Math.round(Number(value || 0) * 100);

// The money that came in: what went on the bill, plus any part kept as an
// advance. Nothing comes in when an advance pays a bill.
const receivedPaise = (payment) =>
  payment.payment_method === "ADVANCE"
    ? 0
    : toPaise(payment.amount) + toPaise(payment.advance_kept);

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
    ADVANCE: {
      label: "Advance",
      style: "bg-violet-50 text-violet-700 ring-violet-600/20",
      dot: "bg-violet-600",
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

function printPaymentReceipt(payment, businessSettings, invoicePayments = []) {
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

  openReceipt({
    ref: `RCP-${String(payment.id).padStart(6, "0")}`,
    business: businessFrom(businessSettings),
    customer: { name: payment.customer_name || "Customer", phone: payment.customer_phone || "" },
    date: payment.payment_date,
    method: payment.payment_method,
    reference: payment.transaction_reference || "",
    notes: payment.notes || "",
    amount: receivedPaise(payment) / 100,
    advance: Number(payment.advance_kept) || 0,
    invoices: [
      {
        number: payment.invoice_number || `Invoice #${payment.invoice_id}`,
        paid: Number(payment.amount) || 0,
        total: Number.isFinite(invoiceTotal) ? invoiceTotal : null,
        before: previousBalance,
        after: remainingBalance,
        current: payment.current_outstanding == null ? null : Number(payment.current_outstanding),
      },
    ],
    owedNow: null,
  });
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
  const sorted = [...parts].sort((a, b) => Number(a.id) - Number(b.id));
  const first = sorted[0];
  const total = sorted.reduce((sum, part) => sum + receivedPaise(part), 0) / 100;
  const advance =
    sorted.reduce((sum, part) => sum + toPaise(part.advance_kept), 0) / 100;

  // Each invoice's balance just after its part, from its payment history.
  const invoices = sorted.map((part) => {
    const history = allPayments
      .filter((item) => String(item.invoice_id) === String(part.invoice_id))
      .sort(byDateThenId);
    const index = history.findIndex((item) => String(item.id) === String(part.id));
    const paidSoFar = history
      .slice(0, index + 1)
      .reduce((sum, item) => sum + toPaise(item.amount), 0);

    return {
      number: part.invoice_number || `Invoice #${part.invoice_id}`,
      paid: Number(part.amount) || 0,
      after: index < 0 ? null : Math.max(0, toPaise(part.invoice_total) - paidSoFar) / 100,
    };
  });

  openReceipt({
    ref: `RCP-${String(first.id).padStart(6, "0")}`,
    business: businessFrom(businessSettings),
    customer: { name: first.customer_name || "Customer", phone: first.customer_phone || "" },
    date: first.payment_date,
    method: first.payment_method,
    reference: "",
    notes: first.notes || "",
    amount: total,
    advance,
    invoices,
    owedNow: owedNow == null ? null : Number(owedNow),
  });
}

export default function Payments({
  embedded = false,
  initialCustomerId = null,
  initialInvoiceId = null,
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
          (initialCustomerId == null ||
            String(invoice.customer_id) === String(initialCustomerId)) &&
          (initialInvoiceId == null ||
            String(invoice.id) === String(initialInvoiceId)),
      ),
    [outstandingInvoices, initialCustomerId, initialInvoiceId],
  );

  useEffect(() => {
    if (!embedded || loading || embeddedInitialized) return;

    const saved = readPending();
    setPending(saved);

    if (saved) {
      setForm(
        emptyForm({
          ...saved.form,
          payment_date: saved.form.payment_date || saved.paymentDate,
        }),
      );
    } else {
      setForm(
        emptyForm({
          // Choose an invoice only when the customer is already known.
          invoice_id:
            initialInvoiceId != null && companyOutstandingInvoices.length
              ? String(initialInvoiceId)
              : initialCustomerId != null && companyOutstandingInvoices.length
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
            : initialInvoiceId != null
              ? "This invoice has no outstanding balance to collect."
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
    initialInvoiceId,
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
      payments.reduce((sum, payment) => sum + receivedPaise(payment), 0) / 100,
    [payments],
  );

  const upiCollected = useMemo(
    () =>
      payments.reduce(
        (sum, payment) =>
          payment.payment_method === "UPI"
            ? sum + receivedPaise(payment)
            : sum,
        0,
      ) / 100,
    [payments],
  );

  function updateForm(event) {
    const { name, value } = event.target;
    setForm((current) => ({
      ...current,
      [name]: value,
      // Ask again if the amount changes, in case the new one is a mistake.
      ...(name === "amount" ? { keep_advance: false } : {}),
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
  const pendingForDifferentInvoice =
    initialInvoiceId != null &&
    pending &&
    (pending.form.mode !== "one" ||
      String(pending.form.invoice_id) !== String(initialInvoiceId));

  // Money above what's owed can wait for the customer's next bill. Their
  // other unpaid bills come first.
  const chosen = isSplit ? selectedCustomer : selectedInvoice;
  const extraPaise = chosen
    ? Math.max(
        0,
        toPaise(form.amount) -
          toPaise(isSplit ? customerOwes : selectedOutstanding),
      )
    : 0;
  const otherDuesPaise =
    isSplit || !selectedInvoice
      ? 0
      : outstandingInvoices
          .filter(
            (invoice) =>
              String(invoice.customer_id) ===
                String(selectedInvoice.customer_id) &&
              String(invoice.id) !== String(selectedInvoice.id),
          )
          .reduce((sum, invoice) => sum + toPaise(invoice.outstanding_balance), 0);

  function openModal() {
    const saved = readPending();

    setPending(saved);
    setForm(
      emptyForm(
        saved
          ? {
              ...saved.form,
              payment_date: saved.form.payment_date || saved.paymentDate,
            }
          : {},
      ),
    );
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
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(form.payment_date) ||
      Number.isNaN(Date.parse(`${form.payment_date}T00:00:00Z`)) ||
      new Date(`${form.payment_date}T00:00:00Z`).toISOString().slice(0, 10) !==
        form.payment_date
    ) {
      return "Choose a valid payment date.";
    }

    if (!/^\d+(\.\d{1,2})?$/.test(form.amount) || amount <= 0) {
      return "Enter an amount above zero, with up to 2 decimal places.";
    }

    if (extraPaise > 0 && otherDuesPaise > 0) {
      return `${selectedInvoice.customer_name || "This customer"} also owes ${formatMoney(otherDuesPaise / 100)} on other invoices. Pay several invoices at once instead.`;
    }
    if (extraPaise > 0 && !form.keep_advance) {
      return `That's ${formatMoney(extraPaise / 100)} more than is owed. Tick the box to keep it for the next bill, or enter less.`;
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
      setForm(
        emptyForm({
          ...attempt.form,
          payment_date: attempt.form.payment_date || attempt.paymentDate,
        }),
      );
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
        paymentDate: form.payment_date,
        form: isSplit
          ? {
              mode: "split",
              customer_id: selectedCustomer.id,
              order: form.order,
              amount: form.amount,
              payment_method: form.payment_method,
              notes: form.notes.trim(),
              keep_advance: extraPaise > 0 && form.keep_advance,
            }
          : {
              mode: "one",
              invoice_id: String(selectedInvoice.id),
              amount: form.amount,
              payment_method: form.payment_method,
              notes: form.notes.trim(),
              keep_advance: extraPaise > 0 && form.keep_advance,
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
        ...(attempt.form.keep_advance ? { keep_advance: true } : {}),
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
      const kept = Number(response.data.data?.advance_kept) || 0;
      await finishPayment(
        (splitting && Array.isArray(parts)
          ? `${formatMoney(attempt.form.amount)} recorded across ${parts.length} ${parts.length === 1 ? "invoice" : "invoices"}: ${parts
              .map(
                (part) =>
                  `${part.invoice_number || `Invoice #${part.invoice_id}`} ${formatMoney(part.amount)}${part.invoice_status === "PAID" ? " (paid)" : ""}`,
              )
              .join(", ")}.`
          : "Payment recorded.") +
          (kept > 0
            ? ` ${formatMoney(kept)} is kept as an advance for the next bill.`
            : ""),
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
              detail={`${payments.filter((payment) => payment.payment_method !== "ADVANCE").length} payments received`}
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
                            {payment.payment_method === "ADVANCE" ? "" : "+"}
                            {formatMoney(payment.amount)}
                          </span>
                          {Number(payment.advance_kept) > 0 && (
                            <span className="mt-1 block text-xs font-semibold text-violet-700">
                              +{formatMoney(payment.advance_kept)} advance
                            </span>
                          )}
                          {splitParts(payment) && (
                            <span className="mt-1 block text-xs font-semibold text-indigo-700">
                              Part of{" "}
                              {formatMoney(
                                splitParts(payment).reduce(
                                  (sum, part) => sum + receivedPaise(part),
                                  0,
                                ) / 100,
                              )}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-right">
                          {/* An advance is on the receipt it came in with. */}
                          {payment.payment_method !== "ADVANCE" && <button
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
                            title="Open the receipt to print or share"
                            aria-label="Receipt: print or share"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <ReceiptText size={14} /> Receipt
                          </button>}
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
          className={`fixed inset-0 ${embedded ? "z-[80]" : "z-50"} flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-xs`}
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
                    {pendingForDifferentInvoice ? " from another invoice" : ""}
                  </p>
                  <p className="mt-1">
                    {pendingForDifferentInvoice
                      ? "This previous payment is not for the invoice you are viewing. Check payment to confirm its status before collecting for this invoice."
                      : "We couldn&apos;t confirm whether it was recorded. Select Check payment to confirm it. It won&apos;t be recorded twice."}
                  </p>
                </div>
              )}

              <fieldset
                disabled={Boolean(pending)}
                className="m-0 min-w-0 space-y-4 border-0 p-0 disabled:opacity-70"
              >
              {initialInvoiceId == null && (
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
              )}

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
                      disabled={initialInvoiceId != null}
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

              <div>
                <label
                  htmlFor="payment-date"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Payment date
                </label>
                <input
                  id="payment-date"
                  name="payment_date"
                  type="date"
                  value={form.payment_date}
                  onChange={(event) => {
                    updateForm(event);
                    setFormError("");
                  }}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50"
                />
              </div>

              {extraPaise > 0 &&
                (otherDuesPaise > 0 ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                    <p>
                      That&apos;s {formatMoney(extraPaise / 100)} more than this
                      invoice. {selectedInvoice.customer_name || "This customer"}{" "}
                      also owes {formatMoney(otherDuesPaise / 100)} on other
                      invoices, so pay those first.
                    </p>
                    {initialInvoiceId == null ? (
                      <button
                        type="button"
                        onClick={() => {
                          setFormError("");
                          setForm((current) => ({
                            ...current,
                            mode: "split",
                            customer_id: String(selectedInvoice.customer_id),
                            invoice_id: "",
                          }));
                        }}
                        className="mt-2 font-bold underline"
                      >
                        Pay several invoices
                      </button>
                    ) : (
                      <p className="mt-2">
                        To pay several invoices at once, use the Payments page.
                      </p>
                    )}
                  </div>
                ) : (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-violet-200 bg-violet-50 p-3.5 text-xs text-violet-950">
                    <input
                      type="checkbox"
                      checked={form.keep_advance}
                      onChange={(event) => {
                        setFormError("");
                        setForm((current) => ({
                          ...current,
                          keep_advance: event.target.checked,
                        }));
                      }}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      <strong>
                        Keep the extra {formatMoney(extraPaise / 100)} as an
                        advance
                      </strong>
                      <span className="mt-0.5 block">
                        It will be taken off this customer&apos;s next bill.
                      </span>
                    </span>
                  </label>
                ))}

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
