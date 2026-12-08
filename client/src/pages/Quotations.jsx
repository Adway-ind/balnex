import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Download,
  FilePlus2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Share2,
  XCircle,
} from "lucide-react";
import api from "../services/api";
import { RESUME_PARAM, takeDraft } from "../lib/invoiceDraft";
import InvoiceForm from "../components/InvoiceForm";
import PendingSave from "../components/PendingSave";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
} from "../components/ui";
import { downloadQuotation, shareQuotation } from "../lib/shareInvoice";
import { apiError, formatDay, formatMoney } from "../lib/shop";
import { useShop } from "../lib/shopBrand";

const FILTERS = [
  ["ALL", "All"],
  ["OPEN", "Open"],
  ["ACCEPTED", "Accepted"],
  ["INVOICED", "Invoiced"],
  ["EXPIRED", "Expired"],
];

const STATUS = {
  OPEN: ["Open", "bg-sky-50 text-sky-800"],
  ACCEPTED: ["Accepted", "bg-emerald-50 text-emerald-800"],
  INVOICED: ["Invoiced", "bg-brand-50 text-brand-800"],
  EXPIRED: ["Expired", "bg-amber-50 text-amber-900"],
  CANCELLED: ["Cancelled", "bg-slate-100 text-slate-700"],
};

function QuoteStatus({ status }) {
  const [label, style] = STATUS[status] || STATUS.CANCELLED;
  return (
    <span
      className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${style}`}
    >
      {label}
    </span>
  );
}

const smallButton =
  "inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60";

export default function Quotations() {
  const shop = useShop();
  const [filter, setFilter] = useState("ALL");
  const [quotes, setQuotes] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  // { mode: "quote" } for a new quote, or { quotation } to make a bill. With
  // { draft }, the form opens again as it was before adding a customer.
  const [form, setForm] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // Open the form again as it was, after adding a customer from it.
  useEffect(() => {
    if (!searchParams.get(RESUME_PARAM)) return;
    const kept = takeDraft("/quotations");
    if (kept) setForm({ mode: kept.mode, quotation: kept.quotation, draft: kept });
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    setError("");
    try {
      const { data } = await api.get("/quotations", {
        params: { status: filter },
      });
      setQuotes(data.data);
    } catch (err) {
      setError(apiError(err, "Unable to load quotations."));
    }
  }, [filter]);

  useEffect(() => {
    setQuotes(null);
    load();
  }, [load]);

  // Run one action at a time, and show its result.
  const run = async (key, action, fallback) => {
    setBusy(key);
    setMessage("");
    setError("");
    try {
      const result = await action();
      if (result) setMessage(result);
    } catch (err) {
      setError(apiError(err, fallback));
    } finally {
      setBusy("");
    }
  };

  const setStatus = (quote, status, done) =>
    run(
      `status-${quote.id}`,
      async () => {
        await api.post(`/quotations/${quote.id}/status`, { status });
        await load();
        return done;
      },
      "Unable to change this quotation.",
    );

  const makeInvoice = (quote) =>
    run(
      `invoice-${quote.id}`,
      async () => {
        const { data } = await api.get(`/quotations/${quote.id}`);
        if (!data.data.form) {
          throw Object.assign(new Error(), {
            response: {
              data: { message: "This quotation can't fill in a bill." },
            },
          });
        }
        setForm({ quotation: data.data });
        return "";
      },
      "Unable to open this quotation.",
    );

  const saved = (isQuote) => async (response) => {
    setForm(null);
    setMessage(
      isQuote
        ? response?.data?.message || "Quotation saved."
        : `Invoice ${response?.data?.data?.invoice_number || ""} created from the quotation.`.replace("  ", " "),
    );
    await load();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quotations"
        description="Send price quotes, then turn them into bills."
      >
        <Button variant="secondary" onClick={load} aria-label="Refresh">
          <RefreshCw size={16} />
        </Button>
        <Button onClick={() => setForm({ mode: "quote" })}>
          <Plus size={16} /> New quotation
        </Button>
      </PageHeader>

      {!form && <PendingSave kind="quote" onSaved={saved(true)} />}

      {message && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 size={18} className="shrink-0" /> {message}
        </p>
      )}
      {error && <ErrorMessage onRetry={quotes ? null : load}>{error}</ErrorMessage>}

      <div
        role="tablist"
        aria-label="Show quotations"
        className="flex flex-wrap gap-2"
      >
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${
              filter === value
                ? "bg-brand-700 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Panel>
        {!quotes && !error && (
          <p className="px-5 py-8 text-sm text-slate-600">Loading...</p>
        )}
        {quotes && !quotes.length && (
          <EmptyState title="No quotations here">
            Make a quotation to send a customer a price before you bill them.
          </EmptyState>
        )}
        {quotes && quotes.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {quotes.map((quote) => {
              const status = quote.shown_status;
              const canInvoice = ["OPEN", "ACCEPTED", "EXPIRED"].includes(
                status,
              );
              const isBusy = busy.endsWith(`-${quote.id}`);

              return (
                <li
                  key={quote.id}
                  className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-950">
                        {quote.quote_number}
                      </span>
                      <QuoteStatus status={status} />
                      {status === "INVOICED" && quote.invoice_number && (
                        <Link
                          to="/invoices"
                          className="text-sm font-semibold text-brand-700 underline"
                        >
                          Bill {quote.invoice_number}
                        </Link>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-slate-700">
                      {quote.customer_name || "Customer"} ·{" "}
                      <span className="font-semibold">
                        {formatMoney(quote.total_amount)}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatDay(quote.quote_date)}
                      {quote.valid_until &&
                        ` · Valid till ${formatDay(quote.valid_until)}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {isBusy && (
                      <LoaderCircle
                        size={18}
                        className="animate-spin text-slate-500"
                        aria-label="Working"
                      />
                    )}
                    <button
                      type="button"
                      className={smallButton}
                      disabled={Boolean(busy)}
                      onClick={() =>
                        run(
                          `pdf-${quote.id}`,
                          () => downloadQuotation(quote),
                          "Unable to download the PDF.",
                        )
                      }
                    >
                      <Download size={16} /> PDF
                    </button>
                    <button
                      type="button"
                      className={smallButton}
                      disabled={Boolean(busy)}
                      onClick={() =>
                        run(
                          `share-${quote.id}`,
                          () => shareQuotation({ quote, shopName: shop?.name }),
                          "Unable to share the PDF.",
                        )
                      }
                    >
                      <Share2 size={16} /> Share
                    </button>
                    {status === "OPEN" || status === "EXPIRED" ? (
                      <button
                        type="button"
                        className={smallButton}
                        disabled={Boolean(busy)}
                        onClick={() =>
                          setStatus(
                            quote,
                            "ACCEPTED",
                            `${quote.quote_number} marked as accepted.`,
                          )
                        }
                      >
                        <CheckCircle2 size={16} /> Accepted
                      </button>
                    ) : null}
                    {status === "CANCELLED" && (
                      <button
                        type="button"
                        className={smallButton}
                        disabled={Boolean(busy)}
                        onClick={() =>
                          setStatus(
                            quote,
                            "OPEN",
                            `${quote.quote_number} is open again.`,
                          )
                        }
                      >
                        Open again
                      </button>
                    )}
                    {canInvoice && (
                      <button
                        type="button"
                        className={smallButton}
                        disabled={Boolean(busy)}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Cancel quotation ${quote.quote_number}?`,
                            )
                          ) {
                            setStatus(
                              quote,
                              "CANCELLED",
                              `${quote.quote_number} cancelled.`,
                            );
                          }
                        }}
                      >
                        <XCircle size={16} /> Cancel
                      </button>
                    )}
                    {canInvoice && (
                      <Button
                        disabled={Boolean(busy)}
                        onClick={() => makeInvoice(quote)}
                      >
                        <FilePlus2 size={16} /> Make invoice
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {form && (
        <InvoiceForm
          mode={form.mode || "invoice"}
          quotation={form.quotation || null}
          initialCustomerId={form.quotation?.customer_id}
          draft={form.draft || null}
          onClose={() => setForm(null)}
          onCreated={saved(form.mode === "quote")}
        />
      )}
    </div>
  );
}
