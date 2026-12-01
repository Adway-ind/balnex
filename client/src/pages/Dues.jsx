import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Download, MessageCircle, Phone, Search } from "lucide-react";
import api from "../services/api";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
  buttonClass,
} from "../components/ui";
import {
  apiError,
  balanceOf,
  daysBetween,
  downloadCsv,
  formatDay,
  formatMoney,
  indiaToday,
  openCollect,
  toDay,
  usePaymentRecorded,
} from "../lib/shop";

const buckets = [
  { key: "notDue", label: "Not due yet", includes: (days) => days <= 0 },
  { key: "week", label: "1–7 days late", includes: (d) => d >= 1 && d <= 7 },
  { key: "month", label: "8–30 days late", includes: (d) => d >= 8 && d <= 30 },
  { key: "older", label: "Over 30 days late", includes: (days) => days > 30 },
];

// Combine unpaid invoices into one row for each customer, most overdue first.
function groupByCustomer(invoices, today) {
  const customers = new Map();

  for (const invoice of invoices) {
    const balance = balanceOf(invoice);
    if (balance <= 0) continue;

    const due = toDay(invoice.due_date);
    const daysLate = due ? Math.max(0, daysBetween(due, today)) : 0;
    const customer = customers.get(invoice.customer_id) || {
      id: invoice.customer_id,
      name: invoice.customer_name || "Unknown customer",
      phone: invoice.customer_phone || "",
      total: 0,
      overdue: 0,
      daysLate: 0,
      invoices: [],
    };

    customer.total += balance;
    if (daysLate > 0) customer.overdue += balance;
    customer.daysLate = Math.max(customer.daysLate, daysLate);
    customer.invoices.push({ ...invoice, balance, due, daysLate });
    customers.set(invoice.customer_id, customer);
  }

  return [...customers.values()].sort(
    (a, b) => b.overdue - a.overdue || b.total - a.total,
  );
}

const lateText = (days) => `${days} ${days === 1 ? "day" : "days"} late`;

export default function Dues() {
  const [invoices, setInvoices] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await api.get("/invoices");
      setInvoices(response.data?.data || []);
      setError("");
    } catch (err) {
      setError(apiError(err, "Unable to load customer dues."));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  usePaymentRecorded(load);

  const today = indiaToday();
  const customers = useMemo(
    () => groupByCustomer(invoices || [], today),
    [invoices, today],
  );

  const unpaid = customers.flatMap((customer) => customer.invoices);
  const sum = (items) => items.reduce((all, item) => all + item.balance, 0);

  const term = search.trim().toLowerCase();
  const visible = customers.filter(
    (customer) =>
      (!overdueOnly || customer.overdue > 0) &&
      (!term ||
        [
          customer.name,
          customer.phone,
          ...customer.invoices.map((item) => item.invoice_number),
        ].some((value) =>
          String(value || "").toLowerCase().includes(term),
        )),
  );

  const exportCsv = () =>
    downloadCsv(`customer-dues-${today}.csv`, [
      ["Customer", "Phone", "Invoice", "Due date", "Days late", "Balance"],
      ...visible.flatMap((customer) =>
        customer.invoices.map((item) => [
          customer.name,
          customer.phone,
          item.invoice_number,
          item.due,
          item.daysLate,
          item.balance,
        ]),
      ),
    ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer dues"
        description="See who owes you money, with the largest overdue amounts first."
      >
        <Button
          variant="secondary"
          onClick={exportCsv}
          disabled={!visible.length}
        >
          <Download size={17} />
          Download CSV
        </Button>
      </PageHeader>

      {error && <ErrorMessage onRetry={load}>{error}</ErrorMessage>}

      <Panel className="grid lg:grid-cols-[minmax(14rem,1fr)_2fr]">
        <div className="p-5 sm:p-6">
          <p className="text-sm text-slate-600">Total to collect</p>
          <p className="mt-1 text-4xl font-bold tracking-tight text-slate-950">
            {invoices ? formatMoney(sum(unpaid)) : "—"}
          </p>
          <p className="mt-2 text-sm text-slate-600">
            {invoices
              ? `From ${customers.length} ${customers.length === 1 ? "customer" : "customers"}`
              : error
                ? "Not available"
                : "Loading..."}
          </p>
        </div>
        <dl className="grid grid-cols-2 border-t border-slate-100 lg:border-l lg:border-t-0 xl:grid-cols-4">
          {buckets.map((bucket) => (
            <div key={bucket.key} className="px-5 py-4">
              <dt className="text-sm text-slate-600">{bucket.label}</dt>
              <dd className="mt-1 text-lg font-semibold text-slate-950">
                {invoices
                  ? formatMoney(
                      sum(unpaid.filter((i) => bucket.includes(i.daysLate))),
                    )
                  : "—"}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search
            size={17}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
          />
          <input
            type="search"
            aria-label="Search dues"
            placeholder="Search name, phone or invoice"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3 text-sm"
          />
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(event) => setOverdueOnly(event.target.checked)}
            className="h-5 w-5 accent-brand-700"
          />
          Overdue only
        </label>
      </div>

      <Panel>
        {!invoices && !error && <EmptyState title="Loading dues..." />}
        {invoices && !visible.length && (
          <EmptyState
            title={customers.length ? "No matching dues" : "Nothing to collect"}
          >
            {customers.length
              ? "Try another search or show all dues."
              : "Customers with unpaid invoices will appear here."}
          </EmptyState>
        )}

        <ul className="divide-y divide-slate-100">
          {visible.map((customer) => (
            <li key={customer.id} className="p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-950">
                    {customer.name}
                  </p>
                  <p
                    className={`mt-0.5 text-sm ${
                      customer.overdue > 0
                        ? "font-medium text-rose-700"
                        : "text-slate-600"
                    }`}
                  >
                    {customer.overdue > 0
                      ? `${formatMoney(customer.overdue)} overdue, up to ${lateText(customer.daysLate)}`
                      : "Nothing overdue"}
                  </p>
                </div>
                <p className="shrink-0 text-lg font-bold tabular-nums text-slate-950">
                  {formatMoney(customer.total)}
                </p>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button onClick={() => openCollect(customer.id)}>
                  Collect
                </Button>
                <Link to="/reminders" className={buttonClass("secondary")}>
                  <MessageCircle size={17} />
                  Reminders
                </Link>
                {customer.phone && (
                  <a
                    href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`}
                    aria-label={`Call ${customer.name}`}
                    className={buttonClass("secondary")}
                  >
                    <Phone size={17} />
                    Call
                  </a>
                )}
              </div>

              <details className="mt-3 text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700">
                  {customer.invoices.length}{" "}
                  {customer.invoices.length === 1
                    ? "unpaid invoice"
                    : "unpaid invoices"}
                </summary>
                <ul className="divide-y divide-slate-100 border-t border-slate-100">
                  {customer.invoices.map((item) => (
                    <li
                      key={item.id}
                      className="flex justify-between gap-4 py-3"
                    >
                      <span>
                        <span className="font-medium">
                          {item.invoice_number}
                        </span>
                        <span className="block text-slate-600">
                          {item.due
                            ? `Due ${formatDay(item.due)}`
                            : "No due date"}
                          {item.daysLate > 0
                            ? ` · ${lateText(item.daysLate)}`
                            : ""}
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatMoney(item.balance)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
