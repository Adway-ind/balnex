import { useEffect, useState } from "react";
import { History, Mail, MessageCircle, RefreshCw } from "lucide-react";
import api from "../services/api";

const PAGE_SIZE = 20;
const REFRESH_MS = 30000;

const STATUS = {
  PENDING: ["Sending", "bg-slate-100 text-slate-700"],
  SENT: ["Sent", "bg-blue-50 text-blue-700"],
  DELIVERED: ["Delivered", "bg-emerald-50 text-emerald-700"],
  READ: ["Read", "bg-indigo-50 text-indigo-700"],
  FAILED: ["Failed", "bg-rose-50 text-rose-700"],
  UNCERTAIN: ["Not confirmed", "bg-amber-50 text-amber-800"],
};

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  }).format(Number(value) || 0);

const dateTime = (value) => {
  const date = new Date(value);

  return !value || Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
      });
};

// Change `refreshKey` to reload the history, for example after a send.
export default function ReminderHistory({ refreshKey }) {
  const [channel, setChannel] = useState("");
  const [page, setPage] = useState(1);
  const [manualRefresh, setManualRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    // Ignore replies for a page or filter the user has already left.
    let active = true;

    async function load() {
      try {
        const response = await api.get("/reminders", {
          params: { page, limit: PAGE_SIZE, channel: channel || undefined },
        });

        if (!Array.isArray(response.data?.data)) {
          throw new Error("Invalid reminder history response.");
        }

        if (active) {
          setResult(response.data);
          setError("");
        }
      } catch (err) {
        if (active) {
          setError(
            err.response?.data?.message || "Unable to load reminder history.",
          );
        }
      }
    }

    load();
    const intervalId = setInterval(load, REFRESH_MS);

    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [page, channel, refreshKey, manualRefresh]);

  const reminders = result?.data || [];
  const totalPages = result?.pagination?.totalPages || 1;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <History size={16} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Reminder History
            </h2>
            <p className="text-xs text-slate-500">
              WhatsApp shows delivery updates. For email, &quot;Sent&quot; means
              the mail server accepted it.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter reminder history by channel"
            value={channel}
            onChange={(event) => {
              setChannel(event.target.value);
              setPage(1);
              setResult(null);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs! text-slate-700"
          >
            <option value="">All channels</option>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="EMAIL">Email</option>
          </select>
          <button
            type="button"
            aria-label="Refresh reminder history"
            onClick={() => setManualRefresh((value) => value + 1)}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="border-b border-rose-100 bg-rose-50 px-5 py-3 text-xs text-rose-700"
        >
          {error}
        </p>
      )}

      {!result && !error && (
        <p className="py-12 text-center text-xs text-slate-500">
          Loading reminder history...
        </p>
      )}

      {result && reminders.length === 0 && (
        <p className="py-12 text-center text-xs text-slate-500">
          No reminders found.
        </p>
      )}

      <ul className="divide-y divide-slate-100">
        {reminders.map((item) => {
          const [label, style] = STATUS[item.status] || STATUS.UNCERTAIN;
          const isEmail = item.channel === "EMAIL";
          const Icon = isEmail ? Mail : MessageCircle;

          return (
            <li
              key={item.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Icon size={15} />
                </div>
                <div className="min-w-0 text-xs">
                  <p className="font-semibold text-slate-900">
                    {item.customer_name} •{" "}
                    <span className="font-normal text-slate-500">
                      {item.invoice_number}
                    </span>
                  </p>
                  <p className="mt-0.5 break-words text-slate-500">
                    {isEmail ? "Email" : "WhatsApp"} to {item.recipient} •{" "}
                    {dateTime(item.created_at)}
                    {item.sent_by_name
                      ? ` • by ${item.sent_by_name}`
                      : Number(item.is_automatic) === 1
                        ? " • Automatic"
                        : ""}
                  </p>
                  {item.read_at ? (
                    <p className="mt-0.5 text-slate-500">
                      Read {dateTime(item.read_at)}
                    </p>
                  ) : (
                    item.delivered_at && (
                      <p className="mt-0.5 text-slate-500">
                        Delivered {dateTime(item.delivered_at)}
                      </p>
                    )
                  )}
                  {item.status === "UNCERTAIN" && (
                    <p className="mt-0.5 text-amber-800">
                      This may have been sent. Check with the customer before
                      sending another.
                    </p>
                  )}
                  {item.status === "FAILED" && item.error_message && (
                    <p className="mt-0.5 break-words text-rose-700">
                      {item.error_message}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                <span className="text-xs font-bold text-slate-900">
                  {money(item.outstanding_amount)}
                </span>
                <span
                  className={`rounded-md px-2 py-1 text-xs font-bold ${style}`}
                >
                  {label}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      {result && totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((value) => value - 1)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs! disabled:opacity-50"
          >
            Previous
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((value) => value + 1)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs! disabled:opacity-50"
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
