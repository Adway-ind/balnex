import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ChevronDown,
  Download,
  MessageCircle,
  Phone,
  Search,
  Send,
} from "lucide-react";
import api from "../services/api";
import TallyBalanceLines from "../components/TallyBalanceLines";
import { duesMessage, itemText } from "../lib/duesMessage";
import { whatsappPhone } from "../lib/shareInvoice";
import { useShop } from "../lib/shopBrand";
import { usePaged } from "../lib/usePaged";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Pagination,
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

const OPENING = "OPENING_BALANCE";

/** What a bill was for, from the invoice list: its item names. */
const billFor = (invoice) =>
  invoice.invoice_type === OPENING
    ? "Opening balance from Tally"
    : invoice.service_descriptions || "No items listed";

// Colours for how late a bill is.
function lateTone(days) {
  if (days <= 0) return "bg-slate-100 text-slate-700";
  if (days <= 7) return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
  if (days <= 30) return "bg-orange-50 text-orange-800 ring-1 ring-orange-200";
  return "bg-rose-50 text-rose-800 ring-1 ring-rose-200";
}

function LateBadge({ days, due }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${lateTone(days)}`}
    >
      {days > 0
        ? lateText(days)
        : due
          ? `Due ${formatDay(due)}`
          : "No due date"}
    </span>
  );
}

/** The items on one bill, loaded with the customer's details. */
function BillItems({ bill }) {
  if (bill.invoice_type === OPENING) {
    return bill.tally_lines?.length ? (
      <div className="mt-3">
        <TallyBalanceLines lines={bill.tally_lines} />
      </div>
    ) : (
      <p className="mt-2 text-sm text-slate-600">
        Balance brought from Tally. Import the Day Book to see its bills.
      </p>
    );
  }
  if (!bill.items?.length) return null;
  return (
    <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-sm">
      {bill.items.map((item, index) => (
        <li key={index} className="flex items-start justify-between gap-3 px-3 py-2">
          <span className="min-w-0 text-slate-800">{itemText(item)}</span>
          <span className="shrink-0 tabular-nums text-slate-600">
            {formatMoney(item.line_total)}
          </span>
        </li>
      ))}
    </ul>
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

  // Each card lists its bills, so fewer customers fit on a page.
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
    setNotice(`WhatsApp opened with ${customer.name}'s bills. Check the message and send it.`);
  };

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
            placeholder="Search name, phone, invoice or item"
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

        {notice && (
          <p role="status" className="border-b border-slate-100 bg-emerald-50 px-5 py-3 text-sm text-emerald-800">
            {notice}
          </p>
        )}
        <ul className="divide-y divide-slate-100">
          {paged.pageItems.map((customer) => {
            const state = details[customer.id] || {};
            const showing = open.has(customer.id);
            const byId = new Map((state.bills || []).map((bill) => [bill.id, bill]));
            return (
              <li key={customer.id} className="p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`hidden h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold sm:grid ${
                      customer.overdue > 0
                        ? "bg-rose-100 text-rose-800"
                        : "bg-brand-50 text-brand-800"
                    }`}
                  >
                    {customer.name.trim().charAt(0).toUpperCase() || "?"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-950">
                          {customer.name}
                        </p>
                        <p className="text-sm text-slate-600">
                          {customer.phone || "No phone number"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-lg font-bold tabular-nums text-slate-950">
                          {formatMoney(customer.total)}
                        </p>
                        <p
                          className={`text-xs ${
                            customer.overdue > 0
                              ? "font-medium text-rose-700"
                              : "text-slate-500"
                          }`}
                        >
                          {customer.overdue > 0
                            ? `${formatMoney(customer.overdue)} overdue`
                            : "Nothing overdue"}
                        </p>
                      </div>
                    </div>

                    <ul className="mt-3 space-y-2">
                      {customer.invoices.map((item) => {
                        const bill = byId.get(item.id);
                        const partial =
                          Number(item.total_paid) > 0 &&
                          item.balance < Number(item.total_amount);
                        return (
                          <li
                            key={item.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                              <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-2 text-sm">
                                  <span className="font-semibold text-slate-900">
                                    {item.invoice_number}
                                  </span>
                                  <span className="text-slate-500">
                                    {item.invoice_date
                                      ? formatDay(toDay(item.invoice_date))
                                      : ""}
                                  </span>
                                  <LateBadge days={item.daysLate} due={item.due} />
                                </p>
                                {!showing && (
                                  <p className="mt-1 line-clamp-2 text-sm text-slate-600">
                                    {billFor(item)}
                                  </p>
                                )}
                              </div>
                              <div className="shrink-0 text-right">
                                <p className="font-semibold tabular-nums text-slate-950">
                                  {formatMoney(item.balance)}
                                </p>
                                {partial && (
                                  <p className="text-xs text-slate-500">
                                    of {formatMoney(item.total_amount)}
                                  </p>
                                )}
                              </div>
                            </div>
                            {showing && bill && <BillItems bill={bill} />}
                          </li>
                        );
                      })}
                    </ul>

                    {showing && state.loading && (
                      <p className="mt-2 text-sm text-slate-500">Loading items...</p>
                    )}
                    {showing && state.error && (
                      <p className="mt-2 text-sm text-rose-700">{state.error}</p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button onClick={() => openCollect(customer.id)}>
                        Collect
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => sendOnWhatsApp(customer)}
                        disabled={!customer.phone}
                        title={customer.phone ? undefined : "Add a phone number to send on WhatsApp"}
                      >
                        <Send size={17} />
                        Send bills on WhatsApp
                      </Button>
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
                      <Link to="/reminders" className={buttonClass("secondary")}>
                        <MessageCircle size={17} />
                        Reminders
                      </Link>
                      <button
                        type="button"
                        onClick={() => toggleItems(customer.id)}
                        aria-expanded={showing}
                        className="ml-auto inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-brand-700"
                      >
                        {showing ? "Hide items" : "Show items"}
                        <ChevronDown
                          size={16}
                          className={`transition-transform ${showing ? "rotate-180" : ""}`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <Pagination paged={paged} label="customers" />
      </Panel>
    </div>
  );
}
