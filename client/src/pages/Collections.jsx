import { useCallback, useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import api from "../services/api";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
} from "../components/ui";
import {
  addDays,
  apiError,
  downloadCsv,
  formatDay,
  formatMoney,
  indiaToday,
  methodLabel,
  usePaymentRecorded,
} from "../lib/shop";

const PAGE_SIZE = 50;
const EXPORT_PAGE_SIZE = 500;

const fieldClass =
  "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm";

export default function Collections() {
  const [range, setRange] = useState(() => {
    const today = indiaToday();
    return { from: today, to: today };
  });
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState(null);
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const latestRequest = useRef(0);

  const validRange = Boolean(
    range.from && range.to && range.from <= range.to,
  );

  const load = useCallback(async () => {
    // Ignore replies for dates or pages the user has already left.
    latestRequest.current += 1;
    const request = latestRequest.current;

    if (!validRange) return;

    try {
      const [summaryResponse, listResponse] = await Promise.all([
        api.get("/payments/summary", { params: range }),
        api.get("/payments", {
          params: { ...range, received: 1, page, limit: PAGE_SIZE },
        }),
      ]);

      if (request !== latestRequest.current) return;
      setSummary(summaryResponse.data.data);
      setList(listResponse.data);
      setError("");
    } catch (err) {
      if (request !== latestRequest.current) return;
      setError(apiError(err, "Unable to load collections."));
    }
  }, [range, page, validRange]);

  useEffect(() => {
    load();
  }, [load]);

  usePaymentRecorded(load);

  const changeRange = (next) => {
    setRange(next);
    setPage(1);
    setSummary(null);
    setList(null);
    setError("");
  };

  const today = indiaToday();
  const presets = [
    ["Today", today, today],
    ["Yesterday", addDays(today, -1), addDays(today, -1)],
    ["Last 7 days", addDays(today, -6), today],
    ["This month", `${today.slice(0, 7)}-01`, today],
  ];

  const exportCsv = async () => {
    setExporting(true);
    setError("");

    try {
      const rows = [];
      let totalPages = 1;

      for (let current = 1; current <= totalPages; current += 1) {
        const response = await api.get("/payments", {
          params: {
            ...range,
            received: 1,
            page: current,
            limit: EXPORT_PAGE_SIZE,
          },
        });
        rows.push(...response.data.data);
        totalPages = response.data.pagination.totalPages;
      }

      downloadCsv(`collections-${range.from}-to-${range.to}.csv`, [
        ["Date", "Customer", "Phone", "Invoice", "Method", "Amount", "Kept as advance", "Notes"],
        ...rows.map((item) => [
          item.payment_date,
          item.customer_name || "",
          item.customer_phone || "",
          item.invoice_number,
          methodLabel(item.payment_method),
          Number(item.received),
          Number(item.advance_kept),
          item.notes || "",
        ]),
      ]);
    } catch (err) {
      setError(apiError(err, "Unable to download collections."));
    } finally {
      setExporting(false);
    }
  };

  const payments = list?.data || [];
  const totalPages = list?.pagination?.totalPages || 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily collections"
        description="Check the money you received against your cash, UPI and bank totals."
      >
        <Button
          variant="secondary"
          onClick={exportCsv}
          disabled={exporting || !validRange || !payments.length}
        >
          <Download size={17} />
          {exporting ? "Preparing..." : "Download CSV"}
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {presets.map(([label, from, to]) => {
            const selected = range.from === from && range.to === to;

            return (
              <button
                key={label}
                type="button"
                aria-pressed={selected}
                onClick={() => changeRange({ from, to })}
                className={`min-h-11 rounded-lg px-4 text-sm font-semibold transition-colors ${
                  selected
                    ? "bg-brand-100 text-brand-900"
                    : "text-slate-700 hover:bg-slate-200/60"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[
            ["from", "From"],
            ["to", "To"],
          ].map(([name, label]) => (
            <label key={name} className="text-sm font-medium text-slate-700">
              {label}
              <input
                type="date"
                value={range[name]}
                onChange={(event) =>
                  changeRange({ ...range, [name]: event.target.value })
                }
                className={`${fieldClass} mt-1`}
              />
            </label>
          ))}
        </div>
      </div>

      {!validRange && (
        <ErrorMessage>
          Choose valid dates, with the start date first.
        </ErrorMessage>
      )}
      {error && <ErrorMessage onRetry={load}>{error}</ErrorMessage>}

      {validRange && (
        <>
          <Panel className="grid lg:grid-cols-[minmax(14rem,1fr)_2fr]">
            <div className="p-5 sm:p-6">
              <p className="text-sm text-slate-600">Total received</p>
              <p className="mt-1 text-4xl font-bold tracking-tight text-slate-950">
                {summary ? formatMoney(summary.total) : "—"}
              </p>
              <p className="mt-2 text-sm text-slate-600">
                {summary
                  ? `${summary.count} ${summary.count === 1 ? "payment" : "payments"}`
                  : "Loading..."}
              </p>
            </div>
            <dl className="grid border-t border-slate-100 sm:grid-cols-2 lg:border-l lg:border-t-0 xl:grid-cols-3">
              {(summary?.methods || []).map((item) => (
                <div key={item.method || "none"} className="px-5 py-4">
                  <dt className="text-sm text-slate-600">
                    {methodLabel(item.method)} ({item.count})
                  </dt>
                  <dd className="mt-1 text-lg font-semibold text-slate-950">
                    {formatMoney(item.amount)}
                  </dd>
                </div>
              ))}
              {summary && !summary.methods.length && (
                <p className="px-5 py-4 text-sm text-slate-600">
                  Totals for each payment method will appear here.
                </p>
              )}
            </dl>
          </Panel>

          <Panel title="Payments received">
            {!list && !error && <EmptyState title="Loading payments..." />}
            {list && !payments.length && (
              <EmptyState title="No payments for these dates">
                Choose other dates, or record a payment.
              </EmptyState>
            )}

            <ul className="divide-y divide-slate-100">
              {payments.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-4 px-5 py-4"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {item.customer_name || "Unknown customer"}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">
                      {item.invoice_number} · {formatDay(item.payment_date)}
                    </p>
                    {item.notes && (
                      <p className="mt-0.5 break-words text-sm text-slate-600">
                        {item.notes}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-semibold tabular-nums text-slate-950">
                      {formatMoney(item.received)}
                    </p>
                    {Number(item.advance_kept) > 0 && (
                      <p className="mt-0.5 text-sm text-violet-700">
                        {formatMoney(item.advance_kept)} kept as advance
                      </p>
                    )}
                    <p className="mt-0.5 text-sm text-slate-600">
                      {methodLabel(item.payment_method)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
                <Button
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  Previous
                </Button>
                <span>
                  Page {page} of {totalPages}
                </span>
                <Button
                  variant="secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
