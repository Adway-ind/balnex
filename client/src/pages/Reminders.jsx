import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import { usePaymentRecorded } from "../lib/shop";
import { shareDues } from "../lib/shareInvoice";
import ReminderHistory from "../components/ReminderHistory";
import AutomaticReminders from "../components/AutomaticReminders";
import { LimitNotice } from "../components/PlanUsage";
import { usePlanUsage } from "../lib/usePlanUsage";
import SendOptions from "../components/SendOptions";
import {
  Search,
  MessageCircle,
  LockKeyhole,
  Mail,
  RefreshCw,
  Wallet,
  Clock3,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  X,
  LoaderCircle,
  Phone,
} from "lucide-react";

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

const dateText = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
};

function StatCard({ label, value, description, icon: Icon, accent, badge }) {
  const accentClasses =
    {
      indigo: "bg-indigo-50 text-indigo-600 border-indigo-100",
      amber: "bg-amber-50 text-amber-600 border-amber-100",
      emerald: "bg-emerald-50 text-emerald-600 border-emerald-100",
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
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </div>
  );
}

export default function Reminders() {
  const [invoices, setInvoices] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [sendingId, setSendingId] = useState(null);
  const [sendingType, setSendingType] = useState(null);
  const [notice, setNotice] = useState(null);
  // The invoice to send a reminder email for.
  const [emailInvoice, setEmailInvoice] = useState(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const navigate = useNavigate();
  const [reminderUsage, setReminderUsage] = useState(null);
  const [reminderUsageLoading, setReminderUsageLoading] = useState(true);
  const [reminderUsageError, setReminderUsageError] = useState("");
  const [platformFeatures, setPlatformFeatures] = useState(null);
  const [platformFeaturesLoading, setPlatformFeaturesLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setPageError("");

    try {
      const [invoiceResponse, customerResponse] = await Promise.all([
        api.get("/invoices"),
        api.get("/customers"),
      ]);

      setInvoices(
        invoiceResponse.data?.data || invoiceResponse.data?.invoices || [],
      );
      setCustomers(
        customerResponse.data?.data || customerResponse.data?.customers || [],
      );
    } catch (error) {
      setPageError(
        error.response?.data?.message ||
          "Unable to load reminders. Check whether the backend is running.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchReminderUsage = useCallback(async () => {
    setReminderUsageLoading(true);
    setReminderUsageError("");

    try {
      const response = await api.get("/reminders/usage");
      const usage = response.data?.data;

      if (!usage || typeof usage !== "object") {
        throw new Error("Invalid reminder usage response.");
      }

      setReminderUsage(usage);
    } catch (error) {
      console.error("Unable to load reminder usage:", error);
      setReminderUsage(null);
      setReminderUsageError(
        error.response?.data?.message ||
          "Unable to verify your reminder allowance. Refresh and try again.",
      );
    } finally {
      setReminderUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchReminderUsage();
  }, [fetchReminderUsage]);

  const fetchPlatformFeatures = useCallback(async () => {
    try {
      const response = await api.get("/platform-features/status");
      const data = response.data?.data;

      if (
        !data ||
        typeof data.EMAIL?.is_enabled !== "boolean"
      ) {
        throw new Error("Invalid platform feature status response.");
      }

      setPlatformFeatures(data);
    } catch (error) {
      console.error("Unable to load platform feature status:", error);
      // Fail closed: never enable a dispatch when platform status is unknown.
      setPlatformFeatures(null);
    } finally {
      setPlatformFeaturesLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlatformFeatures();

    const intervalId = setInterval(fetchPlatformFeatures, 15000);
    return () => clearInterval(intervalId);
  }, [fetchPlatformFeatures]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  usePaymentRecorded(fetchData);

  const customerMap = useMemo(
    () => new Map(customers.map((c) => [Number(c.id), c])),
    [customers],
  );

  const outstandingInvoices = useMemo(
    () =>
      invoices
        .map((inv) => ({
          ...inv,
          customer: customerMap.get(Number(inv.customer_id)),
          balance: Number(inv.outstanding_balance) || 0,
        }))
        .filter((inv) => inv.balance > 0 && inv.customer)
        .sort((a, b) => b.balance - a.balance),
    [invoices, customerMap],
  );

  const totalOutstanding = useMemo(
    () => outstandingInvoices.reduce((sum, inv) => sum + inv.balance, 0),
    [outstandingInvoices],
  );

  const eligibleCount = useMemo(
    () =>
      outstandingInvoices.filter(
        (inv) =>
          Number(inv.customer?.whatsapp_consent) === 1 ||
          inv.customer?.whatsapp_consent === true ||
          inv.customer?.whatsapp_consent === "1",
      ).length,
    [outstandingInvoices],
  );

  const { info: planInfo, reload: reloadPlanUsage } = usePlanUsage();
  const trialActive = reminderUsage?.trial_active === true;
  const subscriptionInactive =
    reminderUsage?.trial_active === false &&
    reminderUsage?.subscription_status !== "ACTIVE";

  // Every active plan includes email. Once the new limits are on, they replace
  // the trial's limit of two. If usage can't load, the server decides.
  const emailLimitReached =
    planInfo?.usage.limits_on === true &&
    planInfo.usage.limits.some(
      ({ key, level }) => key === "reminder_emails" && level === "FULL",
    );
  const emailUpgradeRequired =
    subscriptionInactive ||
    emailLimitReached ||
    (planInfo?.usage.limits_on === false &&
      trialActive &&
    Number(reminderUsage?.email_reminders_used ?? 0) >= 2);

  const emailPlatformEnabled = platformFeatures?.EMAIL?.is_enabled === true;

  const filteredInvoices = useMemo(() => {
    const term = search.trim().toLowerCase();

    return outstandingInvoices.filter((inv) => {
      const customerName = inv.customer_name || inv.customer?.name || "";
      const invoiceNumber = inv.invoice_number || "";
      const phone = inv.customer_phone || inv.customer?.phone || "";

      const matchesSearch =
        !term ||
        [customerName, invoiceNumber, phone]
          .join(" ")
          .toLowerCase()
          .includes(term);

      const consented =
        Number(inv.customer?.whatsapp_consent) === 1 ||
        inv.customer?.whatsapp_consent === true ||
        inv.customer?.whatsapp_consent === "1";

      const matchesFilter =
        filter === "ALL" ||
        (filter === "ELIGIBLE" && consented) ||
        (filter === "NO_CONSENT" && !consented);

      return matchesSearch && matchesFilter;
    });
  }, [outstandingInvoices, search, filter]);

  const shareReminder = async (invoice) => {
    const consented =
      Number(invoice.customer?.whatsapp_consent) === 1 ||
      invoice.customer?.whatsapp_consent === true ||
      invoice.customer?.whatsapp_consent === "1";

    if (!consented) {
      setNotice({
        type: "error",
        text: "This customer does not have recorded WhatsApp consent.",
      });
      return;
    }

    const customerName =
      invoice.customer_name || invoice.customer?.name || "Customer";
    const phone = invoice.customer_phone || invoice.customer?.phone || "";

    setSendingId(invoice.id);
    setSendingType("whatsapp");
    setNotice(null);

    try {
      const message = await shareDues({
        customerName,
        phone,
        bills: [invoice],
      });
      if (message) setNotice({ type: "success", text: message });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error.message || "Unable to open WhatsApp sharing.",
      });
    } finally {
      setSendingId(null);
      setSendingType(null);
    }
  };

  // Check that the email can be sent, then show the pending balance.
  const startEmailReminder = (invoice) => {
    if (!emailPlatformEnabled) {
      setNotice({
        type: "error",
        text:
          platformFeatures?.EMAIL?.reason ||
          "Email reminders are currently unavailable.",
      });
      return;
    }

    const email = invoice.customer?.email;

    if (!email) {
      setNotice({
        type: "error",
        text: "Please add an email address to this customer profile first.",
      });
      return;
    }

    setEmailInvoice(invoice);
  };

  const sendEmailReminder = async (invoice, showPending) => {
    setSendingId(invoice.id);
    setSendingType("email");
    setNotice(null);

    try {
      const response = await api.post(`/email/remind/${invoice.id}`, {
        show_pending: showPending,
      });
      setNotice({
        type: "success",
        text: response.data?.message || "Email reminder sent successfully.",
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error.response?.data?.message || "Unable to dispatch email reminder.",
      });
    } finally {
      setHistoryRefreshKey((value) => value + 1);
      fetchReminderUsage();
      reloadPlanUsage();
      setSendingId(null);
      setSendingType(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Payment Reminders
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Share a reminder through WhatsApp or send it by email.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={fetchData}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between rounded-xl border p-4 text-sm shadow-sm backdrop-blur ${
            notice.type === "success"
              ? "border-emerald-200/80 bg-emerald-50/70 text-emerald-800"
              : "border-rose-200/80 bg-rose-50/70 text-rose-800"
          }`}
        >
          <div className="flex items-center gap-3">
            {notice.type === "success" ? (
              <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle size={18} className="shrink-0 text-rose-600" />
            )}
            <p className="font-medium text-xs sm:text-sm">{notice.text}</p>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-lg p-1 transition hover:bg-black/5"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {reminderUsageError && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <AlertCircle size={15} className="shrink-0" />
          <span>{reminderUsageError}</span>
          <button
            type="button"
            onClick={fetchReminderUsage}
            disabled={reminderUsageLoading}
            className="ml-auto inline-flex shrink-0 items-center gap-1 font-semibold underline disabled:opacity-50"
          >
            <RefreshCw
              size={12}
              className={reminderUsageLoading ? "animate-spin" : ""}
            />
            Retry
          </button>
        </div>
      )}

      <LimitNotice info={planInfo} limit="reminder_emails" />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <StatCard
          icon={Wallet}
          label="Total Receivables"
          value={loading ? "—" : money(totalOutstanding)}
          description="Total unpaid balance"
          accent="indigo"
        />
        <StatCard
          icon={Clock3}
          label="Unpaid Invoices"
          value={loading ? "—" : outstandingInvoices.length}
          description="Accounts with pending collections"
          accent="amber"
          badge={outstandingInvoices.length > 0 ? "Requires Followup" : null}
        />
        <StatCard
          icon={ShieldCheck}
          label="WhatsApp Opt-in"
          value={loading ? "—" : eligibleCount}
          description="Clients with confirmed channel consent"
          accent="emerald"
        />
      </div>

      <AutomaticReminders customers={customers} />

      {/* Main Outstanding Invoices Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        {/* Toolbar */}
        <div className="flex flex-col gap-4 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "ALL", label: `All (${outstandingInvoices.length})` },
              {
                id: "ELIGIBLE",
                label: `WhatsApp Consented (${eligibleCount})`,
              },
              {
                id: "NO_CONSENT",
                label: `No Consent (${outstandingInvoices.length - eligibleCount})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  filter === tab.id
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
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search client, invoice #, phone..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-4 text-xs font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-50"
            />
          </div>
        </div>

        {pageError && (
          <div className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle size={15} /> Error Loading Outstandings
            </div>
            <p className="mt-1 opacity-90">{pageError}</p>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400">
            <LoaderCircle size={32} className="animate-spin text-indigo-600" />
            <p className="mt-3 text-xs font-medium tracking-wide">
              Loading receivable invoices...
            </p>
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 size={24} />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-800">
              {outstandingInvoices.length === 0
                ? "No outstanding invoices"
                : "No matching invoices found"}
            </p>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              {outstandingInvoices.length === 0
                ? "All invoices have been settled. Outstanding bills will automatically surface here."
                : "Adjust search terms or reset the consent filter."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-3.5 pl-6 pr-4">Customer</th>
                  <th className="px-4 py-3.5">Invoice & Total</th>
                  <th className="px-4 py-3.5">Due Date</th>
                  <th className="px-4 py-3.5">Balance</th>
                  <th className="px-4 py-3.5">Opt-In Status</th>
                  <th className="py-3.5 pl-4 pr-6 text-right">Reminders</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv) => {
                  const name =
                    inv.customer_name ||
                    inv.customer?.name ||
                    "Unknown customer";
                  const phone = inv.customer_phone || inv.customer?.phone || "";
                  const consented =
                    Number(inv.customer?.whatsapp_consent) === 1 ||
                    inv.customer?.whatsapp_consent === true ||
                    inv.customer?.whatsapp_consent === "1";
                  const isBusy = sendingId === inv.id;

                  return (
                    <tr
                      key={inv.id}
                      className="group transition hover:bg-slate-50/70"
                    >
                      <td className="py-4 pl-6 pr-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-slate-100 to-indigo-50 font-bold text-indigo-700 ring-1 ring-inset ring-slate-200/50">
                            {String(name || "?")
                              .trim()
                              .charAt(0)
                              .toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900 group-hover:text-indigo-600 transition">
                              {name}
                            </p>
                            <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
                              <Phone size={11} /> {phone || "No phone"}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4 text-xs">
                        <p className="font-bold text-indigo-700">
                          {inv.invoice_number || `INV-${inv.id}`}
                        </p>
                        <p className="text-slate-400 mt-0.5">
                          Billed: {money(inv.total_amount)}
                        </p>
                      </td>

                      <td className="px-4 py-4 text-xs font-medium text-slate-600">
                        {dateText(inv.due_date)}
                      </td>

                      <td className="px-4 py-4">
                        <span className="text-sm font-extrabold text-amber-600">
                          {money(inv.balance)}
                        </span>
                      </td>

                      <td className="px-4 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${
                            consented
                              ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20"
                              : "bg-slate-100 text-slate-600 ring-slate-500/20"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              consented ? "bg-emerald-600" : "bg-slate-400"
                            }`}
                          />
                          {consented ? "Consented" : "No Consent"}
                        </span>
                      </td>

                      <td className="py-4 pl-4 pr-6 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* WhatsApp */}
                          <button
                            type="button"
                            onClick={() => shareReminder(inv)}
                            disabled={!consented || !phone || isBusy}
                            title={
                              !consented
                                ? "Requires WhatsApp consent"
                                : !phone
                                  ? "No customer phone number set"
                                  : "Review the prepared message in WhatsApp before sending"
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 shadow-2xs transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {isBusy && sendingType === "whatsapp" ? (
                              <LoaderCircle
                                size={13}
                                className="animate-spin"
                              />
                            ) : (
                              <MessageCircle size={13} />
                            )}
                            <span>WhatsApp</span>
                          </button>

                          {/* Email */}
                          <button
                            type="button"
                            onClick={() => {
                              if (emailUpgradeRequired) {
                                navigate("/subscription");
                                return;
                              }

                              startEmailReminder(inv);
                            }}
                            disabled={
                              platformFeaturesLoading ||
                              !emailPlatformEnabled ||
                              !inv.customer?.email ||
                              isBusy
                            }
                            title={
                              !emailPlatformEnabled
                                ? platformFeaturesLoading
                                  ? "Checking platform availability..."
                                  : platformFeatures?.EMAIL?.reason ||
                                    "Email reminders are disabled by the platform administrator"
                                : !inv.customer?.email
                                  ? "No customer email set"
                                  : emailUpgradeRequired
                                    ? emailLimitReached
                                      ? "You've reached your reminder email limit. See your plan."
                                      : "Upgrade your plan to send more email reminders"
                                    : `Send reminder to ${inv.customer.email}`
                            }
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold shadow-2xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
                              !emailPlatformEnabled
                                ? "border-slate-200 bg-slate-100 text-slate-400"
                                : emailUpgradeRequired
                                  ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                                  : "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
                            }`}
                          >
                            {isBusy && sendingType === "email" ? (
                              <LoaderCircle
                                size={13}
                                className="animate-spin"
                              />
                            ) : emailUpgradeRequired ? (
                              <LockKeyhole size={13} />
                            ) : (
                              <Mail size={13} />
                            )}

                            <span>
                              {emailLimitReached && !subscriptionInactive
                                ? "Limit reached"
                                : emailUpgradeRequired
                                  ? "Upgrade"
                                  : "Email"}
                            </span>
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

        {!loading && !pageError && filteredInvoices.length > 0 && (
          <div className="border-t border-slate-100 px-6 py-3.5 text-xs text-slate-500">
            Showing {filteredInvoices.length} of {outstandingInvoices.length}{" "}
            outstanding accounts.
          </div>
        )}
      </section>

      {emailInvoice && (
        <SendOptions
          invoice={emailInvoice}
          action="email"
          recipient={emailInvoice.customer?.email}
          onClose={() => setEmailInvoice(null)}
          onConfirm={(showPending) => {
            setEmailInvoice(null);
            sendEmailReminder(emailInvoice, showPending);
          }}
        />
      )}

      <ReminderHistory refreshKey={historyRefreshKey} />
    </div>
  );
}
