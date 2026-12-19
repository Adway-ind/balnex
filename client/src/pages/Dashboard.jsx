import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Clock3,
  FilePlus2,
  FileText,
  HandCoins,
  Plus,
  Receipt,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";

import api from "../services/api";
import { UsageWarning } from "../components/PlanUsage";
import { ErrorMessage, StatusBadge, buttonClass } from "../components/ui";
import { ProgressRing, Sparkline, TrendChart } from "../components/DashboardCharts";
import { useCountUp } from "../hooks/useCountUp";
import { useShop } from "../lib/shopBrand";
import {
  addDays,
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
// PERIODS
// --------------------------------------------------

const RANGES = [
  { key: "7d", label: "7D", long: "last 7 days", days: 7 },
  { key: "30d", label: "30D", long: "last 30 days", days: 30 },
  { key: "6m", label: "6M", long: "last 6 months", months: 6 },
  { key: "12m", label: "12M", long: "last 12 months", months: 12 },
];

const RANGE_KEY = "balnex:dashboard-range";

function savedRange() {
  try {
    const value = localStorage.getItem(RANGE_KEY);
    return RANGES.some((range) => range.key === value) ? value : "30d";
  } catch {
    return "30d";
  }
}

const utcDay = (day) => new Date(`${day}T00:00:00Z`);
const dayText = (day, options) =>
  utcDay(day).toLocaleDateString("en-IN", { timeZone: "UTC", ...options });

function monthStart(today, back) {
  const [year, month] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 10);
}

/**
 * The buckets for a period. `shift` 1 gives the period just before it, used
 * for the "vs previous" change.
 */
function buildBuckets(range, today, shift = 0) {
  if (range.days) {
    const end = addDays(today, -range.days * shift);
    return Array.from({ length: range.days }, (_, index) => {
      const day = addDays(end, index - range.days + 1);
      return {
        key: day,
        label:
          range.days <= 7
            ? dayText(day, { weekday: "short" })
            : dayText(day, { day: "numeric", month: "short" }),
        name: dayText(day, { weekday: "short", day: "numeric", month: "short" }),
        billed: 0,
        received: 0,
      };
    });
  }

  return Array.from({ length: range.months }, (_, index) => {
    const first = monthStart(today, range.months * (shift + 1) - 1 - index);
    return {
      key: first.slice(0, 7),
      label: dayText(first, { month: "short" }),
      name: dayText(first, { month: "long", year: "numeric" }),
      billed: 0,
      received: 0,
    };
  });
}

const bucketKey = (range, day) => (range.days ? day : day.slice(0, 7));
const startOf = (range, buckets) =>
  range.days ? buckets[0].key : `${buckets[0].key}-01`;

function change(current, previous) {
  if (!previous) return current ? null : 0;
  return ((current - previous) / previous) * 100;
}

function greeting() {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date()),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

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
    new Date(typeof end === "string" ? end.trim().replace(" ", "T") : end).getTime() <=
    Date.now()
  );
}

const countText = (count, word) => `${count} ${count === 1 ? word : `${word}s`}`;

const AGING = [
  { key: "notDue", label: "Not due yet", color: "#80c2d0" },
  { key: "today", label: "Due today", color: "#f8b62d" },
  { key: "d30", label: "1–30 days late", color: "#f59e0b" },
  { key: "d60", label: "31–60 days late", color: "#f97316" },
  { key: "d90", label: "61–90 days late", color: "#e11d48" },
  { key: "older", label: "Over 90 days late", color: "#9f1239" },
];

function agingKey(due, today) {
  if (!due || due > today) return "notDue";
  if (due === today) return "today";
  const late = daysBetween(due, today);
  if (late <= 30) return "d30";
  if (late <= 60) return "d60";
  if (late <= 90) return "d90";
  return "older";
}

const initialOf = (name) => String(name || "C").trim().charAt(0).toUpperCase() || "C";

// --------------------------------------------------
// SMALL PIECES
// --------------------------------------------------

function Card({ className = "", children }) {
  return (
    <section
      className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}
    >
      {children}
    </section>
  );
}

function CardHeader({ title, description, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6">
      <div className="min-w-0">
        <h2 className="text-base font-bold tracking-tight text-slate-900">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function SeeAll({ to, children = "View all" }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"
    >
      {children}
      <ArrowRight size={15} />
    </Link>
  );
}

function Segmented({ options, value, onChange, label, dark = false }) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`inline-flex rounded-xl p-1 ${dark ? "bg-white/10" : "bg-slate-100"}`}
    >
      {options.map((option) => {
        const selected = option.key === value;
        return (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(option.key)}
            className={`min-h-9 rounded-lg px-3 text-xs font-bold transition ${
              selected
                ? "bg-white text-slate-900 shadow-sm"
                : dark
                  ? "text-white/70 hover:text-white"
                  : "text-slate-500 hover:text-slate-900"
            }`}
          >
            {option.label}
            {option.count != null && (
              <span
                className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] ${
                  selected ? "bg-slate-100 text-slate-700" : "bg-slate-200/70 text-slate-500"
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Delta({ value, suffix }) {
  if (value == null) {
    return <span className="text-xs font-medium text-slate-500">New this period</span>;
  }

  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
      <span
        className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-bold ${
          up ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
        }`}
      >
        <Icon size={13} strokeWidth={2.5} />
        {Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}%
      </span>
      {suffix}
    </span>
  );
}

function Money({ value, className }) {
  const shown = useCountUp(value);
  return <span className={`tabular-nums ${className}`}>{formatMoney(Math.round(shown))}</span>;
}

const TONES = {
  brand: "bg-brand-50 text-brand-700",
  gold: "bg-amber-50 text-amber-700",
  teal: "bg-cyan-50 text-cyan-700",
  rose: "bg-rose-50 text-rose-700",
};

function KpiCard({ label, value, icon: Icon, tone, to, footer, spark, sparkColor }) {
  return (
    <Link
      to={to}
      className="group relative flex h-full flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg hover:shadow-brand-900/5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={`grid h-9 w-9 place-items-center rounded-xl ${TONES[tone]}`}>
            <Icon size={18} strokeWidth={2} />
          </span>
          <p className="text-sm font-semibold text-slate-600">{label}</p>
        </div>
        <ArrowUpRight
          size={17}
          className="text-slate-300 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-600"
        />
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Money value={value} className="block truncate text-2xl font-extrabold tracking-tight text-slate-950" />
          <div className="mt-2">{footer}</div>
        </div>
        {spark && <Sparkline values={spark} color={sparkColor} className="h-10 w-24 shrink-0" />}
      </div>
    </Link>
  );
}

function Skeleton({ className }) {
  return <div className={`animate-pulse rounded-2xl bg-slate-200/70 ${className}`} />;
}

function Empty({ icon: Icon = CheckCircle2, title, children }) {
  return (
    <div className="grid place-items-center px-6 py-10 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
        <Icon size={22} />
      </span>
      <p className="mt-3 font-semibold text-slate-900">{title}</p>
      {children && <p className="mt-1 max-w-xs text-sm text-slate-500">{children}</p>}
    </div>
  );
}

// --------------------------------------------------
// DASHBOARD
// --------------------------------------------------

export default function Dashboard() {
  const shop = useShop();
  const [data, setData] = useState(null);
  const [methods, setMethods] = useState({});
  const [subscription, setSubscription] = useState(undefined);
  const [error, setError] = useState("");
  const [rangeKey, setRangeKey] = useState(savedRange);
  const [hidden, setHidden] = useState([]);
  const [chartMode, setChartMode] = useState(null);
  const [followTab, setFollowTab] = useState("overdue");
  const [activityTab, setActivityTab] = useState("payments");
  const [activeAge, setActiveAge] = useState(null);

  const today = indiaToday();
  const range = RANGES.find((item) => item.key === rangeKey);

  const chooseRange = (key) => {
    setRangeKey(key);
    try {
      localStorage.setItem(RANGE_KEY, key);
    } catch {
      // The choice just won't be remembered.
    }
  };

  // ----------------------------------------------
  // LOAD
  // ----------------------------------------------

  const load = useCallback(async () => {
    const day = indiaToday();

    try {
      const [invoices, todaySummary, history, recent] = await Promise.all([
        api.get("/invoices"),
        api.get("/payments/summary", { params: { from: day, to: day } }),
        // Two years, so the 12 month view can compare with the year before.
        api.get("/payments/summary", { params: { from: monthStart(day, 23), to: day } }),
        api.get("/payments", { params: { limit: 6, received: 1 } }),
      ]);

      setData({
        invoices: invoices.data.data || [],
        today: todaySummary.data.data,
        history: history.data.data,
        recent: recent.data.data || [],
      });
      setMethods({});
      setError("");
    } catch (err) {
      setError(apiError(err, "Unable to load your dashboard."));
    }
  }, []);

  useEffect(() => {
    load();
    api
      .get("/subscriptions/current")
      .then((response) => setSubscription(response.data?.subscription || null))
      .catch((err) => console.error("Subscription load error:", err));
  }, [load]);

  usePaymentRecorded(load);

  // Payment methods for the chosen period.
  useEffect(() => {
    if (!data || methods[rangeKey]) return undefined;

    let active = true;
    const from = startOf(range, buildBuckets(range, today));
    api
      .get("/payments/summary", { params: { from, to: today } })
      .then((response) => {
        if (active) setMethods((current) => ({ ...current, [rangeKey]: response.data.data }));
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [data, methods, range, rangeKey, today]);

  // ----------------------------------------------
  // FIGURES
  // ----------------------------------------------

  const view = useMemo(() => {
    if (!data) return null;

    const current = buildBuckets(range, today);
    const previous = buildBuckets(range, today, 1);
    const now = new Map(current.map((bucket) => [bucket.key, bucket]));
    const before = new Map(previous.map((bucket) => [bucket.key, bucket]));

    const aging = Object.fromEntries(AGING.map((item) => [item.key, { amount: 0, count: 0 }]));
    const owing = new Map();
    const overdue = [];
    const dueSoon = [];
    const weekAhead = addDays(today, 7);
    let owed = 0;
    let overdueTotal = 0;
    let unpaidCount = 0;
    let invoiceCount = 0;

    for (const invoice of data.invoices) {
      if (isCancelled(invoice)) continue;

      const key = bucketKey(range, toDay(invoice.invoice_date));
      const amount = Number(invoice.total_amount) || 0;
      if (now.has(key)) {
        now.get(key).billed += amount;
        invoiceCount += 1;
      }
      if (before.has(key)) before.get(key).billed += amount;

      const balance = balanceOf(invoice);
      if (balance <= 0) continue;

      const due = toDay(invoice.due_date);
      const age = agingKey(due, today);
      aging[age].amount += balance;
      aging[age].count += 1;
      owed += balance;
      unpaidCount += 1;

      const customer = owing.get(invoice.customer_id) || {
        id: invoice.customer_id,
        name: invoice.customer_name || "Unknown customer",
        balance: 0,
        count: 0,
        late: false,
      };
      customer.balance += balance;
      customer.count += 1;

      if (due && due < today) {
        overdueTotal += balance;
        customer.late = true;
        overdue.push({ ...invoice, balance, daysLate: daysBetween(due, today) });
      } else if (due && due <= weekAhead) {
        dueSoon.push({ ...invoice, balance, daysLeft: daysBetween(today, due) });
      }

      owing.set(invoice.customer_id, customer);
    }

    for (const { day, amount } of data.history.days) {
      const key = bucketKey(range, day);
      if (now.has(key)) now.get(key).received += amount;
      if (before.has(key)) before.get(key).received += amount;
    }

    const sum = (list, field) => list.reduce((total, bucket) => total + bucket[field], 0);
    const billed = sum(current, "billed");
    const received = sum(current, "received");
    const prevBilled = sum(previous, "billed");
    const prevReceived = sum(previous, "received");

    return {
      buckets: current,
      billed,
      received,
      billedChange: change(billed, prevBilled),
      receivedChange: change(received, prevReceived),
      invoiceCount,
      owed,
      overdueTotal,
      unpaidCount,
      overdueCount: overdue.length,
      oldest: overdue.reduce((most, item) => Math.max(most, item.daysLate), 0),
      aging,
      rate: billed ? (received / billed) * 100 : received ? 100 : 0,
      overdue: overdue.sort((a, b) => b.balance - a.balance).slice(0, 6),
      dueSoon: dueSoon.sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 6),
      topCustomers: [...owing.values()].sort((a, b) => b.balance - a.balance).slice(0, 5),
      recentInvoices: [...data.invoices]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 6),
    };
  }, [data, range, today]);

  const periodMethods = methods[rangeKey]?.methods;
  const periodMethodTotal = periodMethods?.reduce((total, item) => total + item.amount, 0) || 0;
  const vsText = `vs previous ${range.days ? `${range.days} days` : `${range.months} months`}`;

  const toggleSeries = (key) =>
    setHidden((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );

  // ----------------------------------------------
  // RENDER
  // ----------------------------------------------

  return (
    <div className="min-h-full space-y-6 pb-10">
      {/* HEADER */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-sm font-medium text-slate-500">
            {greeting()} · {dayText(today, { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
            {shop?.name ? `${shop.name} overview` : "Business overview"}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Period"
            options={RANGES}
            value={rangeKey}
            onChange={chooseRange}
          />
          <Link to="/invoices" className={`${buttonClass("primary")} rounded-xl shadow-sm`}>
            <Plus size={17} />
            Create invoice
          </Link>
        </div>
      </header>

      {error && <ErrorMessage onRetry={load}>{error}</ErrorMessage>}

      {subscription !== undefined && hasEnded(subscription) && (
        <section className="flex flex-col gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-100">
              <AlertTriangle size={20} />
            </span>
            <div>
              <h2 className="font-bold">
                {subscription ? "Your plan has ended" : "You don't have a plan"}
              </h2>
              <p className="mt-1 max-w-xl text-sm text-amber-800">
                You can still see your records and record payments. Choose a plan to
                create invoices and send reminders.
              </p>
            </div>
          </div>
          <Link to="/subscription" className={`${buttonClass("accent")} shrink-0`}>
            View plans
            <ArrowRight size={16} />
          </Link>
        </section>
      )}

      <UsageWarning />

      {/* TODAY + KPIs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="relative overflow-hidden rounded-2xl bg-brand-950 p-6 text-white shadow-lg shadow-brand-950/10 xl:col-span-5">
          <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-brand-500/30 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-10 h-56 w-56 rounded-full bg-marigold-400/15 blur-3xl" />

          <div className="relative flex h-full flex-col justify-between gap-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium text-brand-100">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-marigold-300 opacity-60 motion-reduce:hidden" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-marigold-400" />
                  </span>
                  Received today
                </p>
                {data ? (
                  <Money
                    value={data.today.total}
                    className="mt-3 block text-4xl font-extrabold tracking-tight sm:text-5xl"
                  />
                ) : (
                  <div className="mt-3 h-12 w-48 animate-pulse rounded-xl bg-white/10" />
                )}
                <p className="mt-2 text-sm text-brand-100/80">
                  {data
                    ? countText(data.today.count || 0, "payment")
                    : error
                      ? "Not available"
                      : "Loading…"}
                </p>
              </div>
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/15">
                <HandCoins size={24} />
              </span>
            </div>

            {data?.today.methods?.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {data.today.methods.map((item) => (
                  <span
                    key={item.method}
                    className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/10"
                  >
                    {methodLabel(item.method)} · {formatMoney(item.amount)}
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: "Record payment", icon: Wallet, onClick: () => openCollect() },
                { label: "New invoice", icon: FilePlus2, to: "/invoices" },
                { label: "Customers", icon: Users, to: "/customers" },
                { label: "Dues", icon: Receipt, to: "/dues" },
              ].map((action) => {
                const inner = (
                  <>
                    <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/10 transition group-hover:bg-marigold-400 group-hover:text-brand-950">
                      <action.icon size={18} />
                    </span>
                    <span className="text-xs font-semibold">{action.label}</span>
                  </>
                );
                const className =
                  "group flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl bg-white/5 p-3 text-center ring-1 ring-white/10 transition hover:bg-white/10";
                return action.to ? (
                  <Link key={action.label} to={action.to} className={className}>
                    {inner}
                  </Link>
                ) : (
                  <button key={action.label} type="button" onClick={action.onClick} className={className}>
                    {inner}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:col-span-7">
          {view ? (
            <>
              <KpiCard
                label="Received"
                value={view.received}
                icon={Wallet}
                tone="gold"
                to="/payments"
                spark={view.buckets.map((bucket) => bucket.received)}
                sparkColor="var(--color-chart-received)"
                footer={<Delta value={view.receivedChange} suffix={vsText} />}
              />
              <KpiCard
                label="Billed"
                value={view.billed}
                icon={TrendingUp}
                tone="brand"
                to="/invoices"
                spark={view.buckets.map((bucket) => bucket.billed)}
                sparkColor="var(--color-chart-billed)"
                footer={<Delta value={view.billedChange} suffix={vsText} />}
              />
              <KpiCard
                label="To collect"
                value={view.owed}
                icon={CalendarClock}
                tone="teal"
                to="/dues"
                footer={
                  <div className="w-full min-w-44">
                    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <span
                        className="bg-rose-500"
                        style={{ width: `${view.owed ? (view.overdueTotal / view.owed) * 100 : 0}%` }}
                      />
                      <span className="flex-1 bg-brand-300" />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {countText(view.unpaidCount, "unpaid invoice")}
                    </p>
                  </div>
                }
              />
              <KpiCard
                label="Overdue"
                value={view.overdueTotal}
                icon={AlertTriangle}
                tone="rose"
                to="/dues"
                footer={
                  <p className="text-xs text-slate-500">
                    {view.overdueCount
                      ? `${countText(view.overdueCount, "invoice")} · oldest ${countText(view.oldest, "day")}`
                      : "Nothing overdue"}
                  </p>
                }
              />
            </>
          ) : (
            [0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-40" />)
          )}
        </div>
      </div>

      {/* TREND + COLLECTION RATE */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <CardHeader
            title="Cash flow"
            description={`Invoices billed against payments received, ${range.long}.`}
            action={
              view && (
                <div className="flex gap-6 text-right">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Billed</p>
                    <p className="text-sm font-bold tabular-nums text-slate-900">{formatMoney(view.billed)}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">Received</p>
                    <p className="text-sm font-bold tabular-nums text-slate-900">{formatMoney(view.received)}</p>
                  </div>
                </div>
              )
            }
          />
          <div className="px-3 pb-4 pt-4 sm:px-5">
            {view ? (
              <TrendChart
                buckets={view.buckets}
                hidden={hidden}
                onToggle={toggleSeries}
                mode={chartMode || (range.days ? "bars" : "area")}
                onMode={setChartMode}
              />
            ) : (
              <Skeleton className="h-72" />
            )}
          </div>
        </Card>

        <Card className="flex flex-col xl:col-span-4">
          <CardHeader
            title="Collection rate"
            description={`Money received for every ₹100 billed, ${range.long}. Over 100% means old dues came in.`}
          />
          <div className="flex flex-1 flex-col gap-5 px-5 pb-5 pt-4 sm:px-6">
            <div className="flex items-center gap-5">
              <ProgressRing
                value={Math.min(100, view?.rate || 0)}
                size={132}
                stroke={13}
                color="var(--color-brand-600)"
                track="var(--color-brand-50)"
              >
                <div>
                  <p className="text-3xl font-extrabold tracking-tight text-slate-950">
                    {view ? Math.round(view.rate) : "—"}
                    <span className="text-lg text-slate-400">%</span>
                  </p>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    collected
                  </p>
                </div>
              </ProgressRing>
              <div className="min-w-0 space-y-3 text-sm">
                <div>
                  <p className="text-slate-500">Invoices raised</p>
                  <p className="font-bold text-slate-900">{view ? view.invoiceCount : "—"}</p>
                </div>
                <div>
                  <p className="text-slate-500">Still to collect</p>
                  <p className="font-bold tabular-nums text-slate-900">
                    {view ? formatMoney(view.owed) : "—"}
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <p className="mb-3 text-sm font-semibold text-slate-700">How customers paid</p>
              {!periodMethods ? (
                <div className="space-y-3">
                  {[0, 1, 2].map((item) => (
                    <div key={item} className="h-6 animate-pulse rounded bg-slate-100" />
                  ))}
                </div>
              ) : !periodMethods.length ? (
                <p className="text-sm text-slate-500">No payments in this period.</p>
              ) : (
                <ul className="space-y-3">
                  {periodMethods.map((item, index) => {
                    const share = periodMethodTotal ? (item.amount / periodMethodTotal) * 100 : 0;
                    return (
                      <li key={item.method}>
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="font-medium text-slate-700">{methodLabel(item.method)}</span>
                          <span className="tabular-nums text-slate-500">
                            <span className="font-semibold text-slate-900">{formatMoney(item.amount)}</span>
                            {" · "}
                            {Math.round(share)}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full transition-[width] duration-700"
                            style={{
                              width: `${share}%`,
                              background: ["#155668", "#268398", "#80c2d0", "#f8b62d", "#94a3b8"][index % 5],
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </Card>
      </div>

      {/* RECEIVABLES */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-12">
        {/* Aging */}
        <Card className="xl:col-span-4">
          <CardHeader
            title="Money owed, by age"
            description="How late your unpaid invoices are."
            action={<SeeAll to="/dues">Dues</SeeAll>}
          />
          <div className="px-5 pb-5 pt-4 sm:px-6">
            {!view ? (
              <Skeleton className="h-48" />
            ) : !view.owed ? (
              <Empty title="Nothing to collect">Every invoice is fully paid.</Empty>
            ) : (
              <>
                <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full">
                  {AGING.filter((item) => view.aging[item.key].amount > 0).map((item) => (
                    <span
                      key={item.key}
                      className="h-full transition-opacity"
                      style={{
                        width: `${(view.aging[item.key].amount / view.owed) * 100}%`,
                        background: item.color,
                        opacity: activeAge && activeAge !== item.key ? 0.25 : 1,
                      }}
                    />
                  ))}
                </div>
                <ul className="mt-4 space-y-1">
                  {AGING.map((item) => {
                    const bucket = view.aging[item.key];
                    return (
                      <li
                        key={item.key}
                        onMouseEnter={() => setActiveAge(item.key)}
                        onMouseLeave={() => setActiveAge(null)}
                        className={`flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm transition ${
                          activeAge === item.key ? "bg-slate-50" : ""
                        } ${bucket.amount ? "" : "opacity-50"}`}
                      >
                        <span className="flex items-center gap-2 text-slate-700">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: item.color }} />
                          {item.label}
                          {bucket.count > 0 && (
                            <span className="text-xs text-slate-400">({bucket.count})</span>
                          )}
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900">
                          {formatMoney(bucket.amount)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        </Card>

        {/* Follow up */}
        <Card className="flex flex-col xl:col-span-4">
          <CardHeader
            title="Follow up"
            description="Who to call next."
            action={
              view && (
                <Segmented
                  label="Follow up list"
                  value={followTab}
                  onChange={setFollowTab}
                  options={[
                    { key: "overdue", label: "Overdue", count: view.overdueCount },
                    { key: "soon", label: "Due soon", count: view.dueSoon.length },
                  ]}
                />
              )
            }
          />
          <div className="flex-1 pt-3">
            {!view ? (
              <div className="px-5 pb-5"><Skeleton className="h-48" /></div>
            ) : (followTab === "overdue" ? view.overdue : view.dueSoon).length === 0 ? (
              <Empty title={followTab === "overdue" ? "All caught up" : "Nothing due this week"}>
                {followTab === "overdue"
                  ? "No overdue invoices to follow up."
                  : "No invoices fall due in the next 7 days."}
              </Empty>
            ) : (
              <ul className="divide-y divide-slate-100">
                {(followTab === "overdue" ? view.overdue : view.dueSoon).map((invoice) => (
                  <li
                    key={invoice.id}
                    className="flex items-center justify-between gap-3 px-5 py-3 transition hover:bg-slate-50 sm:px-6"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{invoice.customer_name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs">
                        <span className="font-bold tabular-nums text-slate-800">{formatMoney(invoice.balance)}</span>
                        <span className="text-slate-300">·</span>
                        {followTab === "overdue" ? (
                          <span className="inline-flex items-center gap-1 font-medium text-rose-600">
                            <Clock3 size={12} />
                            {countText(invoice.daysLate, "day")} late
                          </span>
                        ) : (
                          <span className="font-medium text-amber-700">
                            {invoice.daysLeft === 0 ? "Due today" : `Due in ${countText(invoice.daysLeft, "day")}`}
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openCollect(invoice.customer_id)}
                      className="min-h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800"
                    >
                      Collect
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        {/* Top customers */}
        <Card className="lg:col-span-2 xl:col-span-4">
          <CardHeader
            title="Top balances"
            description="Customers who owe you the most."
            action={<SeeAll to="/customers">Customers</SeeAll>}
          />
          <div className="pt-3">
            {!view ? (
              <div className="px-5 pb-5"><Skeleton className="h-48" /></div>
            ) : !view.topCustomers.length ? (
              <Empty icon={Users} title="No balances">No customer owes you money right now.</Empty>
            ) : (
              <ul className="space-y-1 px-3 pb-4 sm:px-4">
                {view.topCustomers.map((customer) => (
                  <li key={customer.id ?? customer.name}>
                    <button
                      type="button"
                      onClick={() => openCollect(customer.id)}
                      className="group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-slate-50"
                    >
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-sm font-bold text-brand-700">
                        {initialOf(customer.name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900">{customer.name}</span>
                          <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">
                            {formatMoney(customer.balance)}
                          </span>
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <span
                              className={`block h-full rounded-full ${customer.late ? "bg-rose-500" : "bg-brand-500"}`}
                              style={{ width: `${(customer.balance / view.topCustomers[0].balance) * 100}%` }}
                            />
                          </span>
                          <span className="shrink-0 text-xs text-slate-500">
                            {countText(customer.count, "invoice")}
                          </span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      {/* ACTIVITY */}
      <Card>
        <CardHeader
          title="Recent activity"
          description="The latest payments and invoices."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                label="Activity"
                value={activityTab}
                onChange={setActivityTab}
                options={[
                  { key: "payments", label: "Payments" },
                  { key: "invoices", label: "Invoices" },
                ]}
              />
              <SeeAll to={activityTab === "payments" ? "/payments" : "/invoices"} />
            </div>
          }
        />
        <div className="pt-3">
          {!view ? (
            <div className="px-5 pb-5"><Skeleton className="h-40" /></div>
          ) : activityTab === "payments" ? (
            !data.recent.length ? (
              <Empty icon={Wallet} title="No payments recorded yet" />
            ) : (
              <ul className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-2 md:divide-y-0">
                {data.recent.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 border-slate-100 px-5 py-3 transition hover:bg-slate-50 sm:px-6 md:border-b"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-sm font-bold text-amber-700">
                        {initialOf(item.customer_name)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {item.customer_name || "Unknown customer"}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatDay(item.payment_date)} · {methodLabel(item.payment_method)}
                          {item.invoice_number ? ` · ${item.invoice_number}` : ""}
                        </p>
                      </div>
                    </div>
                    <p className="shrink-0 text-sm font-bold tabular-nums text-emerald-700">
                      +{formatMoney(item.received)}
                    </p>
                  </li>
                ))}
              </ul>
            )
          ) : !view.recentInvoices.length ? (
            <Empty icon={FileText} title="No invoices yet">
              Create your first invoice to start tracking payments.
            </Empty>
          ) : (
            <ul className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-2 md:divide-y-0">
              {view.recentInvoices.map((invoice) => (
                <li
                  key={invoice.id}
                  className="flex items-center justify-between gap-3 border-slate-100 px-5 py-3 transition hover:bg-slate-50 sm:px-6 md:border-b"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                      <FileText size={18} />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{invoice.customer_name}</p>
                      <p className="mt-0.5 truncate text-xs text-slate-500">
                        {invoice.invoice_number} · {formatDay(invoice.invoice_date)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="hidden text-sm font-bold tabular-nums text-slate-900 sm:inline">
                      {formatMoney(invoice.total_amount)}
                    </span>
                    <StatusBadge status={invoiceStatus(invoice, today)} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}
