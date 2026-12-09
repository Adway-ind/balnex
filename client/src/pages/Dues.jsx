import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  BellRing,
  ChevronDown,
  Download,
  Phone,
  Search,
  Send,
  Wallet,
} from "lucide-react";
import api from "../services/api";
import TallyBalanceLines from "../components/TallyBalanceLines";
import { duesMessage, itemText } from "../lib/duesMessage";
import { whatsappPhone } from "../lib/shareInvoice";
import { useShop } from "../lib/shopBrand";
import { usePaged } from "../lib/usePaged";
import { EmptyState, ErrorMessage, Pagination } from "../components/ui";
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

// Overdue buckets are the only things coloured: amber, orange, then red.
const buckets = [
  {
    key: "notDue",
    label: "Not due yet",
    dot: "bg-slate-300",
    includes: (days) => days <= 0,
  },
  {
    key: "week",
    label: "1–7 days late",
    dot: "bg-amber-400",
    includes: (d) => d >= 1 && d <= 7,
  },
  {
    key: "month",
    label: "8–30 days late",
    dot: "bg-orange-500",
    includes: (d) => d >= 8 && d <= 30,
  },
  {
    key: "older",
    label: "Over 30 days late",
    dot: "bg-rose-600",
    includes: (days) => days > 30,
  },
];

const bucketOf = (days) =>
  buckets.find((bucket) => bucket.includes(days)) || buckets[0];

// Text colour for how late a bill is, matching the bucket colours.
function lateText(days) {
  if (days > 30) return "text-rose-700";
  if (days > 7) return "text-orange-700";
  if (days > 0) return "text-amber-700";
  return "text-slate-500";
}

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

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const daysLate = (days) => `${plural(days, "day")} late`;

const OPENING = "OPENING_BALANCE";

/** What a bill was for, from the invoice list: its item names. */
const billFor = (invoice) =>
  invoice.invoice_type === OPENING
    ? "Opening balance from Tally"
    : invoice.service_descriptions || "No items listed";

const initials = (name) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("") || "?";

// Invoices shown on a customer's row until its items are opened.
const SHOWN_INVOICES = 3;

// Small buttons for the row actions, so the list stays compact.
const actionClass = (primary = false) =>
  `inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
    primary
      ? "bg-brand-700 text-white hover:bg-brand-800"
      : "border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
  }`;

/** The items on one bill, loaded with the customer's details. */
function BillItems({ bill }) {
  if (bill.invoice_type === OPENING) {
    return bill.tally_lines?.length ? (
      <div className="mt-2">
        <TallyBalanceLines lines={bill.tally_lines} />
      </div>
    ) : (
      <p className="mt-1.5 text-xs text-slate-500">
        Balance brought from Tally. Import the Day Book to see its bills.
      </p>
    );
  }
  if (!bill.items?.length) return null;
  return (
    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-[13px]">
      {bill.items.map((item, index) => (
        <li
          key={index}
          className="flex items-start justify-between gap-3 px-3 py-2"
        >
          <span className="min-w-0 text-slate-700">{itemText(item)}</span>
          <span className="shrink-0 tabular-nums text-slate-500">
            {formatMoney(item.line_total)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One unpaid invoice on a customer's row. */
function InvoiceLine({ item, bill, showing }) {
  const partial =
    Number(item.total_paid) > 0 && item.balance < Number(item.total_amount);
  const billed = item.invoice_date ? formatDay(toDay(item.invoice_date)) : "";

  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${bucketOf(item.daysLate).dot}`}
        />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
            <span className="font-semibold tabular-nums text-slate-900">
              {item.invoice_number}
            </span>
            {billed && <span className="text-slate-500">Billed {billed}</span>}
            <span className={item.daysLate > 0 ? `font-medium ${lateText(item.daysLate)}` : "text-slate-500"}>
              {item.daysLate > 0
                ? daysLate(item.daysLate)
                : item.due
                  ? `Due ${formatDay(item.due)}`
                  : "No due date"}
            </span>
          </p>
          {!(showing && bill) && (
            <p className="mt-0.5 truncate text-xs text-slate-500" title={billFor(item)}>
              {billFor(item)}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[13px] font-semibold tabular-nums text-slate-900">
            {formatMoney(item.balance)}
          </p>
          {partial && (
            <p className="text-[11px] text-slate-500">
              of {formatMoney(item.total_amount)}
            </p>
          )}
        </div>
      </div>
      {showing && bill && (
        <div className="pl-5">
          <BillItems bill={bill} />
        </div>
      )}
    </li>
  );
}

export default function Dues() {
  const [invoices, setInvoices] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  // Bills with their items, loaded when a customer is opened: { id: state }.
  const [details, setDetails] = useState({});
  const [open, setOpen] = useState(() => new Set());
  const [notice, setNotice] = useState("");
  const shop = useShop();

  const load = useCallback(async () => {
    try {
      const response = await api.get("/invoices");
      setInvoices(response.data?.data || []);
      setDetails({});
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
  const total = sum(unpaid);
  const summary = buckets.map((bucket) => {
    const items = unpaid.filter((item) => bucket.includes(item.daysLate));
    return { ...bucket, count: items.length, amount: sum(items) };
  });

  const term = search.trim().toLowerCase();
  const visible = customers.filter(
    (customer) =>
      (!overdueOnly || customer.overdue > 0) &&
      (!term ||
        [
          customer.name,
          customer.phone,
          ...customer.invoices.map((item) => item.invoice_number),
          ...customer.invoices.map((item) => item.service_descriptions),
        ].some((value) =>
          String(value || "").toLowerCase().includes(term),
        )),
  );

  // Each row lists its bills, so fewer customers fit on a page.
  const paged = usePaged(visible, `${term}|${overdueOnly}`, 20);

  const exportCsv = () =>
    downloadCsv(`customer-dues-${today}.csv`, [
      ["Customer", "Phone", "Invoice", "For", "Due date", "Days late", "Balance"],
      ...visible.flatMap((customer) =>
        customer.invoices.map((item) => [
          customer.name,
          customer.phone,
          item.invoice_number,
          billFor(item),
          item.due,
          item.daysLate,
          item.balance,
        ]),
      ),
    ]);

  /** Load a customer's bills with their items, once. */
  const loadDetails = async (customerId) => {
    const saved = details[customerId];
    if (saved?.bills) return saved.bills;
    setDetails((all) => ({ ...all, [customerId]: { loading: true } }));
    try {
      const { data } = await api.get(`/invoices/customer/${customerId}/dues`);
      const bills = data?.data || [];
      setDetails((all) => ({ ...all, [customerId]: { bills } }));
      return bills;
    } catch (err) {
      const message = apiError(err, "Unable to load the items on these bills.");
      setDetails((all) => ({ ...all, [customerId]: { error: message } }));
      return null;
    }
  };

  const toggleItems = (customerId) => {
    const next = new Set(open);
    if (next.has(customerId)) {
      next.delete(customerId);
    } else {
      next.add(customerId);
      loadDetails(customerId);
    }
    setOpen(next);
  };

  // Open WhatsApp first, so the browser doesn't block it after the wait.
  const sendOnWhatsApp = async (customer) => {
    const tab = window.open("", "_blank");
    const bills = await loadDetails(customer.id);
    if (!bills) {
      tab?.close();
      setNotice("Couldn't load the bills to send. Try again.");
      return;
    }
    const text = duesMessage({
      customerName: customer.name,
      shopName: shop?.name,
      bills,
    });
    const number = whatsappPhone(customer.phone);
    const url = `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    setNotice(
      `WhatsApp opened with ${customer.name}'s bills. Check the message and send it.`,
    );
  };

  const loading = !invoices && !error;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Customer dues
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Track outstanding payments and manage customer collections.
          </p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          disabled={!visible.length}
          className={`${actionClass()} self-start sm:self-auto`}
        >
          <Download size={15} aria-hidden="true" />
          Download CSV
        </button>
      </header>

      {error && <ErrorMessage onRetry={load}>{error}</ErrorMessage>}

      {/* Financial summary */}
      <section
        aria-label="Summary"
        className="grid overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:grid-cols-[minmax(16rem,1fr)_2.2fr]"
      >
        <div className="p-5 sm:p-6">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Total to collect
          </p>
          <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums text-slate-950 sm:text-4xl">
            {invoices ? formatMoney(total) : "—"}
          </p>
          <p className="mt-1.5 text-sm text-slate-500">
            {invoices
              ? `${plural(customers.length, "customer")} · ${plural(unpaid.length, "invoice")}`
              : error
                ? "Not available"
                : "Loading..."}
          </p>
          {total > 0 && (
            <div
              className="mt-5 flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-slate-100"
              role="img"
              aria-label={summary
                .map((item) => `${item.label}: ${formatMoney(item.amount)}`)
                .join(". ")}
            >
              {summary
                .filter((item) => item.amount > 0)
                .map((item) => (
                  <span
                    key={item.key}
                    className={item.dot}
                    style={{ flexGrow: item.amount, flexBasis: 0, minWidth: 4 }}
                  />
                ))}
            </div>
          )}
        </div>
        <dl className="grid grid-cols-2 border-t border-slate-200 bg-slate-50/60 lg:border-l lg:border-t-0 xl:grid-cols-4">
          {summary.map((item, index) => (
            <div
              key={item.key}
              className={`flex flex-col justify-center px-5 py-4 sm:px-6 ${
                index % 2 === 1 ? "border-l border-slate-200" : ""
              } ${index >= 2 ? "border-t border-slate-200 xl:border-t-0" : ""} ${
                index === 2 ? "xl:border-l" : ""
              }`}
            >
              <dt className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${item.dot}`}
                />
                {item.label}
              </dt>
              <dd
                className={`mt-1.5 text-lg font-semibold tabular-nums ${
                  item.key !== "notDue" && item.amount > 0
                    ? lateText(item.key === "week" ? 1 : item.key === "month" ? 8 : 31)
                    : "text-slate-950"
                }`}
              >
                {invoices ? formatMoney(item.amount) : "—"}
              </dd>
              <dd className="mt-0.5 text-xs text-slate-500">
                {invoices ? plural(item.count, "invoice") : ""}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Customer dues list */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="relative w-full sm:max-w-sm">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              aria-label="Search dues"
              placeholder="Search customers, phone numbers, invoices or items"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500 sm:hidden">
              {plural(visible.length, "customer")}
            </span>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={overdueOnly}
                onChange={(event) => setOverdueOnly(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-brand-700"
              />
              Overdue only
            </label>
          </div>
        </div>

        {notice && (
          <p
            role="status"
            className="border-b border-emerald-100 bg-emerald-50 px-5 py-2.5 text-sm text-emerald-800"
          >
            {notice}
          </p>
        )}

        {/* Column headings line up with the rows on wide screens. */}
        {paged.pageItems.length > 0 && (
          <div className="hidden grid-cols-[minmax(13rem,1fr)_minmax(0,2.3fr)_11rem] gap-6 border-b border-slate-200 px-5 py-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-500 xl:grid">
            <span>Customer</span>
            <span>Unpaid invoices</span>
            <span className="text-right">Outstanding</span>
          </div>
        )}

        {loading && <EmptyState title="Loading dues..." />}
        {invoices && !visible.length && (
          <EmptyState
            title={customers.length ? "No matching dues" : "Nothing to collect"}
          >
            {customers.length
              ? "Try another search or show all dues."
              : "Customers with unpaid invoices will appear here."}
          </EmptyState>
        )}

        <ul className="divide-y divide-slate-200">
          {paged.pageItems.map((customer) => {
            const state = details[customer.id] || {};
            const showing = open.has(customer.id);
            const bills = new Map(
              (state.bills || []).map((bill) => [bill.id, bill]),
            );
            const listed = showing
              ? customer.invoices
              : customer.invoices.slice(0, SHOWN_INVOICES);
            const more = customer.invoices.length - listed.length;
            const late = customer.overdue > 0;

            return (
              <li
                key={customer.id}
                className="grid gap-x-6 gap-y-3 px-4 py-4 sm:px-5 xl:grid-cols-[minmax(13rem,1fr)_minmax(0,2.3fr)_11rem] xl:gap-y-4"
              >
                {/* Customer */}
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-800 ring-1 ring-brand-100"
                  >
                    {initials(customer.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-950">
                      {customer.name}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {customer.phone || "No phone number"}
                    </p>
                  </div>
                  {/* On phones the amount sits beside the name. */}
                  <div className="shrink-0 text-right xl:hidden">
                    <p className="text-base font-semibold tabular-nums text-slate-950">
                      {formatMoney(customer.total)}
                    </p>
                    <StatusPill customer={customer} />
                  </div>
                </div>

                {/* Invoices */}
                <div className="min-w-0 sm:pl-12 xl:pl-0">
                  <ul className="divide-y divide-slate-100">
                    {listed.map((item) => (
                      <InvoiceLine
                        key={item.id}
                        item={item}
                        bill={bills.get(item.id)}
                        showing={showing}
                      />
                    ))}
                  </ul>
                  {more > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleItems(customer.id)}
                      className="mt-1.5 pl-5 text-xs font-medium text-brand-700 hover:underline"
                    >
                      + {plural(more, "more invoice")}
                    </button>
                  )}
                  {showing && state.loading && (
                    <p className="mt-2 pl-5 text-xs text-slate-500">
                      Loading items...
                    </p>
                  )}
                  {showing && state.error && (
                    <p className="mt-2 pl-5 text-xs text-rose-700">
                      {state.error}
                    </p>
                  )}
                </div>

                {/* Outstanding, on wide screens */}
                <div className="hidden flex-col items-end gap-1.5 text-right xl:flex">
                  <p className="text-lg font-semibold tabular-nums text-slate-950">
                    {formatMoney(customer.total)}
                  </p>
                  <StatusPill customer={customer} />
                  {late && customer.overdue < customer.total && (
                    <p className="text-xs text-slate-500">
                      {formatMoney(customer.overdue)} overdue
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2 xl:col-span-2 xl:col-start-2">
                  <button
                    type="button"
                    onClick={() => openCollect(customer.id)}
                    className={actionClass(true)}
                  >
                    <Wallet size={15} aria-hidden="true" />
                    Collect
                  </button>
                  <button
                    type="button"
                    onClick={() => sendOnWhatsApp(customer)}
                    disabled={!customer.phone}
                    title={
                      customer.phone
                        ? undefined
                        : "Add a phone number to send on WhatsApp"
                    }
                    className={actionClass()}
                  >
                    <Send size={15} aria-hidden="true" />
                    Send bills on WhatsApp
                  </button>
                  {customer.phone && (
                    <a
                      href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`}
                      aria-label={`Call ${customer.name}`}
                      className={actionClass()}
                    >
                      <Phone size={15} aria-hidden="true" />
                      Call
                    </a>
                  )}
                  <Link to="/reminders" className={actionClass()}>
                    <BellRing size={15} aria-hidden="true" />
                    Reminders
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleItems(customer.id)}
                    aria-expanded={showing}
                    className="ml-auto inline-flex h-9 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-brand-700 hover:bg-brand-50"
                  >
                    {showing ? "Hide items" : "Show items"}
                    <ChevronDown
                      size={15}
                      aria-hidden="true"
                      className={showing ? "rotate-180" : ""}
                    />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <Pagination paged={paged} label="customers" />
      </section>
    </div>
  );
}

/** "Overdue · 57 days" in red, or "Not due" in grey. */
function StatusPill({ customer }) {
  const late = customer.overdue > 0;
  return (
    <span
      className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold xl:mt-0 ${
        late
          ? "bg-rose-50 text-rose-700 ring-1 ring-rose-100"
          : "bg-slate-100 text-slate-600"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${late ? "bg-rose-600" : "bg-slate-400"}`}
      />
      {late ? `Overdue · ${plural(customer.daysLate, "day")}` : "Not due"}
    </span>
  );
}
