import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../services/api";
import InvoiceForm from "../components/InvoiceForm";
import PendingSave from "../components/PendingSave";
import InvoicePlaces from "../components/InvoicePlaces";
import SendOptions from "../components/SendOptions";
import { getDateRange, isInRange } from "../lib/dateFilter";
import { getInvoiceTypes, getSavedPlaces } from "../lib/invoice";
import {
  downloadInvoice,
  getPendingBalance,
  shareInvoice,
} from "../lib/shareInvoice";
import { indiaToday, toDay } from "../lib/shop";
import {
  FileText,
  Plus,
  Search,
  RefreshCw,
  X,
  Eye,
  CalendarDays,
  Wallet,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  Trash2,
  Share2,
  Download,
  Building2,
  User,
  Receipt,
} from "lucide-react";

const fmt = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

const money = (v) => fmt.format(Number(v) || 0);

const dateText = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(d);
};

const errorText = (e) =>
  e.response?.data?.message ||
  e.response?.data?.error ||
  e.message ||
  "Something went wrong.";

const list = (p, key) =>
  Array.isArray(p)
    ? p
    : Array.isArray(p?.data)
      ? p.data
      : Array.isArray(p?.[key])
        ? p[key]
        : [];

function invoiceStatus(i) {
  // Cancellation is a terminal invoice state and must override payment/due-date logic.
  if (String(i.status || "").toUpperCase() === "CANCELLED") return "CANCELLED";

  const paid = Number(i.total_paid) || 0;
  const total = Number(i.total_amount) || 0;
  const balance =
    i.outstanding_balance != null
      ? Number(i.outstanding_balance)
      : Math.max(0, total - paid);

  if (balance <= 0 && total > 0) return "PAID";

  if (i.due_date) {
    const dueDate = toDay(i.due_date);

    if (dueDate && dueDate < indiaToday() && balance > 0) return "OVERDUE";
  }

  if (paid > 0 || i.payment_status === "PARTIAL") return "PARTIAL";
  return "PENDING";
}

function StatusBadge({ status }) {
  const styles = {
    PAID: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
    PARTIAL: "bg-amber-50 text-amber-700 ring-amber-600/20",
    PENDING: "bg-slate-100 text-slate-700 ring-slate-500/20",
    OVERDUE: "bg-rose-50 text-rose-700 ring-rose-600/20",
    CANCELLED: "bg-slate-100 text-slate-600 ring-slate-500/20",
  };

  const dots = {
    PAID: "bg-emerald-500",
    PARTIAL: "bg-amber-500",
    PENDING: "bg-slate-400",
    OVERDUE: "bg-rose-500",
    CANCELLED: "bg-slate-500",
  };

  const labels = {
    PAID: "Paid",
    PARTIAL: "Partial",
    PENDING: "Pending",
    OVERDUE: "Overdue",
    CANCELLED: "Cancelled",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
        styles[status] || "bg-slate-100 text-slate-600 ring-slate-500/20"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${dots[status] || "bg-slate-400"}`}
      />
      {labels[status] || status}
    </span>
  );
}

function StatCard({ title, value, icon: Icon, description, accent, badge }) {
  const iconStyles =
    {
      indigo: "text-indigo-600 bg-indigo-50/80",
      emerald: "text-emerald-600 bg-emerald-50/80",
      amber: "text-amber-600 bg-amber-50/80",
      rose: "text-rose-600 bg-rose-50/80",
    }[accent] || "text-indigo-600 bg-indigo-50/80";

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-6 transition-all hover:border-slate-300">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          {title}
        </span>
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-xl ${iconStyles}`}
        >
          <Icon size={18} strokeWidth={2} />
        </div>
      </div>

      <div className="mt-4 flex items-baseline gap-2.5">
        <p className="text-2xl font-bold tracking-tight text-slate-900">
          {value}
        </p>
        {badge && (
          <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">
            {badge}
          </span>
        )}
      </div>

      <p className="mt-1.5 text-xs text-slate-500">{description}</p>
    </div>
  );
}

const printEscape = (value) =>
  String(value ?? "—").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );

function openPrintDocument(title, body) {
  const printWindow = window.open("", "_blank");
  if (!printWindow)
    throw new Error("Print window was blocked. Allow pop-ups and try again.");
  printWindow.document.open();
  printWindow.document
    .write(`<!doctype html><html><head><title>${printEscape(title)}</title><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#172033;margin:0;padding:32px;font-size:12px}h1{font-size:24px;margin:0 0 6px}.muted{color:#64748b}.top{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #263b70;padding-bottom:18px;margin-bottom:20px}.section{margin:18px 0}.grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.panel{background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:8px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{padding:9px 8px;border-bottom:1px solid #e2e8f0;text-align:left}th{background:#f1f5f9;font-size:10px;text-transform:uppercase;color:#475569}.right{text-align:right}.totals{width:320px;margin-left:auto}.totals td{border:0;padding:5px 8px}.grand{font-weight:bold;font-size:15px;border-top:1px solid #94a3b8!important}.footer{margin-top:28px;border-top:1px solid #e2e8f0;padding-top:12px;color:#64748b}@page{size:A4;margin:12mm}@media print{body{padding:0}.no-print{display:none}}
  </style></head><body>${body}<script>window.onload=()=>{window.focus();window.print();};</script></body></html>`);
  printWindow.document.close();
}

export default function Invoices({
  embedded = false,
  initialCustomerId = "",
  onClose,
  onInvoiceCreated,
}) {
  const [invoices, setInvoices] = useState([]);
  const [businessSettings, setBusinessSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");
  const [customDateRange, setCustomDateRange] = useState({
    from: "",
    to: "",
  });

  const [selectedInvoice, setSelectedInvoice] = useState(null);
  // The invoice to send or share, and how.
  const [sending, setSending] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const viewInvoiceDetails = useCallback(async (invoice) => {
    if (!invoice?.id) {
      setDetailError("Invalid invoice selected.");
      return;
    }

    setSelectedInvoice(null);
    setDetailError("");
    setDetailLoading(true);

    try {
      const response = await api.get(`/invoices/${invoice.id}`);
      const invoiceData = response.data?.data;

      if (!response.data?.success || !invoiceData) {
        throw new Error("Unable to load invoice details.");
      }

      setSelectedInvoice(invoiceData);
    } catch (error) {
      setDetailError(errorText(error));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const cancelSelectedInvoice = async () => {
    if (!selectedInvoice?.id || cancellingInvoice) return;

    const status = String(selectedInvoice.status || "").toUpperCase();
    const paidAmount = Number(selectedInvoice.total_paid || 0);

    if (status === "CANCELLED") {
      setDetailError("This invoice is already cancelled.");
      return;
    }

    if (paidAmount > 0) {
      setDetailError("Invoices with recorded payments cannot be cancelled.");
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to cancel invoice ${
        selectedInvoice.invoice_number || ""
      }?\n\nThis action cannot be undone. Any stock deducted by this invoice will be restored.`,
    );

    if (!confirmed) return;

    setCancellingInvoice(true);
    setDetailError("");

    try {
      const response = await api.post(`/invoices/${selectedInvoice.id}/cancel`);

      if (!response.data?.success) {
        throw new Error(response.data?.message || "Unable to cancel invoice.");
      }

      await load(true);
      await viewInvoiceDetails(selectedInvoice);
    } catch (error) {
      setDetailError(errorText(error));
    } finally {
      setCancellingInvoice(false);
    }
  };

  // Companies opens the form straight away.
  const [open, setOpen] = useState(embedded);
  const [success, setSuccess] = useState("");
  const [sharingId, setSharingId] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [cancellingInvoice, setCancellingInvoice] = useState(false);

  const canCreate =
    getInvoiceTypes(businessSettings?.gst_registration_type).length > 0;

  const load = useCallback(async (refresh = false) => {
    // The form loads what it needs.
    if (embedded) return;

    if (refresh) setRefreshing(true);
    else setLoading(true);
    setPageError("");

    try {
      const [invoiceResponse, settingsResponse] = await Promise.all([
        api.get("/invoices"),
        api.get("/settings"),
      ]);

      setInvoices(list(invoiceResponse.data, "invoices"));
      setBusinessSettings(settingsResponse.data?.data || null);
    } catch (e) {
      setPageError(errorText(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [embedded]);

  useEffect(() => {
    load();
  }, [load]);

  // If the page is still open after midnight, the filters move to the new day
  // the next time it updates.
  const today = indiaToday();

  const periodInvoices = useMemo(() => {
    const range = getDateRange(dateFilter, customDateRange, today);

    return invoices.filter((invoice) => isInRange(invoice.invoice_date, range));
  }, [invoices, dateFilter, customDateRange, today]);

  const rows = useMemo(
    () =>
      periodInvoices
        .map((i) => ({ ...i, displayStatus: invoiceStatus(i) }))
        .filter((i) => {
          const q = search.trim().toLowerCase();
          const match =
            !q ||
            [i.invoice_number, i.customer_name, i.customer_phone].some((v) =>
              String(v || "")
                .toLowerCase()
                .includes(q),
            );
          return (
            match &&
            (statusFilter === "ALL" || i.displayStatus === statusFilter)
          );
        }),
    [periodInvoices, search, statusFilter],
  );

  // Cancelled invoices stay visible in the table, but are excluded from all
  // financial and overdue summary calculations.
  const activePeriodInvoices = useMemo(
    () => periodInvoices.filter((i) => invoiceStatus(i) !== "CANCELLED"),
    [periodInvoices],
  );
  const billed = useMemo(
    () =>
      activePeriodInvoices.reduce(
        (s, i) => s + (Number(i.total_amount) || 0),
        0,
      ),
    [activePeriodInvoices],
  );
  const paid = useMemo(
    () =>
      activePeriodInvoices.reduce((s, i) => s + (Number(i.total_paid) || 0), 0),
    [activePeriodInvoices],
  );
  const outstanding = useMemo(
    () =>
      activePeriodInvoices.reduce(
        (s, i) => s + Math.max(0, Number(i.outstanding_balance) || 0),
        0,
      ),
    [activePeriodInvoices],
  );
  const overdueCount = useMemo(
    () =>
      activePeriodInvoices.filter((i) => invoiceStatus(i) === "OVERDUE").length,
    [activePeriodInvoices],
  );

  const configurationError =
    !embedded && !loading && !pageError && !canCreate
      ? "Save your GST registration in Settings before creating an invoice."
      : "";

  async function printInvoice(invoice, showPending) {
    let printWindow;
    try {
      // Open synchronously from the user's click so the browser does not block the popup.
      printWindow = window.open("", "_blank");
      if (!printWindow)
        throw new Error(
          "Print window was blocked. Allow pop-ups and try again.",
        );
      printWindow.document.write(
        "<p style='font-family:Arial;padding:24px'>Preparing invoice for printing…</p>",
      );

      const [response, pending] = await Promise.all([
        api.get(`/invoices/${invoice.id}`),
        showPending ? getPendingBalance(invoice.id) : null,
      ]);
      const data = response.data?.data;
      if (!response.data?.success || !data)
        throw new Error("Unable to load invoice details.");

      const esc = printEscape;
      const pendingRows = pending?.other_count
        ? `<tr><td>Other unpaid invoices (${esc(pending.other_count)})</td><td class="num">${money(pending.other_invoices)}</td></tr>
              <tr class="balance-row"><td>Total pending balance</td><td class="num">${money(pending.total)}</td></tr>
              <tr><td colspan="2" class="pending-note">As of ${esc(dateText(indiaToday()))}. Other invoices aren't part of this invoice's total or GST.</td></tr>`
        : "";
      const typeLabels = {
        GST_TAX_INVOICE: "TAX INVOICE",
        BILL_OF_SUPPLY: "BILL OF SUPPLY",
        NON_GST_INVOICE: "INVOICE",
      };
      const documentTitle = typeLabels[data.invoice_type] || "INVOICE";
      const invoiceNumber = data.invoice_number || `INV-${data.id}`;
      const company =
        data.supplier_trade_name || data.supplier_legal_name || "Business";
      const customer =
        data.recipient_trade_name || data.customer_name || "Customer";
      const items = Array.isArray(data.items) ? data.items : [];

      const itemRows = items
        .map((item, index) => {
          const qty = Number(item.quantity) || 0;
          const rate = Number(item.unit_price) || 0;
          const lineAmount = Number(item.line_total) || 0;
          return `<tr>
            <td class="serial">${index + 1}</td>
            <td><strong>${esc(item.description || "—")}</strong></td>
            <td>${esc(item.hsn_sac_code || "—")}</td>
            <td class="num">${esc(item.quantity ?? "—")}</td>
            <td class="num">${money(rate)}</td>
            <td class="num">${esc(item.tax_rate ?? 0)}%</td>
            <td class="num amount">${money(lineAmount)}</td>
          </tr>`;
        })
        .join("");

      const taxRows = [
        ["CGST", data.cgst_total],
        ["SGST", data.sgst_total],
        ["IGST", data.igst_total],
      ]
        .filter(([, value]) => Number(value) > 0)
        .map(
          ([label, value]) =>
            `<tr><td>${label}</td><td class="num">${money(value)}</td></tr>`,
        )
        .join("");

      const discountRow =
        Number(data.discount_amount) > 0
          ? `<tr><td>Discount</td><td class="num">−${money(data.discount_amount)}</td></tr>`
          : "";
      const taxTreatmentNote =
        data.invoice_type === "BILL_OF_SUPPLY"
          ? `Bill of Supply${data.bill_of_supply_reason ? ` · ${String(data.bill_of_supply_reason).replaceAll("_", " ")}` : ""}`
          : data.invoice_type === "NON_GST_INVOICE"
            ? "Non-GST invoice"
            : "";
      const supplierAddress = data.supplier_registered_address || "";
      const recipientAddress = data.recipient_registered_address || "";
      const places = getSavedPlaces(data);
      const addressHtml = (value) => esc(value).replace(/\n/g, "<br>");
      const recipientState = places.customerState
        ? `<div class="meta-line"><b>State:</b> ${esc(places.customerState)}</div>`
        : "";
      const delivery = [
        places.deliveryAddress && addressHtml(places.deliveryAddress),
        places.deliveryState && esc(places.deliveryState),
      ]
        .filter(Boolean)
        .join("<br>");
      const deliveryBlock = delivery
        ? `<div class="address"><b>Delivered to:</b><br>${delivery}</div>`
        : "";
      const supplierGstin = data.supplier_gstin
        ? `<div class="meta-line"><b>GSTIN:</b> ${esc(data.supplier_gstin)}</div>`
        : "";
      const recipientGstin = data.recipient_gstin
        ? `<div class="meta-line"><b>GSTIN:</b> ${esc(data.recipient_gstin)}</div>`
        : "";
      const customerPhone = data.customer_phone
        ? `<div class="meta-line"><b>Phone:</b> ${esc(data.customer_phone)}</div>`
        : "";
      const placeOfSupply = places.placeOfSupply
        ? `<div><span>Place of Supply</span><strong>${esc(places.placeOfSupply)}</strong></div>`
        : "";
      const reverseCharge = data.reverse_charge
        ? `<div><span>Reverse Charge</span><strong>${esc(data.reverse_charge)}</strong></div>`
        : "";
      const balance =
        data.outstanding_balance != null
          ? Number(data.outstanding_balance)
          : Math.max(
              0,
              (Number(data.total_amount) || 0) - (Number(data.total_paid) || 0),
            );

      const paymentDetailsEnabled = Number(data.payment_details_enabled) === 1;

      const paymentDetailRows = [
        ["Bank", data.payment_bank_name],
        ["Account Holder", data.payment_account_holder],
        ["Account Number", data.payment_account_number],
        ["IFSC", data.payment_ifsc],
        ["Branch", data.payment_branch],
      ]
        .filter(([, value]) => value != null && String(value).trim() !== "")
        .map(
          ([label, value]) =>
            `<div class="payment-detail-row">
        <span>${esc(label)}</span>
        <strong>${esc(value)}</strong>
      </div>`,
        )
        .join("");

      const paymentDetailsSection =
        paymentDetailsEnabled && paymentDetailRows.length > 0
          ? `<section class="bank-details">
        <div class="eyebrow">PAYMENT DETAILS</div>
        <div class="bank-details-content">
          <div class="bank-details-list">
            ${paymentDetailRows}
          </div>
        </div>
      </section>`
          : "";
      const body = `
        <main class="invoice-sheet">
          <div class="copy-label">ORIGINAL FOR RECIPIENT</div>
          <header class="invoice-header">
            <div class="supplier-block">
              <div class="eyebrow">FROM</div>
              <h1>${esc(company)}</h1>
              ${supplierAddress ? `<p class="address">${esc(supplierAddress).replace(/\n/g, "<br>")}</p>` : ""}
              ${supplierGstin}
            </div>
            <div class="document-block">
              <div class="document-title">${documentTitle}</div>
              <div class="invoice-number">${esc(invoiceNumber)}</div>
            </div>
          </header>

          <section class="meta-grid">
            <div><span>Invoice Date</span><strong>${esc(dateText(data.invoice_date))}</strong></div>
            <div><span>Due Date</span><strong>${esc(dateText(data.due_date))}</strong></div>
            ${placeOfSupply}
            ${reverseCharge}
          </section>

          <section class="party-grid">
            <div class="party-card">
              <div class="eyebrow">BILL TO</div>
              <h2>${esc(customer)}</h2>
              ${customerPhone}
              ${recipientAddress ? `<div class="address">${esc(recipientAddress).replace(/\n/g, "<br>")}</div>` : ""}
              ${recipientState}
              ${recipientGstin}
              ${deliveryBlock}
            </div>
            <div class="party-card">
              <div class="eyebrow">INVOICE DETAILS</div>
              <div class="detail-line"><span>Document</span><strong>${esc(documentTitle)}</strong></div>
              <div class="detail-line"><span>Invoice No.</span><strong>${esc(invoiceNumber)}</strong></div>
              ${taxTreatmentNote ? `<div class="detail-line"><span>Supply Type</span><strong>${esc(taxTreatmentNote)}</strong></div>` : ""}
            </div>
          </section>

          <section class="items-section">
            <table class="items-table">
              <thead><tr>
                <th class="serial">#</th><th>Description of Goods / Services</th><th>HSN/SAC</th>
                <th class="num">Qty</th><th class="num">Rate (₹)</th><th class="num">GST</th><th class="num">Amount (₹)</th>
              </tr></thead>
              <tbody>${itemRows || `<tr><td colspan="7" class="empty-row">No line items available</td></tr>`}</tbody>
            </table>
          </section>

          <section class="summary-grid">
            <div class="amount-summary-spacer"></div>
            <table class="totals-table">
              <tr><td>Subtotal</td><td class="num">${money(data.subtotal_amount)}</td></tr>
              ${discountRow}
              ${taxRows}
              <tr class="grand-total"><td>Grand Total</td><td class="num">${money(data.total_amount)}</td></tr>
              <tr><td>Total Paid</td><td class="num paid">${money(data.total_paid)}</td></tr>
              <tr class="balance-row"><td>Balance Due</td><td class="num">${money(balance)}</td></tr>
              ${pendingRows}
            </table>
          </section>

          ${paymentDetailsSection}

          <footer class="invoice-footer">
            <p>This is a computer-generated document.</p>
            <div class="signature-area"><span>For ${esc(company)}</span><div class="signature-line"></div><strong>Authorised Signatory</strong></div>
          </footer>
        </main>`;

      printWindow.document.open();
      printWindow.document.write(`<!doctype html>
        <html><head><title>${esc(invoiceNumber)} - ${esc(documentTitle)}</title>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          *{box-sizing:border-box}
          html,body{margin:0;padding:0;color:#18243a;font-family:Arial,Helvetica,sans-serif;font-size:10.5px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
          body{background:#edf1f6;padding:24px}
          .invoice-sheet{position:relative;max-width:190mm;min-height:265mm;margin:0 auto;background:#fff;padding:13mm 14mm;box-shadow:0 8px 32px rgba(15,23,42,.12)}
          .copy-label{text-align:right;color:#344256;font-size:8px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;margin-bottom:11px}
          .invoice-header{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;background:#172b4d;color:#fff;padding:20px 22px;margin:0 -14mm 17px;border-bottom:4px solid #b99a59}
          .supplier-block{max-width:62%}.supplier-block .eyebrow{color:#e8edf5}.supplier-block h1{font-size:20px;line-height:1.2;margin:7px 0;color:#fff;letter-spacing:.01em}.address{line-height:1.55;color:#f3f6fa;margin:5px 0;white-space:normal}.meta-line{margin-top:5px;color:#f3f6fa}
          .eyebrow{font-size:8px;font-weight:700;letter-spacing:.14em;color:#344256;text-transform:uppercase}
          .document-block{text-align:right;min-width:155px}.document-title{font-size:20px;font-weight:800;color:#fff;letter-spacing:.06em}.invoice-number{font-size:13px;font-weight:700;margin-top:8px;color:#fff}
          .meta-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;padding:12px 14px;background:#f5f7fa;border:1px solid #dce3ec;border-left:3px solid #b99a59}.meta-grid span,.detail-line span{display:block;color:#344256;font-size:8px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;margin-bottom:5px}.meta-grid strong,.detail-line strong{font-size:10px;color:#1b2b45}
          .party-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px;margin:16px 0}.party-card{border:1px solid #dce3ec;padding:13px 14px;min-height:94px;background:#fff}.party-card h2{font-size:13px;margin:7px 0;color:#172b4d}.totals-table .pending-note{font-size:10px;font-weight:400;color:#526371;text-align:left}.party-card .address,.party-card .meta-line{color:#344054;overflow-wrap:anywhere}.detail-line{display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid #edf0f4}.detail-line:last-child{border-bottom:0}
          .items-section{margin-top:15px}.items-table{width:100%;border-collapse:collapse;table-layout:auto}.items-table th{background:#172b4d;color:#fff;font-size:8px;text-transform:uppercase;letter-spacing:.06em;text-align:left;padding:10px 7px;border:1px solid #172b4d}.items-table td{padding:10px 7px;border:1px solid #dce3ec;vertical-align:top;line-height:1.45;color:#26364e}.items-table tbody tr:nth-child(even){background:#f8fafc}.items-table .serial{width:28px;text-align:center}.items-table th:nth-child(2){min-width:145px}.num{text-align:right;white-space:nowrap}.amount{font-weight:700;color:#172b4d}.empty-row{text-align:center;color:#344256;padding:18px!important}
          .summary-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start;margin-top:18px}.amount-summary-spacer{min-height:1px}.totals-table{width:100%;border-collapse:collapse}.totals-table td{padding:6px 8px;border-bottom:1px solid #edf0f4;color:#26364e}.totals-table .grand-total td{border-top:2px solid #172b4d;border-bottom:0;padding-top:10px;font-size:13px;font-weight:800;color:#172b4d}.totals-table .paid{color:#18745a;font-weight:700}.totals-table .balance-row td{font-weight:800;color:#172b4d;background:#f1f4f8;border-top:1px solid #cbd5e1}
          .bank-details{margin-top:19px;padding:14px 16px;border:1px solid #d5dde8;border-top:3px solid #172b4d;break-inside:avoid;background:#fff}.bank-details-content{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-top:11px}.bank-details-list{display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;flex:1}.payment-detail-row{display:flex;flex-direction:column;gap:4px;min-width:0}.payment-detail-row span{font-size:8px;color:#344256;font-weight:600;letter-spacing:.04em;text-transform:uppercase}.payment-detail-row strong{font-size:10px;color:#172b4d;overflow-wrap:anywhere}
          .invoice-footer{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-top:1px solid #dce3ec;margin-top:27px;padding-top:14px;color:#344256;font-size:8px}.signature-area{min-width:175px;text-align:center;color:#172b4d}.signature-area>span{display:block;font-weight:700;margin-bottom:38px}.signature-line{border-top:1px solid #718096;margin-bottom:6px}.signature-area strong{font-size:8px;letter-spacing:.04em;text-transform:uppercase}
          @page{size:A4 portrait;margin:0}
          @media print{html,body{background:#fff}body{padding:0}.invoice-sheet{max-width:none;min-height:297mm;margin:0;padding:13mm 14mm;box-shadow:none}.invoice-header{margin-left:-14mm;margin-right:-14mm}.party-card,.amount-words,.meta-grid,.items-table tr,.bank-details{break-inside:avoid}.items-table thead{display:table-header-group}}
          @media screen and (max-width:700px){body{padding:0}.invoice-sheet{padding:18px}.invoice-header{margin:0 -18px 16px;padding:18px;flex-direction:column}.document-block{text-align:left}.supplier-block{max-width:100%}.meta-grid{grid-template-columns:1fr 1fr}.party-grid,.summary-grid{grid-template-columns:1fr}.bank-details-list{grid-template-columns:1fr 1fr}.invoice-footer{align-items:flex-start}}
        </style></head><body>${body}<script>window.onload=()=>{window.focus();window.print();};</script></body></html>`);
      printWindow.document.close();
    } catch (error) {
      if (printWindow && !printWindow.closed) printWindow.close();
      setPageError(errorText(error));
    }
  }

  async function downloadInvoicePdf(invoice, showPending) {
    if (sharingId !== null || downloadingId !== null) return;

    setDownloadingId(invoice.id);
    setSuccess("");
    setPageError("");

    try {
      setSuccess(await downloadInvoice(invoice, showPending));
    } catch (error) {
      setPageError(errorText(error));
    } finally {
      setDownloadingId(null);
    }
  }

  async function shareInvoiceOnWhatsApp(invoice, showPending) {
    if (sharingId !== null || downloadingId !== null) return;

    setSharingId(invoice.id);
    setSuccess("");
    setPageError("");

    try {
      setSuccess(
        await shareInvoice({
          invoice,
          customerName: invoice.customer_name,
          phone: invoice.customer_phone,
          shopName: businessSettings?.business_name,
          showPending,
        }),
      );
    } catch (error) {
      setPageError(errorText(error));
    } finally {
      setSharingId(null);
    }
  }

  // Close the form, so the same invoice can't be created again.
  async function finishInvoice() {
    setOpen(false);
    setSuccess("Invoice generated and recorded successfully.");

    if (embedded && onInvoiceCreated) {
      onInvoiceCreated();
    } else {
      await load(true);
    }
  }

  return (
    <div className="space-y-6">
      {configurationError && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 text-sm text-amber-800"
        >
          <AlertCircle size={18} className="shrink-0 text-amber-600" />
          <span>{configurationError}</span>
        </div>
      )}

      {!embedded && !open && (
        <PendingSave kind="invoice" onSaved={finishInvoice} />
      )}

      {!embedded && (
        <>
          {/* Clean Header */}
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                Invoices
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Create invoices and track what customers owe.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => load(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw
                  size={15}
                  className={refreshing ? "animate-spin" : ""}
                />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                onClick={() => setOpen(true)}
                disabled={!canCreate}
                title={
                  !canCreate
                    ? "Configure business GST registration details to create invoices."
                    : undefined
                }
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus size={16} />
                <span>New Invoice</span>
              </button>
            </div>
          </div>

          {/* Toast Alert */}
          {success && (
            <div
              role="status"
              className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3.5 text-sm text-emerald-800"
            >
              <div className="flex items-center gap-3">
                <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
                <p className="font-medium">{success}</p>
              </div>
              <button
                type="button"
                onClick={() => setSuccess("")}
                className="rounded-lg p-1 text-emerald-600 transition hover:bg-emerald-100"
              >
                <X size={16} />
              </button>
            </div>
          )}

          {/* Metric Cards */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              title="Total Invoiced"
              value={loading ? "—" : money(billed)}
              icon={FileText}
              description={`${activePeriodInvoices.length} invoices in period`}
              accent="indigo"
            />
            <StatCard
              title="Collected"
              value={loading ? "—" : money(paid)}
              icon={CheckCircle2}
              description="Total settled amount"
              accent="emerald"
            />
            <StatCard
              title="Outstanding"
              value={loading ? "—" : money(outstanding)}
              icon={Wallet}
              description="Pending receivable balance"
              accent="amber"
            />
            <StatCard
              title="Overdue"
              value={loading ? "—" : overdueCount}
              icon={CalendarDays}
              description="Passed contractual due date"
              accent="rose"
              badge={overdueCount > 0 ? "Action needed" : null}
            />
          </div>

          {/* Main Table Card */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
            {/* Two-Tier Spacious Toolbar */}
            <div className="border-b border-slate-100 p-5 space-y-4">
              {/* Top Row: Search + Date Filter */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-xs">
                  <Search
                    size={16}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search invoice # or customer..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/60 py-2 pl-10 pr-4 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    id="invoice-date-filter"
                    aria-label="Invoice period"
                    value={dateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 outline-none transition focus:border-indigo-500"
                  >
                    <option value="ALL">All Time</option>
                    <option value="TODAY">Today</option>
                    <option value="WEEK">This Week</option>
                    <option value="MONTH">This Month</option>
                    <option value="YEAR">This Year</option>
                    <option value="CUSTOM">Custom Range</option>
                  </select>

                  {dateFilter === "CUSTOM" && (
                    <div className="flex items-center gap-2">
                      <input
                        type="date"
                        aria-label="From date"
                        value={customDateRange.from}
                        max={customDateRange.to || undefined}
                        onChange={(e) =>
                          setCustomDateRange((range) => ({
                            ...range,
                            from: e.target.value,
                          }))
                        }
                        className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-indigo-500"
                      />
                      <span className="text-xs text-slate-400">to</span>
                      <input
                        type="date"
                        aria-label="To date"
                        value={customDateRange.to}
                        min={customDateRange.from || undefined}
                        onChange={(e) =>
                          setCustomDateRange((range) => ({
                            ...range,
                            to: e.target.value,
                          }))
                        }
                        className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-indigo-500"
                      />
                    </div>
                  )}

                  {dateFilter !== "ALL" && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFilter("ALL");
                        setCustomDateRange({ from: "", to: "" });
                      }}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {/* Bottom Row: Clean Status Tabs */}
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1">
                {[
                  { id: "ALL", label: "All", count: periodInvoices.length },
                  {
                    id: "PENDING",
                    label: "Pending",
                    count: periodInvoices.filter(
                      (i) => invoiceStatus(i) === "PENDING",
                    ).length,
                  },
                  {
                    id: "PARTIAL",
                    label: "Partial",
                    count: periodInvoices.filter(
                      (i) => invoiceStatus(i) === "PARTIAL",
                    ).length,
                  },
                  {
                    id: "PAID",
                    label: "Paid",
                    count: periodInvoices.filter(
                      (i) => invoiceStatus(i) === "PAID",
                    ).length,
                  },
                  {
                    id: "OVERDUE",
                    label: "Overdue",
                    count: overdueCount,
                  },
                  {
                    id: "CANCELLED",
                    label: "Cancelled",
                    count: periodInvoices.filter(
                      (i) => invoiceStatus(i) === "CANCELLED",
                    ).length,
                  },
                ].map((tab) => {
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setStatusFilter(tab.id)}
                      className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.2 text-xs ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {pageError && (
              <div className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertCircle size={15} /> Failed to sync invoices
                </div>
                <p className="mt-1 opacity-90">{pageError}</p>
              </div>
            )}

            {loading ? (
              <div className="flex flex-col items-center justify-center py-24 text-slate-400">
                <LoaderCircle
                  size={28}
                  className="animate-spin text-indigo-600"
                />
                <p className="mt-3 text-sm font-medium">Loading invoices...</p>
              </div>
            ) : rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-center px-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                  <FileText size={22} />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-900">
                  No invoices found
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  {search
                    ? "Try adjusting your search query or clearing active filters."
                    : dateFilter !== "ALL"
                      ? "No invoices were issued during the selected period."
                      : "Create your first invoice to start tracking billing."}
                </p>
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  disabled={!canCreate}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Plus size={14} /> Create Invoice
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50/50 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="py-3.5 pl-6 pr-4">Invoice</th>
                      <th className="px-4 py-3.5">Customer</th>
                      <th className="px-4 py-3.5">Issued / Due</th>
                      <th className="px-4 py-3.5 text-right">Total</th>
                      <th className="px-4 py-3.5 text-right">Balance Due</th>
                      <th className="px-4 py-3.5 text-center">Status</th>
                      <th className="py-3.5 pl-4 pr-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((i) => {
                      const balance = Number(i.outstanding_balance) || 0;
                      return (
                        <tr
                          key={i.id}
                          className="group transition-colors hover:bg-slate-50/70"
                        >
                          <td className="py-4 pl-6 pr-4">
                            <button
                              type="button"
                              onClick={() => viewInvoiceDetails(i)}
                              className="font-semibold text-indigo-600 hover:text-indigo-800 hover:underline"
                            >
                              {i.invoice_number || `INV-${i.id}`}
                            </button>
                            <p className="mt-0.5 text-xs text-slate-400">
                              Paid: {money(i.total_paid)}
                            </p>
                          </td>

                          <td className="px-4 py-4">
                            <p className="font-medium text-slate-900">
                              {i.customer_name || "Unknown customer"}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {i.customer_phone || "No phone"}
                            </p>
                          </td>

                          <td className="px-4 py-4 text-xs">
                            <p className="font-medium text-slate-700">
                              {dateText(i.invoice_date)}
                            </p>
                            <p className="mt-0.5 text-slate-400">
                              Due {dateText(i.due_date)}
                            </p>
                          </td>

                          <td className="whitespace-nowrap px-4 py-4 text-right font-semibold text-slate-900">
                            {money(i.total_amount)}
                          </td>

                          <td className="whitespace-nowrap px-4 py-4 text-right">
                            <span
                              className={`font-semibold ${
                                balance > 0
                                  ? "text-slate-900"
                                  : "text-slate-400"
                              }`}
                            >
                              {money(balance)}
                            </span>
                          </td>

                          <td className="px-4 py-4 text-center">
                            <StatusBadge status={i.displayStatus} />
                          </td>

                          {/* Clean Icon-Only Action Group */}
                          <td className="py-4 pl-4 pr-6 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => viewInvoiceDetails(i)}
                                title="View Details"
                                aria-label="View Details"
                                className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                              >
                                <Eye size={16} />
                              </button>

                              <button
                                type="button"
                                onClick={() => setSending({ invoice: i, action: "download" })}
                                disabled={
                                  sharingId !== null || downloadingId !== null
                                }
                                title="Download PDF"
                                aria-label="Download PDF"
                                className="rounded-lg p-2 text-slate-500 transition hover:bg-indigo-50 hover:text-indigo-600 disabled:opacity-40"
                              >
                                {downloadingId === i.id ? (
                                  <LoaderCircle
                                    size={16}
                                    className="animate-spin text-indigo-600"
                                  />
                                ) : (
                                  <Download size={16} />
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => setSending({ invoice: i, action: "share" })}
                                disabled={
                                  sharingId !== null || downloadingId !== null
                                }
                                title="Share on WhatsApp"
                                aria-label="Share on WhatsApp"
                                className="rounded-lg p-2 text-slate-500 transition hover:bg-emerald-50 hover:text-emerald-600 disabled:opacity-40"
                              >
                                {sharingId === i.id ? (
                                  <LoaderCircle
                                    size={16}
                                    className="animate-spin text-emerald-600"
                                  />
                                ) : (
                                  <Share2 size={16} />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {!loading && !pageError && rows.length > 0 && (
              <div className="border-t border-slate-100 bg-slate-50/40 px-6 py-3 text-xs text-slate-500">
                Showing {rows.length} of {periodInvoices.length} invoices
              </div>
            )}
          </section>
        </>
      )}

      {/* Invoice Detail Modal */}
      {(selectedInvoice || detailLoading || detailError) && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/40 p-4 backdrop-blur-xs">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="invoice-detail-title"
            className="my-auto max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white/95 px-6 py-4 backdrop-blur">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Receipt size={18} />
                </div>
                <div>
                  <h2
                    id="invoice-detail-title"
                    className="text-base font-bold text-slate-900"
                  >
                    {selectedInvoice?.invoice_number || "Invoice Details"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Tax breakdown & payment summary
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedInvoice(null);
                  setDetailError("");
                }}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close invoice details"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6">
              {detailLoading ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500">
                  <LoaderCircle
                    size={28}
                    className="animate-spin text-indigo-600"
                  />
                  <p className="mt-3 text-sm">Loading invoice details...</p>
                </div>
              ) : detailError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  {detailError}
                </div>
              ) : selectedInvoice ? (
                <div className="space-y-6">
                  {/* Top Metadata Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-50 p-4">
                    <div className="flex flex-wrap gap-6 text-xs">
                      <div>
                        <span className="text-slate-400 block">
                          Issued Date
                        </span>
                        <span className="mt-0.5 font-semibold text-slate-800 block">
                          {dateText(selectedInvoice.invoice_date)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Due Date</span>
                        <span className="mt-0.5 font-semibold text-slate-800 block">
                          {dateText(selectedInvoice.due_date)}
                        </span>
                      </div>
                    </div>

                    <StatusBadge status={invoiceStatus(selectedInvoice)} />
                  </div>

                  {/* Parties Grid */}
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200/80 p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                        <Building2 size={14} />
                        <span>FROM</span>
                      </div>
                      <h4 className="mt-2 font-bold text-slate-900">
                        {selectedInvoice.supplier_trade_name ||
                          selectedInvoice.supplier_legal_name ||
                          "—"}
                      </h4>
                      {selectedInvoice.supplier_gstin && (
                        <p className="mt-1 text-xs font-medium text-slate-600">
                          GSTIN: {selectedInvoice.supplier_gstin}
                        </p>
                      )}
                      <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-500">
                        {selectedInvoice.supplier_registered_address ||
                          "Address not available"}
                      </p>
                    </div>

                    <div className="rounded-2xl border border-slate-200/80 p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                        <User size={14} />
                        <span>BILL TO</span>
                      </div>
                      <h4 className="mt-2 font-bold text-slate-900">
                        {selectedInvoice.recipient_trade_name ||
                          selectedInvoice.customer_name ||
                          "—"}
                      </h4>
                      {selectedInvoice.customer_phone && (
                        <p className="mt-1 text-xs text-slate-600">
                          {selectedInvoice.customer_phone}
                        </p>
                      )}
                      {selectedInvoice.recipient_gstin && (
                        <p className="mt-0.5 text-xs font-medium text-slate-600">
                          GSTIN: {selectedInvoice.recipient_gstin}
                        </p>
                      )}
                      <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-500">
                        {selectedInvoice.recipient_registered_address ||
                          "Address not available"}
                      </p>
                      <InvoicePlaces invoice={selectedInvoice} />
                    </div>
                  </div>

                  {/* Items Table */}
                  <div className="overflow-x-auto rounded-2xl border border-slate-200/80">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Item</th>
                          <th className="px-3 py-3">HSN/SAC</th>
                          <th className="px-3 py-3 text-right">Qty</th>
                          <th className="px-3 py-3 text-right">Rate</th>
                          <th className="px-3 py-3 text-right">GST</th>
                          <th className="px-4 py-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedInvoice.items || []).map((item) => (
                          <tr key={item.id}>
                            <td className="px-4 py-3.5 font-medium text-slate-900">
                              {item.description}
                            </td>
                            <td className="px-3 py-3.5 text-slate-500">
                              {item.hsn_sac_code || "—"}
                            </td>
                            <td className="px-3 py-3.5 text-right text-slate-700">
                              {item.quantity}
                            </td>
                            <td className="px-3 py-3.5 text-right text-slate-700">
                              {money(item.unit_price)}
                            </td>
                            <td className="px-3 py-3.5 text-right text-slate-500">
                              {Number(item.tax_rate || 0)}%
                            </td>
                            <td className="px-4 py-3.5 text-right font-semibold text-slate-900">
                              {money(item.line_total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Totals & Balance Summary */}
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="rounded-2xl bg-slate-50 p-4 text-xs space-y-2.5 self-start">
                      <p className="font-semibold text-slate-700">
                        Payment Status
                      </p>
                      <div className="flex justify-between text-slate-500">
                        <span>Paid to Date</span>
                        <span className="font-semibold text-emerald-700">
                          {money(selectedInvoice.total_paid)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-slate-200 pt-2 text-slate-800">
                        <span className="font-semibold">Balance Due</span>
                        <span className="font-bold text-rose-600">
                          {money(selectedInvoice.outstanding_balance)}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-2xl bg-slate-50 p-4 text-xs space-y-2">
                      <div className="flex justify-between text-slate-500">
                        <span>Subtotal</span>
                        <span className="font-medium text-slate-800">
                          {money(selectedInvoice.subtotal_amount)}
                        </span>
                      </div>
                      {Number(selectedInvoice.discount_amount) > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>Discount</span>
                          <span className="font-medium text-rose-600">
                            −{money(selectedInvoice.discount_amount)}
                          </span>
                        </div>
                      )}
                      {Number(selectedInvoice.cgst_total) > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>CGST</span>
                          <span>{money(selectedInvoice.cgst_total)}</span>
                        </div>
                      )}
                      {Number(selectedInvoice.sgst_total) > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>SGST</span>
                          <span>{money(selectedInvoice.sgst_total)}</span>
                        </div>
                      )}
                      {Number(selectedInvoice.igst_total) > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>IGST</span>
                          <span>{money(selectedInvoice.igst_total)}</span>
                        </div>
                      )}
                      <div className="flex justify-between border-t border-slate-200 pt-2.5 text-sm font-bold text-slate-900">
                        <span>Grand Total</span>
                        <span className="text-indigo-600">
                          {money(selectedInvoice.total_amount)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Modal Footer Actions */}
                  <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      onClick={() =>
                        setSending({ invoice: selectedInvoice, action: "print" })
                      }
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Receipt size={15} />
                      Print Invoice
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSending({
                          invoice: selectedInvoice,
                          action: "download",
                        })
                      }
                      disabled={downloadingId !== null || sharingId !== null}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Download size={15} />
                      Download PDF
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setSending({ invoice: selectedInvoice, action: "share" })
                      }
                      disabled={sharingId !== null || downloadingId !== null}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Share2 size={15} />
                      Share via WhatsApp
                    </button>
                    {String(selectedInvoice.status || "").toUpperCase() !==
                      "CANCELLED" &&
                      Number(selectedInvoice.total_paid || 0) === 0 && (
                        <button
                          type="button"
                          onClick={cancelSelectedInvoice}
                          disabled={
                            cancellingInvoice ||
                            sharingId !== null ||
                            downloadingId !== null
                          }
                          className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {cancellingInvoice ? (
                            <LoaderCircle size={15} className="animate-spin" />
                          ) : (
                            <Trash2 size={15} />
                          )}
                          {cancellingInvoice
                            ? "Cancelling..."
                            : "Cancel Invoice"}
                        </button>
                      )}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      )}

      {sending && (
        <SendOptions
          invoice={sending.invoice}
          action={sending.action}
          onClose={() => setSending(null)}
          onConfirm={(showPending) => {
            const run = {
              download: downloadInvoicePdf,
              print: printInvoice,
              share: shareInvoiceOnWhatsApp,
            }[sending.action];

            setSending(null);
            run(sending.invoice, showPending);
          }}
        />
      )}

      {open && (
        <InvoiceForm
          initialCustomerId={initialCustomerId}
          onClose={() => (embedded ? onClose?.() : setOpen(false))}
          onCreated={finishInvoice}
        />
      )}
    </div>
  );
}
