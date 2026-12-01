import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import { usePaymentRecorded } from "../lib/shop";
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
  PhoneCall,
  X,
  Send,
  LoaderCircle,
  Sparkles,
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
  const [selectedReminder, setSelectedReminder] = useState(null);
  // The invoice to send a reminder email for.
  const [emailInvoice, setEmailInvoice] = useState(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [showTemplatePreview, setShowTemplatePreview] = useState(false);
  const navigate = useNavigate();
  const [aiTrialUsage, setAiTrialUsage] = useState(null);
  const [aiUsageLoading, setAiUsageLoading] = useState(true);
  const [aiUsageError, setAiUsageError] = useState("");
  const [platformFeatures, setPlatformFeatures] = useState(null);
  const [platformFeaturesLoading, setPlatformFeaturesLoading] = useState(true);

  const [aiCallBlockedIds, setAiCallBlockedIds] = useState(() => new Set());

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

  const fetchAiTrialUsage = useCallback(async () => {
    setAiUsageLoading(true);
    setAiUsageError("");

    try {
      const response = await api.get("/ai-calls/trial-usage");
      const usage = response.data?.data;

      if (!usage || typeof usage !== "object") {
        throw new Error("Invalid AI usage response.");
      }

      setAiTrialUsage(usage);
    } catch (error) {
      console.error("Unable to load AI usage:", error);
      setAiTrialUsage(null);
      setAiUsageError(
        error.response?.data?.message ||
          "Unable to verify your reminder allowance. Refresh and try again.",
      );
    } finally {
      setAiUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAiTrialUsage();
  }, [fetchAiTrialUsage]);

  const fetchPlatformFeatures = useCallback(async () => {
    try {
      const response = await api.get("/platform-features/status");
      const data = response.data?.data;

      if (
        !data ||
        typeof data.AI_CALLS?.is_enabled !== "boolean" ||
        typeof data.WHATSAPP?.is_enabled !== "boolean" ||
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
  const trialActive = aiTrialUsage?.trial_active === true;
  const subscriptionInactive =
    aiTrialUsage?.trial_active === false &&
    aiTrialUsage?.subscription_status !== "ACTIVE";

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
      Number(aiTrialUsage?.email_reminders_used ?? 0) >= 2);

  const whatsappPlatformEnabled =
    platformFeatures?.WHATSAPP?.is_enabled === true;
  const emailPlatformEnabled = platformFeatures?.EMAIL?.is_enabled === true;
  const aiPlatformEnabled = platformFeatures?.AI_CALLS?.is_enabled === true;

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

  const sendReminder = async (invoice) => {
    if (!whatsappPlatformEnabled) {
      setNotice({
        type: "error",
        text:
          platformFeatures?.WHATSAPP?.reason ||
          "WhatsApp reminders are currently unavailable.",
      });
      return;
    }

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
    const confirmed = window.confirm(
      `Send WhatsApp payment reminder to ${customerName}?\n\nInvoice: ${invoice.invoice_number}\nBalance: ${money(invoice.balance)}`,
    );

    if (!confirmed) return;

    setSendingId(invoice.id);
    setSendingType("whatsapp");
    setNotice(null);
    setSelectedReminder(null);

    try {
      const response = await api.post(`/whatsapp/remind/${invoice.id}`);
      const result = response.data?.data || {};

      setSelectedReminder(result);
      setNotice({
        type: "success",
        text:
          response.data?.message ||
          "WhatsApp accepted the message dispatch request.",
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error.response?.data?.message ||
          "Unable to send WhatsApp reminder. Verify WhatsApp Business configuration.",
      });
    } finally {
      setHistoryRefreshKey((value) => value + 1);
      fetchAiTrialUsage();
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
        text: response.data?.message || "Email reminder queued successfully.",
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error.response?.data?.message || "Unable to dispatch email reminder.",
      });
    } finally {
      setHistoryRefreshKey((value) => value + 1);
      fetchAiTrialUsage();
      reloadPlanUsage();
      setSendingId(null);
      setSendingType(null);
    }
  };

  // The server says whether the plan includes WhatsApp.
  const whatsappUpgradeRequired =
    subscriptionInactive ||
    (aiTrialUsage?.trial_active === false &&
      aiTrialUsage?.whatsapp_included !== true) ||
    (trialActive && Number(aiTrialUsage?.whatsapp_reminders_used ?? 0) >= 2);

  const aiCallsUsed = Number(aiTrialUsage?.ai_calls_used ?? 0);
  const aiCallsLimit = Number(aiTrialUsage?.ai_calls_limit ?? 0);
  const aiCallsRemaining = Number(aiTrialUsage?.ai_calls_remaining ?? 0);
  const aiCallsPaygUsed = Number(aiTrialUsage?.ai_calls_payg_used ?? 0);

  const aiCallsAvailable = aiTrialUsage?.ai_calls_available === true;

  const callWithAI = async (invoice) => {
    if (!aiPlatformEnabled) {
      setNotice({
        type: "error",
        text:
          platformFeatures?.AI_CALLS?.reason ||
          "AI voice calls are currently unavailable.",
      });
      return;
    }

    const invoiceId = Number(invoice.id);
    const customerName =
      invoice.customer_name || invoice.customer?.name || "Customer";
    const phone = invoice.customer_phone || invoice.customer?.phone || "";

    if (aiUsageLoading || !aiTrialUsage) {
      setNotice({
        type: "error",
        text:
          aiUsageError ||
          "AI call allowance could not be verified. Refresh and try again.",
      });
      return;
    }

    if (!aiCallsAvailable) {
      if (aiTrialUsage.upgrade_required) {
        navigate("/subscription");
      } else {
        setNotice({
          type: "error",
          text: "AI calls are currently unavailable on your plan.",
        });
      }
      return;
    }

    if (aiCallBlockedIds.has(invoiceId)) {
      setNotice({
        type: "error",
        text: "This call request has an unresolved outcome. Check the call log before trying again.",
      });
      return;
    }

    if (!phone) {
      setNotice({
        type: "error",
        text: "Customer phone number is missing.",
      });
      return;
    }

    const confirmed = window.confirm(
      `Initiate Malayalam AI voice collection call?\n\nCustomer: ${customerName}\nInvoice: ${invoice.invoice_number}\nBalance: ${money(invoice.balance)}`,
    );

    if (!confirmed) return;

    setSendingId(invoice.id);
    setSendingType("call");
    setNotice(null);

    try {
      const response = await api.post(`/ai-calls/invoice/${invoiceId}`);
      const attemptId = response.data?.attempt_id;

      if (!response.data?.success || !attemptId) {
        setAiCallBlockedIds((previous) => {
          const next = new Set(previous);
          next.add(invoiceId);
          return next;
        });

        setNotice({
          type: "error",
          text: "The server response did not confirm the call attempt. Check the call log before retrying.",
        });
        await fetchAiTrialUsage();
        return;
      }

      setNotice({
        type: "success",
        text: `Sarvam accepted the call request. Attempt ID: ${attemptId}`,
      });

      await fetchAiTrialUsage();
    } catch (error) {
      const responseData = error.response?.data;
      const errorMessage = String(responseData?.message || "");
      const definiteRejection =
        responseData?.code === "SARVAM_REQUEST_REJECTED";

      const explicitlyUncertain =
        /do not retry until the call log has been reconciled|check the call log before retrying|outcome is uncertain/i.test(
          errorMessage,
        );

      // A lost browser response may mean the provider accepted the call.
      // Do not block on every HTTP 500: some backend errors happen before dispatch.
      const uncertain =
        !definiteRejection &&
        (Boolean(responseData?.call_log_id) ||
          explicitlyUncertain ||
          !error.response);

      if (uncertain) {
        setAiCallBlockedIds((previous) => {
          const next = new Set(previous);
          next.add(invoiceId);
          return next;
        });
      }

      setNotice({
        type: "error",
        text:
          errorMessage ||
          (uncertain
            ? "The call outcome is uncertain. Check the call log before retrying."
            : "Unable to trigger the AI voice reminder."),
      });

      await fetchAiTrialUsage();
    } finally {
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
            Send payment reminders to your customers by WhatsApp and email.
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

      {aiUsageError && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <AlertCircle size={15} className="shrink-0" />
          <span>{aiUsageError}</span>
          <button
            type="button"
            onClick={fetchAiTrialUsage}
            disabled={aiUsageLoading}
            className="ml-auto inline-flex shrink-0 items-center gap-1 font-semibold underline disabled:opacity-50"
          >
            <RefreshCw
              size={12}
              className={aiUsageLoading ? "animate-spin" : ""}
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

      {/* AI Call Usage Card: shown only when AI calls are released */}
      {aiPlatformEnabled && (
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {/* Header */}
        <div className="flex flex-col gap-4 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <PhoneCall size={22} />
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Malayalam AI Voice Calls
                </h2>

                <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-indigo-700">
                  {aiTrialUsage?.plan_key || "Plan"}
                </span>
              </div>

              <p className="mt-1 text-xs text-slate-500">
                Automated voice reminders for outstanding invoices
              </p>
            </div>
          </div>

          {!aiUsageLoading && aiTrialUsage && (
            <span
              className={`w-fit rounded-full px-3 py-1.5 text-xs font-semibold ${
                aiCallsAvailable
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              {aiCallsAvailable ? "Calls Available" : "Limit Reached"}
            </span>
          )}
        </div>

        {/* Usage Content */}
        <div className="p-5">
          {aiUsageLoading ? (
            <div className="flex items-center gap-2 py-5 text-sm text-slate-500">
              <LoaderCircle size={17} className="animate-spin" />
              Loading AI usage...
            </div>
          ) : !aiTrialUsage ? (
            <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-700">
              {aiUsageError || "Unable to load AI usage information."}
            </div>
          ) : (
            <>
              {/* Main Usage */}
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div>
                  <div className="flex items-end justify-between">
                    <div>
                      <p className="text-xs font-medium text-slate-500">
                        {aiTrialUsage.trial_active
                          ? "Trial calls used"
                          : "Included calls used"}
                      </p>

                      <p className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
                        {aiCallsUsed}
                        <span className="ml-1 text-base font-medium text-slate-400">
                          / {aiCallsLimit}
                        </span>
                      </p>
                    </div>

                    <p className="text-xs font-semibold text-slate-500">
                      {aiCallsLimit > 0
                        ? `${Math.min(
                            100,
                            Math.round((aiCallsUsed / aiCallsLimit) * 100),
                          )}% used`
                        : "No allowance"}
                    </p>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        aiCallsAvailable ? "bg-indigo-600" : "bg-amber-500"
                      }`}
                      style={{
                        width: `${
                          aiCallsLimit > 0
                            ? Math.min(100, (aiCallsUsed / aiCallsLimit) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>

                  <p className="mt-2 text-xs text-slate-400">
                    {aiCallsRemaining} calls remaining in this usage period
                  </p>
                </div>

                {/* Remaining Calls */}
                <div className="flex items-center justify-between rounded-xl bg-indigo-50/70 p-4">
                  <div>
                    <p className="text-xs font-medium text-indigo-700">
                      Available Calls
                    </p>
                    <p className="mt-1 text-3xl font-bold text-indigo-700">
                      {aiCallsRemaining}
                    </p>
                    <p className="mt-1 text-xs text-indigo-600">Ready to use</p>
                  </div>

                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-indigo-600">
                    <PhoneCall size={21} />
                  </div>
                </div>
              </div>

              {/* Additional Usage Stats */}
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-100 p-3">
                  <p className="text-xs text-slate-500">PAYG Calls</p>
                  <p className="mt-1 text-xl font-bold text-slate-900">
                    {aiCallsPaygUsed}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Additional calls
                  </p>
                </div>

                <div className="rounded-xl border border-slate-100 p-3">
                  <p className="text-xs text-slate-500">Total Calls</p>
                  <p className="mt-1 text-xl font-bold text-slate-900">
                    {Number(aiTrialUsage.ai_calls_total_used ?? 0)}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">All usage</p>
                </div>

                <div className="col-span-2 rounded-xl border border-slate-100 p-3 sm:col-span-1">
                  <p className="text-xs text-slate-500">PAYG Price</p>
                  <p className="mt-1 text-xl font-bold text-slate-900">
                    {aiTrialUsage.ai_calls_payg_price != null
                      ? `₹${Number(aiTrialUsage.ai_calls_payg_price).toFixed(2)}`
                      : "—"}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Per additional call
                  </p>
                </div>
              </div>

              {/* Limit Reached / Upgrade */}
              {!aiCallsAvailable && (
                <div className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <AlertCircle
                      size={19}
                      className="mt-0.5 shrink-0 text-amber-600"
                    />

                    <div>
                      <p className="text-sm font-semibold text-amber-900">
                        AI call allowance exhausted
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-amber-700">
                        {aiTrialUsage.upgrade_required
                          ? "Upgrade your subscription to continue using AI voice reminders."
                          : "AI calls are currently unavailable on your plan."}
                      </p>
                    </div>
                  </div>

                  {aiTrialUsage.upgrade_required && (
                    <button
                      type="button"
                      onClick={() => navigate("/subscription")}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                    >
                      <Sparkles size={14} />
                      Upgrade Plan
                    </button>
                  )}
                </div>
              )}

              {aiUsageError && (
                <p className="mt-3 text-xs text-amber-700">{aiUsageError}</p>
              )}
            </>
          )}
        </div>
      </div>
      )}

      <AutomaticReminders customers={customers} />

      {/* WhatsApp Template Informational Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-600/20">
              <MessageCircle size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Approved WhatsApp Payment Reminder Template
                </h2>
                <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                  Meta Approved
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Dispatches your certified template using dynamic placeholders.
                Reminders require explicit opt-in consent.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowTemplatePreview((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            {showTemplatePreview ? "Hide Preview" : "View Template"}
          </button>
        </div>

        {showTemplatePreview && (
          <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/70 p-4 text-xs leading-6 text-slate-700">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
              Sample Output
            </p>
            <p>
              Hello{" "}
              <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-bold text-indigo-700">
                {"{{1}}"} Customer Name
              </span>
              , This is a friendly reminder that invoice{" "}
              <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-bold text-indigo-700">
                {"{{2}}"} INV-XXXX
              </span>{" "}
              has an outstanding balance of{" "}
              <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-bold text-indigo-700">
                {"{{3}}"} ₹XX,XXX
              </span>
              . Kindly clear the pending amount at your earliest convenience.
              Thank you, Balnex.
            </p>
          </div>
        )}
      </div>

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
                            onClick={() => {
                              if (whatsappUpgradeRequired) {
                                navigate("/subscription");
                                return;
                              }

                              sendReminder(inv);
                            }}
                            disabled={
                              platformFeaturesLoading ||
                              !whatsappPlatformEnabled ||
                              !consented ||
                              isBusy
                            }
                            title={
                              !whatsappPlatformEnabled
                                ? platformFeaturesLoading
                                  ? "Checking platform availability..."
                                  : platformFeatures?.WHATSAPP?.reason ||
                                    "WhatsApp reminders are disabled by the platform administrator"
                                : !consented
                                  ? "Requires WhatsApp consent"
                                  : whatsappUpgradeRequired
                                    ? "Upgrade your plan to send more WhatsApp reminders"
                                    : "Send Meta approved WhatsApp template"
                            }
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold shadow-2xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
                              !whatsappPlatformEnabled
                                ? "border-slate-200 bg-slate-100 text-slate-400"
                                : whatsappUpgradeRequired
                                  ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                                  : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            }`}
                          >
                            {isBusy && sendingType === "whatsapp" ? (
                              <LoaderCircle
                                size={13}
                                className="animate-spin"
                              />
                            ) : whatsappUpgradeRequired ? (
                              <LockKeyhole size={13} />
                            ) : (
                              <MessageCircle size={13} />
                            )}

                            <span>
                              {whatsappUpgradeRequired ? "Upgrade" : "WhatsApp"}
                            </span>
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

                          {/* AI Voice Call: shown only when released */}
                          {aiPlatformEnabled && (
                          <button
                            type="button"
                            onClick={() => {
                              if (aiTrialUsage?.upgrade_required) {
                                navigate("/subscription");
                                return;
                              }

                              callWithAI(inv);
                            }}
                            disabled={
                              platformFeaturesLoading ||
                              !aiPlatformEnabled ||
                              isBusy ||
                              aiUsageLoading ||
                              !aiTrialUsage ||
                              !aiCallsAvailable ||
                              aiCallBlockedIds.has(Number(inv.id))
                            }
                            title={
                              !aiPlatformEnabled
                                ? platformFeaturesLoading
                                  ? "Checking platform availability..."
                                  : platformFeatures?.AI_CALLS?.reason ||
                                    "AI voice calls are disabled by the platform administrator"
                                : aiUsageLoading
                                  ? "Checking AI call allowance..."
                                  : !aiTrialUsage
                                    ? aiUsageError ||
                                      "AI usage could not be verified"
                                    : aiTrialUsage.upgrade_required
                                      ? "AI call allowance exhausted. Upgrade your plan."
                                      : !aiCallsAvailable
                                        ? "AI calls are unavailable on your current plan."
                                        : aiCallBlockedIds.has(Number(inv.id))
                                          ? "Call outcome unresolved. Check the call log before retrying."
                                          : "Start automated Malayalam voice reminder"
                            }
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                              !aiPlatformEnabled
                                ? "border-slate-200 bg-slate-100 text-slate-400"
                                : aiTrialUsage?.upgrade_required
                                  ? "border-amber-200 bg-amber-50 text-amber-800"
                                  : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                            }`}
                          >
                            {!aiPlatformEnabled ? (
                              <>
                                <LockKeyhole size={13} />
                                <span>
                                  {platformFeaturesLoading
                                    ? "Checking..."
                                    : "Disabled"}
                                </span>
                              </>
                            ) : aiUsageLoading ? (
                              <>
                                <LoaderCircle
                                  size={13}
                                  className="animate-spin"
                                />
                                <span>Checking...</span>
                              </>
                            ) : aiCallBlockedIds.has(Number(inv.id)) ? (
                              <>
                                <AlertCircle size={13} />
                                <span>Check Log</span>
                              </>
                            ) : !aiTrialUsage ? (
                              <>
                                <AlertCircle size={13} />
                                <span>Unavailable</span>
                              </>
                            ) : aiTrialUsage.upgrade_required ? (
                              <>
                                <Sparkles size={13} />
                                <span>Upgrade</span>
                              </>
                            ) : !aiCallsAvailable ? (
                              <>
                                <AlertCircle size={13} />
                                <span>Unavailable</span>
                              </>
                            ) : isBusy && sendingType === "call" ? (
                              <>
                                <LoaderCircle
                                  size={13}
                                  className="animate-spin"
                                />
                                <span>Calling...</span>
                              </>
                            ) : (
                              <>
                                <PhoneCall size={13} />
                                <span>AI Call</span>
                              </>
                            )}
                          </button>
                          )}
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

      {/* Dispatch Response Details */}
      {selectedReminder && (
        <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-indigo-600 p-2 text-white">
                <Send size={15} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Last WhatsApp Dispatch Details
                </h3>
                <p className="text-xs text-slate-500">
                  Transaction ID: {selectedReminder.log_id || "Acknowledged"}
                </p>
              </div>
            </div>
            <button
              onClick={() => setSelectedReminder(null)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/50"
            >
              <X size={16} />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-slate-200/80 bg-white p-3">
              <span className="text-slate-400">Recipient</span>
              <p className="font-semibold text-slate-800 mt-0.5">
                {selectedReminder.customer_name}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-3">
              <span className="text-slate-400">Invoice</span>
              <p className="font-semibold text-slate-800 mt-0.5">
                {selectedReminder.invoice_number}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-3">
              <span className="text-slate-400">Reported Balance</span>
              <p className="font-bold text-amber-600 mt-0.5">
                {money(selectedReminder.outstanding_balance)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-3">
              <span className="text-slate-400">Network State</span>
              <p className="font-semibold text-emerald-700 mt-0.5">
                {selectedReminder.status || "SENT"}
              </p>
            </div>
          </div>
        </div>
      )}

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
