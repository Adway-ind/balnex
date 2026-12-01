import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, FilePlus2 } from "lucide-react";
import api from "../services/api";
import { UsageWarning } from "../components/PlanUsage";
import MonthlyChart from "../components/MonthlyChart";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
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

// The current month and the five before it, based on the date in India.
function getMonths(today) {
  const [year, month] = today.split("-").map(Number);

  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 6 + index, 1));
    const text = (options) =>
      date.toLocaleDateString("en-IN", { timeZone: "UTC", ...options });

    return {
      key: date.toISOString().slice(0, 7),
      label: text({ month: "short" }),
      name: text({ month: "long", year: "numeric" }),
      billed: 0,
      received: 0,
    };
  });
}

// Show a message only when the plan has ended. A failed check proves nothing.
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
      typeof end === "string" ? end.trim().replace(" ", "T") : end,
    ).getTime() <= Date.now()
  );
}

function SeeAll({ to, children }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline"
    >
      {children}
      <ArrowRight size={16} />
    </Link>
  );
}

function Figure({ label, value, detail, alert = false }) {
  return (
    <div className="px-5 py-4 sm:py-5">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd
        className={`mt-1 text-2xl font-bold tracking-tight ${
          alert ? "text-rose-700" : "text-slate-950"
        }`}
      >
        {value}
      </dd>
      <dd className="mt-1 text-sm text-slate-600">{detail}</dd>
    </div>
  );
}

const countText = (count, word) =>
  `${count} ${count === 1 ? word : `${word}s`}`;

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [subscription, setSubscription] = useState(undefined);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const today = indiaToday();
    const months = getMonths(today);

    try {
      const [invoices, todaySummary, periodSummary, recent] =
        await Promise.all([
          api.get("/invoices"),
          api.get("/payments/summary", { params: { from: today, to: today } }),
          api.get("/payments/summary", {
            params: { from: `${months[0].key}-01`, to: today },
          }),
          api.get("/payments", { params: { limit: 5 } }),
        ]);

      setData({
        invoices: invoices.data.data,
        today: todaySummary.data.data,
        period: periodSummary.data.data,
        recent: recent.data.data,
      });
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

  const today = indiaToday();

  const view = useMemo(() => {
    if (!data) return null;

    const months = getMonths(today);
    const byMonth = new Map(months.map((month) => [month.key, month]));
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

      const month = byMonth.get(toDay(invoice.invoice_date).slice(0, 7));
      if (month) month.billed += Number(invoice.total_amount) || 0;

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
      if (month) month.received += amount;
    }

    return {
      months,
      totals,
      followUp: overdueInvoices
        .sort((a, b) => b.balance - a.balance)
        .slice(0, 5),
      recentInvoices: [...data.invoices]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 5),
    };
  }, [data, today]);

  const money = (value) => (view ? formatMoney(value) : "—");
  const waiting = error ? "Not available" : "Loading...";

  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" description={formatDay(today)}>
        <Link to="/invoices" className={buttonClass("secondary")}>
          <FilePlus2 size={17} />
          Go to invoices
        </Link>
      </PageHeader>

      {error && <ErrorMessage onRetry={load}>{error}</ErrorMessage>}

      {subscription !== undefined && hasEnded(subscription) && (
        <section className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">
              {subscription ? "Your plan has ended" : "You don't have a plan"}
            </h2>
            <p className="mt-0.5 text-sm">
              You can still see your records and record payments. Choose a plan
              to create invoices and send reminders.
            </p>
          </div>
          <Link to="/subscription" className={buttonClass("accent")}>
            View plans
          </Link>
        </section>
      )}

      <UsageWarning />

      <Panel className="grid overflow-hidden lg:grid-cols-[minmax(17rem,1fr)_2fr]">
        <div className="bg-brand-900 p-6 text-white">
          <p className="text-sm text-brand-100">Received today</p>
          <p className="mt-1 text-4xl font-bold tracking-tight">
            {money(data?.today.total)}
          </p>
          <p className="mt-3 text-sm text-brand-100">
            {!view
              ? waiting
              : data.today.methods.length
                ? data.today.methods
                    .map(
                      (item) =>
                        `${methodLabel(item.method)} ${formatMoney(item.amount)}`,
                    )
                    .join(" · ")
                : "No payments recorded today"}
          </p>
        </div>
        <dl className="grid divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Figure
            label="Total owed to you"
            value={money(view?.totals.owed)}
            detail={
              view
                ? countText(view.totals.unpaidCount, "unpaid invoice")
                : waiting
            }
          />
          <Figure
            label="Due today"
            value={money(view?.totals.dueToday)}
            detail={
              view ? countText(view.totals.dueTodayCount, "invoice") : waiting
            }
          />
          <Figure
            label="Overdue"
            value={money(view?.totals.overdue)}
            detail={
              view ? countText(view.totals.overdueCount, "invoice") : waiting
            }
            alert={view?.totals.overdue > 0}
          />
        </dl>
      </Panel>

      {view && (
        <>
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[3fr_2fr]">
            <Panel
              title="Billed and received"
              description="Last 6 months. Received uses the date each payment was recorded for."
            >
              <MonthlyChart months={view.months} />
            </Panel>

            <Panel
              title="Follow up"
              description="Largest overdue invoices"
              action={<SeeAll to="/dues">All dues</SeeAll>}
            >
              {!view.followUp.length && (
                <EmptyState title="No overdue invoices" />
              )}
              <ul className="divide-y divide-slate-100">
                {view.followUp.map((invoice) => (
                  <li
                    key={invoice.id}
                    className="flex items-center justify-between gap-3 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">
                        {invoice.customer_name}
                      </p>
                      <p className="text-sm text-slate-600">
                        <span className="font-medium text-slate-900">
                          {formatMoney(invoice.balance)}
                        </span>{" "}
                        · {countText(invoice.daysLate, "day")} late
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      onClick={() => openCollect(invoice.customer_id)}
                    >
                      Collect
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
            <Panel
              title="Latest payments"
              action={<SeeAll to="/payments">All payments</SeeAll>}
            >
              {!data.recent.length && (
                <EmptyState title="No payments recorded yet" />
              )}
              <ul className="divide-y divide-slate-100">
                {data.recent.map((item) => (
                  <li
                    key={item.id}
                    className="flex justify-between gap-4 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">
                        {item.customer_name || "Unknown customer"}
                      </p>
                      <p className="text-sm text-slate-600">
                        {formatDay(item.payment_date)} ·{" "}
                        {methodLabel(item.payment_method)}
                      </p>
                    </div>
                    <p className="shrink-0 font-semibold tabular-nums">
                      {formatMoney(item.amount)}
                    </p>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel
              title="Latest invoices"
              action={<SeeAll to="/invoices">All invoices</SeeAll>}
            >
              {!view.recentInvoices.length && (
                <EmptyState title="No invoices yet">
                  Create your first invoice to start tracking payments.
                </EmptyState>
              )}
              <ul className="divide-y divide-slate-100">
                {view.recentInvoices.map((invoice) => (
                  <li
                    key={invoice.id}
                    className="flex items-center justify-between gap-4 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">
                        {invoice.customer_name}
                      </p>
                      <p className="text-sm text-slate-600">
                        {invoice.invoice_number} ·{" "}
                        {formatMoney(invoice.total_amount)}
                      </p>
                    </div>
                    <StatusBadge status={invoiceStatus(invoice, today)} />
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
