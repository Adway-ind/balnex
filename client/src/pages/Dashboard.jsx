
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  FilePlus2,
  FileText,
  HandCoins,
  Plus,
  Receipt,
  TrendingUp,
  Users,
  Wallet,
  WalletCards,
} from "lucide-react";

import api from "../services/api";
import { UsageWarning } from "../components/PlanUsage";
import MonthlyChart from "../components/MonthlyChart";

import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  StatusBadge,
  buttonClass,
} from "../components/ui";

import {
  apiError,
  balanceOf,
  daysBetween,
  formatDay,
  formatMoney,
  indiaToday,
  invoiceStatus,
  isCancelled,
  methodLabel,
  openCollect,
  toDay,
  usePaymentRecorded,
} from "../lib/shop";

// --------------------------------------------------
// DATE HELPERS
// --------------------------------------------------

function getMonths(today) {
  const [year, month] = today.split("-").map(Number);

  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 6 + index, 1));

    const text = (options) =>
      date.toLocaleDateString("en-IN", {
        timeZone: "UTC",
        ...options,
      });

    return {
      key: date.toISOString().slice(0, 7),
      label: text({ month: "short" }),
      name: text({ month: "long", year: "numeric" }),
      billed: 0,
      received: 0,
    };
  });
}

// --------------------------------------------------
// SUBSCRIPTION
// --------------------------------------------------

function hasEnded(subscription) {
  const status = String(subscription?.status || "").toUpperCase();

  const end =
    status === "TRIALING"
      ? subscription.trial_ends_at
      : status === "ACTIVE"
        ? subscription.current_period_ends_at
        : null;

  if (!end) return true;

  return (
    new Date(
      typeof end === "string" ? end.trim().replace(" ", "T") : end
    ).getTime() <= Date.now()
  );
}

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const countText = (count, word) =>
  `${count} ${count === 1 ? word : `${word}s`}`;

function SeeAll({ to, children }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-brand-700 transition hover:text-brand-900"
    >
      {children}
      <ArrowRight size={16} />
    </Link>
  );
}

// --------------------------------------------------
// FINANCIAL METRIC CARD
// --------------------------------------------------

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
  color = "emerald",
  to,
}) {
  const colors = {
    emerald: {
      icon: "bg-emerald-50 text-emerald-700",
      indicator: "bg-emerald-500",
    },
    blue: {
      icon: "bg-blue-50 text-blue-700",
      indicator: "bg-blue-500",
    },
    amber: {
      icon: "bg-amber-50 text-amber-700",
      indicator: "bg-amber-500",
    },
    rose: {
      icon: "bg-rose-50 text-rose-700",
      indicator: "bg-rose-500",
    },
  };

  const theme = colors[color];

  const content = (
    <div className="relative h-full overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 transition-all duration-200 hover:-translate-y-1 hover:border-slate-300 hover:shadow-lg sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-500">
            {label}
          </p>

          <p className="mt-3 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            {value}
          </p>
        </div>

        <div className={`rounded-xl p-3 ${theme.icon}`}>
          <Icon size={21} strokeWidth={1.9} />
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">
          {detail}
        </p>

        <ArrowUpRight
          size={17}
          className="text-slate-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
        />
      </div>

      <div
        className={`absolute bottom-0 left-0 h-1 w-full ${theme.indicator} opacity-0 transition-opacity group-hover:opacity-100`}
      />
    </div>
  );

  if (!to) return content;

  return (
    <Link to={to} className="group block h-full">
      {content}
    </Link>
  );
}

// --------------------------------------------------
// QUICK ACTION
// --------------------------------------------------

function QuickAction({ to, icon: Icon, title, description }) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-300 hover:bg-emerald-50/40 hover:shadow-md"
    >
      <div className="rounded-xl bg-slate-100 p-3 text-slate-700 transition-colors group-hover:bg-emerald-100 group-hover:text-emerald-700">
        <Icon size={21} />
      </div>

      <div className="min-w-0 flex-1">
        <p className="font-semibold text-slate-900">
          {title}
        </p>

        <p className="mt-0.5 text-xs text-slate-500">
          {description}
        </p>
      </div>

      <ArrowUpRight
        size={17}
        className="shrink-0 text-slate-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
      />
    </Link>
  );
}

// --------------------------------------------------
// SECTION HEADER
// --------------------------------------------------

function SectionHeading({ title, description, action }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
      <div>
        <h2 className="text-base font-bold tracking-tight text-slate-900">
          {title}
        </h2>

        {description && (
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            {description}
          </p>
        )}
      </div>

      {action}
    </div>
  );
}

// --------------------------------------------------
// MAIN DASHBOARD
// --------------------------------------------------

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [subscription, setSubscription] = useState(undefined);
  const [error, setError] = useState("");
  const [chartRange, setChartRange] = useState("6m");

  // ----------------------------------------------
  // LOAD DASHBOARD DATA
  // ----------------------------------------------

  const load = useCallback(async () => {
    const today = indiaToday();
    const months = getMonths(today);

    try {
      const [invoices, todaySummary, periodSummary, recent] =
        await Promise.all([
          api.get("/invoices"),

          api.get("/payments/summary", {
            params: {
              from: today,
              to: today,
            },
          }),

          api.get("/payments/summary", {
            params: {
              from: `${months[0].key}-01`,
              to: today,
            },
          }),

          api.get("/payments", {
            params: {
              limit: 5,
            },
          }),
        ]);

      setData({
        invoices: invoices.data.data,
        today: todaySummary.data.data,
        period: periodSummary.data.data,
        recent: recent.data.data,
      });

      setError("");
    } catch (err) {
      setError(
        apiError(err, "Unable to load your dashboard.")
      );
    }
  }, []);

  // ----------------------------------------------
  // INITIAL LOAD
  // ----------------------------------------------

  useEffect(() => {
    load();

    api
      .get("/subscriptions/current")
      .then((response) =>
        setSubscription(response.data?.subscription || null)
      )
      .catch((err) =>
        console.error("Subscription load error:", err)
      );
  }, [load]);

  // Refresh when payment is recorded.
  usePaymentRecorded(load);

  const today = indiaToday();

  // ----------------------------------------------
  // FINANCIAL CALCULATIONS
  // ----------------------------------------------

  const view = useMemo(() => {
    if (!data) return null;

    const months = getMonths(today);

    const byMonth = new Map(
      months.map((month) => [month.key, month])
    );

    const totals = {
      owed: 0,
      overdue: 0,
      dueToday: 0,
      unpaidCount: 0,
      overdueCount: 0,
      dueTodayCount: 0,
    };

    const overdueInvoices = [];

    for (const invoice of data.invoices) {
      if (isCancelled(invoice)) continue;

      const month = byMonth.get(
        toDay(invoice.invoice_date).slice(0, 7)
      );

      if (month) {
        month.billed += Number(invoice.total_amount) || 0;
      }

      const balance = balanceOf(invoice);

      if (balance <= 0) continue;

      const due = toDay(invoice.due_date);

      totals.owed += balance;
      totals.unpaidCount += 1;

      if (due === today) {
        totals.dueToday += balance;
        totals.dueTodayCount += 1;
      } else if (due && due < today) {
        totals.overdue += balance;
        totals.overdueCount += 1;

        overdueInvoices.push({
          ...invoice,
          balance,
          daysLate: daysBetween(due, today),
        });
      }
    }

    for (const { day, amount } of data.period.days) {
      const month = byMonth.get(day.slice(0, 7));

      if (month) {
        month.received += amount;
      }
    }

    return {
      months,
      totals,

      followUp: overdueInvoices
        .sort((a, b) => b.balance - a.balance)
        .slice(0, 5),

      recentInvoices: [...data.invoices]
        .sort(
          (a, b) =>
            new Date(b.created_at) - new Date(a.created_at)
        )
        .slice(0, 5),
    };
  }, [data, today]);

  // ----------------------------------------------
  // DISPLAY HELPERS
  // ----------------------------------------------

  const money = (value) =>
    view ? formatMoney(value) : "—";

  const waiting = error ? "Not available" : "Loading...";

  const chartMonths =
    chartRange === "1m"
      ? view?.months.slice(-1)
      : view?.months;

  // ----------------------------------------------
  // RENDER
  // ----------------------------------------------

  return (
    <div className="min-h-full space-y-7 pb-8">

      {/* ---------------------------------------- */}
      {/* HEADER */}
      {/* ---------------------------------------- */}

      <PageHeader
        title="Dashboard"
        description={formatDay(today)}
      >
        <Link
          to="/invoices"
          className={`${buttonClass("primary")} shadow-sm`}
        >
          <Plus size={17} />
          Create invoice
        </Link>
      </PageHeader>

      {/* ---------------------------------------- */}
      {/* ERROR */}
      {/* ---------------------------------------- */}

      {error && (
        <ErrorMessage onRetry={load}>
          {error}
        </ErrorMessage>
      )}

      {/* ---------------------------------------- */}
      {/* SUBSCRIPTION WARNING */}
      {/* ---------------------------------------- */}

      {subscription !== undefined && hasEnded(subscription) && (
        <section className="flex flex-col gap-4 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-5 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-amber-100 p-3">
              <AlertTriangle size={22} />
            </div>

            <div>
              <h2 className="font-bold">
                {subscription
                  ? "Your plan has ended"
                  : "You don't have a plan"}
              </h2>

              <p className="mt-1 max-w-xl text-sm text-amber-800">
                You can still see your records and record payments.
                Choose a plan to create invoices and send reminders.
              </p>
            </div>
          </div>

          <Link
            to="/subscription"
            className={`${buttonClass("accent")} shrink-0`}
          >
            View plans
            <ArrowRight size={16} />
          </Link>
        </section>
      )}

      <UsageWarning />

      {/* ---------------------------------------- */}
      {/* WELCOME / QUICK ACCESS */}
      {/* ---------------------------------------- */}

      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-6 text-white shadow-lg sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full border-[35px] border-white/5" />

        <div className="pointer-events-none absolute -bottom-32 right-32 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative z-10 flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-emerald-100">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Business overview
            </div>

            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Your finances, at a glance.
            </h2>

            <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-300">
              Track payments, monitor outstanding invoices and
              stay on top of your business finances.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link
              to="/invoices"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/20 transition hover:bg-emerald-400"
            >
              <FilePlus2 size={18} />
              New invoice
            </Link>

            <Link
              to="/payments"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              <WalletCards size={18} />
              Payments
            </Link>
          </div>
        </div>
      </section>

      {/* ---------------------------------------- */}
      {/* FINANCIAL OVERVIEW */}
      {/* ---------------------------------------- */}

      <section className="space-y-4">

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900">
              Financial overview
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              Your current collection and receivables.
            </p>
          </div>

          <span className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
            <CalendarDays size={14} />
            Today
          </span>
        </div>

        {/* Received today - highlighted card */}

        <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-600 to-teal-800 p-5 text-white shadow-md sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-sm font-medium text-emerald-100">
                <Wallet size={17} />
                Total received today
              </p>

              <h3 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
                {money(data?.today.total)}
              </h3>

              <p className="mt-3 text-xs text-emerald-100">
                {data
                  ? data.today.methods.length
                    ? data.today.methods
                        .map(
                          (item) =>
                            `${methodLabel(item.method)} ${formatMoney(item.amount)}`
                        )
                        .join("  ·  ")
                    : "No payments recorded today"
                  : waiting}
              </p>
            </div>

            <div className="rounded-2xl border border-white/20 bg-white/10 p-4">
              <HandCoins size={30} />
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <Link
              to="/payments"
              className="inline-flex items-center gap-2 text-sm font-semibold text-white transition hover:text-emerald-100"
            >
              View payment history
              <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>

        {/* Metric cards */}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">

          <MetricCard
            label="Total receivables"
            value={money(view?.totals.owed)}
            detail={
              view
                ? countText(view.totals.unpaidCount, "unpaid invoice")
                : waiting
            }
            icon={CreditCard}
            color="blue"
            to="/dues"
          />

          <MetricCard
            label="Due today"
            value={money(view?.totals.dueToday)}
            detail={
              view
                ? countText(view.totals.dueTodayCount, "invoice")
                : waiting
            }
            icon={Clock3}
            color="amber"
            to="/dues"
          />

          <MetricCard
            label="Overdue payments"
            value={money(view?.totals.overdue)}
            detail={
              view
                ? countText(view.totals.overdueCount, "overdue invoice")
                : waiting
            }
            icon={AlertTriangle}
            color="rose"
            to="/dues"
          />

        </div>
      </section>

      {/* ---------------------------------------- */}
      {/* QUICK ACTIONS */}
      {/* ---------------------------------------- */}

      <section className="space-y-4">

        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">
            Quick actions
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            Frequently used business operations.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">

          <QuickAction
            to="/invoices"
            icon={FilePlus2}
            title="Create invoice"
            description="Generate a new invoice"
          />

          <QuickAction
            to="/payments"
            icon={Wallet}
            title="Record payment"
            description="Add a customer payment"
          />

          <QuickAction
            to="/customers"
            icon={Users}
            title="Customers"
            description="Manage your customers"
          />

          <QuickAction
            to="/dues"
            icon={Receipt}
            title="Outstanding dues"
            description="Track pending payments"
          />

        </div>
      </section>

      {/* ---------------------------------------- */}
      {/* ANALYTICS AND FOLLOW UP */}
      {/* ---------------------------------------- */}

      {view && (
        <>
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">

            {/* REVENUE ANALYTICS */}

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">

              <SectionHeading
                title="Revenue analytics"
                description="Compare invoices billed against payments received."
                action={
                  <div className="flex rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setChartRange("1m")}
                      className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                        chartRange === "1m"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      1 month
                    </button>

                    <button
                      type="button"
                      onClick={() => setChartRange("6m")}
                      className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                        chartRange === "6m"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      6 months
                    </button>
                  </div>
                }
              />

              <div className="px-3 pb-5 sm:px-5">
                <div className="mb-4 flex flex-wrap gap-4">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="h-2.5 w-2.5 rounded-sm bg-brand-700" />
                    Billed
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                    Received
                  </div>
                </div>

                <MonthlyChart months={chartMonths} />
              </div>

              <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3">
                <p className="text-xs text-slate-500">
                  Billed amounts use invoice dates. Received amounts
                  use the date each payment was recorded.
                </p>
              </div>

            </section>

            {/* OVERDUE FOLLOW UP */}

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">

              <SectionHeading
                title="Payment follow-up"
                description="Invoices requiring your attention."
                action={<SeeAll to="/dues">View all</SeeAll>}
              />

              {!view.followUp.length ? (
                <div className="px-5 pb-6">
                  <div className="rounded-xl bg-emerald-50 p-5 text-center">
                    <CheckCircle2
                      size={30}
                      className="mx-auto text-emerald-600"
                    />

                    <p className="mt-3 font-semibold text-emerald-900">
                      All caught up!
                    </p>

                    <p className="mt-1 text-sm text-emerald-700">
                      No overdue invoices to follow up.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">

                  {view.followUp.map((invoice) => (
                    <div
                      key={invoice.id}
                      className="flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">

                        <p className="truncate text-sm font-semibold text-slate-900">
                          {invoice.customer_name}
                        </p>

                        <p className="mt-1 text-sm font-bold text-slate-800">
                          {formatMoney(invoice.balance)}
                        </p>

                        <p className="mt-1 flex items-center gap-1 text-xs font-medium text-rose-600">
                          <Clock3 size={13} />
                          {countText(invoice.daysLate, "day")} overdue
                        </p>

                      </div>

                      <Button
                        variant="secondary"
                        onClick={() =>
                          openCollect(invoice.customer_id)
                        }
                      >
                        Collect
                      </Button>
                    </div>
                  ))}

                </div>
              )}

              <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3">
                <p className="text-xs text-slate-500">
                  Showing up to 5 invoices with the largest outstanding balances.
                </p>
              </div>

            </section>
          </div>

          {/* ------------------------------------ */}
          {/* RECENT ACTIVITY */}
          {/* ------------------------------------ */}

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">

            {/* LATEST PAYMENTS */}

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">

              <SectionHeading
                title="Recent payments"
                description="Latest recorded customer transactions."
                action={<SeeAll to="/payments">All payments</SeeAll>}
              />

              {!data.recent.length ? (
                <div className="px-5 pb-5">
                  <EmptyState title="No payments recorded yet" />
                </div>
              ) : (
                <div className="divide-y divide-slate-100">

                  {data.recent.map((item) => {
                    const customerName =
                      item.customer_name || "Unknown customer";

                    const initial = customerName
                      .trim()
                      .charAt(0)
                      .toUpperCase() || "C";

                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-slate-50"
                      >
                        <div className="flex min-w-0 items-center gap-3">

                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-sm font-bold text-emerald-700">
                            {initial}
                          </div>

                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-900">
                              {customerName}
                            </p>

                            <p className="mt-1 text-xs text-slate-500">
                              {formatDay(item.payment_date)}
                              {" · "}
                              {methodLabel(item.payment_method)}
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold tabular-nums text-slate-900">
                            {formatMoney(item.amount)}
                          </p>

                          <p className="mt-1 flex items-center justify-end gap-1 text-xs font-medium text-emerald-600">
                            <CheckCircle2 size={12} />
                            Received
                          </p>
                        </div>
                      </div>
                    );
                  })}

                </div>
              )}

              <div className="border-t border-slate-100 px-5 py-3">
                <SeeAll to="/payments">
                  View payment history
                </SeeAll>
              </div>

            </section>

            {/* LATEST INVOICES */}

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">

              <SectionHeading
                title="Recent invoices"
                description="Your latest generated invoices."
                action={<SeeAll to="/invoices">All invoices</SeeAll>}
              />

              {!view.recentInvoices.length ? (
                <div className="px-5 pb-5">
                  <EmptyState title="No invoices yet">
                    Create your first invoice to start tracking payments.
                  </EmptyState>

                  <Link
                    to="/invoices"
                    className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-brand-700 hover:underline"
                  >
                    <Plus size={16} />
                    Create your first invoice
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">

                  {view.recentInvoices.map((invoice) => (
                    <div
                      key={invoice.id}
                      className="flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 items-center gap-3">

                        <div className="rounded-xl bg-blue-50 p-3 text-blue-700">
                          <FileText size={19} />
                        </div>

                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {invoice.customer_name}
                          </p>

                          <p className="mt-1 truncate text-xs text-slate-500">
                            {invoice.invoice_number}
                          </p>

                          <p className="mt-1 text-xs font-semibold text-slate-700">
                            {formatMoney(invoice.total_amount)}
                          </p>
                        </div>

                      </div>

                      <div className="shrink-0">
                        <StatusBadge
                          status={invoiceStatus(invoice, today)}
                        />
                      </div>
                    </div>
                  ))}

                </div>
              )}

              <div className="border-t border-slate-100 px-5 py-3">
                <SeeAll to="/invoices">
                  View all invoices
                </SeeAll>
              </div>

            </section>
          </div>
        </>
      )}

      {/* ---------------------------------------- */}
      {/* FOOTER */}
      {/* ---------------------------------------- */}

      <div className="flex flex-col items-center justify-between gap-2 border-t border-slate-200 pt-5 text-xs text-slate-400 sm:flex-row">
        <p>Balnex · Business Finance Management</p>

        <p>
          Financial overview · {formatDay(today)}
        </p>
      </div>

    </div>
  );
}
