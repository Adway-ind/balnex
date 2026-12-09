import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Loader2,
  RotateCcw,
} from "lucide-react";
import api from "../services/api";
import PendingSave from "./PendingSave";
import {
  combine,
  readBalances,
  readDayBook,
  readMasters,
} from "../lib/tallyImport";
import { saveError, saveSafely } from "../lib/safeSave";
import { apiError, formatDay, formatMoney, indiaToday } from "../lib/shop";

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition focus:border-violet-400 focus:ring-4 focus:ring-violet-50";
const darkButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60";
const lightButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60";

function FileBox({ label, hint, file, onFile }) {
  return (
    <label className="block cursor-pointer rounded-xl border border-dashed border-slate-300 p-4 transition hover:border-violet-300 hover:bg-violet-50/40">
      <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
        <FileUp size={16} className="text-violet-600" />
        {label}
      </span>
      <span className="mt-1 block text-xs leading-5 text-slate-500">{hint}</span>
      <span className="mt-2 block truncate text-xs font-medium text-slate-700">
        {file ? file.name : "Choose file…"}
      </span>
      <input
        type="file"
        accept=".xml,text/xml,application/xml"
        className="sr-only"
        onChange={(event) => onFile(event.target.files?.[0] || null)}
      />
    </label>
  );
}

function Row({ label, value, tone = "" }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className={`text-right font-semibold text-slate-900 ${tone}`}>{value}</span>
    </div>
  );
}

function Names({ title, names }) {
  if (!names.length) return null;
  return (
    <details className="rounded-xl bg-slate-50 px-4 py-3 text-sm">
      <summary className="cursor-pointer font-semibold text-slate-700">
        {title} ({names.length})
      </summary>
      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-slate-600">
        {names.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    </details>
  );
}

function Message({ tone = "error", children }) {
  const error = tone === "error";
  const Icon = error ? AlertCircle : CheckCircle2;
  return (
    <div
      role={error ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-xl p-3 text-sm ${
        error ? "bg-rose-50 text-rose-800" : "bg-emerald-50 text-emerald-800"
      }`}
    >
      <Icon size={16} className="mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/** Settings → Import from Tally. */
export default function TallyImport() {
  const [mastersFile, setMastersFile] = useState(null);
  const [balancesFile, setBalancesFile] = useState(null);
  const [dayBookFile, setDayBookFile] = useState(null);
  const [data, setData] = useState(null);
  const [preview, setPreview] = useState(null);
  const [balanceDate, setBalanceDate] = useState(indiaToday());
  const [onlyWithBalance, setOnlyWithBalance] = useState(false);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");

  const loadHistory = useCallback(async () => {
    try {
      const { data: reply } = await api.get("/imports/tally");
      setHistory(reply.data || []);
      setHistoryError("");
    } catch (err) {
      setHistoryError(apiError(err, "Unable to load the import history."));
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const body = (rows = data, date = balanceDate, only = onlyWithBalance) => ({
    company_name: rows.company,
    balance_date: date,
    only_with_balance: only,
    customers: rows.customers.map((c) => ({
      name: c.name,
      address: c.address,
      state: c.state,
      pincode: c.pincode,
      phone: c.phone,
      email: c.email,
      balance: c.balance,
      advance: c.advance,
      // The Tally entries behind the balance, when a Day Book was given.
      ...(c.lines?.length ? { lines: c.lines } : {}),
    })),
  });

  const check = async (rows, date, only) => {
    const { data: reply } = await api.post(
      "/imports/tally/preview",
      body(rows, date, only),
    );
    setPreview(reply.data);
  };

  const readFiles = async () => {
    if (!mastersFile) return setProblem("Choose the Master.xml file first.");
    setBusy("read");
    setProblem("");
    setDone(null);
    try {
      const masters = await readMasters(mastersFile);
      if (!masters.customers.length) {
        throw new Error("No customers (Sundry Debtors) were found in this file.");
      }
      const balances = balancesFile ? await readBalances(balancesFile) : null;
      if (dayBookFile && !balances) {
        throw new Error("Add the customer balances file too. The Day Book explains those balances.");
      }
      const dayBook = dayBookFile ? await readDayBook(dayBookFile) : null;
      const { customers, unmatched } = combine(masters, balances, dayBook);
      const rows = {
        dayBook: dayBook && { from: dayBook.from, to: dayBook.to, bills: dayBook.bills },
        explained: customers.filter((c) => c.lines?.some((l) => l.kind === "BILL")).length,
        company: masters.company,
        customers,
        unmatched,
        suppliers: masters.suppliers,
        otherLedgers: masters.otherLedgers - masters.suppliers,
        hasBalances: Boolean(balances),
      };
      setData(rows);
      setOnlyWithBalance(false);
      await check(rows, balanceDate, false);
    } catch (err) {
      setPreview(null);
      setProblem(err.response ? apiError(err, "Unable to check these files.") : err.message);
    } finally {
      setBusy("");
    }
    return undefined;
  };

  // Check again when the date or the choice of customers changes.
  const recheck = async (date, only) => {
    setBalanceDate(date);
    setOnlyWithBalance(only);
    if (!data) return;
    setBusy("read");
    setProblem("");
    try {
      await check(data, date, only);
    } catch (err) {
      setProblem(apiError(err, "Unable to check these files."));
    } finally {
      setBusy("");
    }
  };

  const finish = (response) => {
    setDone(response.data);
    setPreview(null);
    setData(null);
    setMastersFile(null);
    setBalancesFile(null);
    setDayBookFile(null);
    loadHistory();
  };

  const runImport = async () => {
    setBusy("import");
    setProblem("");
    try {
      const response = await saveSafely("tally", {
        path: "/imports/tally",
        label: `Tally import: ${data.company || "customers"}`,
        body: body(),
      });
      finish(response.data);
    } catch (err) {
      setProblem(saveError(err, "Unable to import. Nothing was saved."));
    } finally {
      setBusy("");
    }
  };

  const undo = async (item) => {
    if (
      !window.confirm(
        `Undo the import of ${item.customers_added} customers and ${item.balances_added} opening balances from ${item.company_name || "Tally"}? They will be removed from Balnex.`,
      )
    ) {
      return;
    }
    setBusy(`undo-${item.id}`);
    setHistoryError("");
    try {
      await api.post(`/imports/tally/${item.id}/undo`);
      setDone(null);
      await loadHistory();
    } catch (err) {
      setHistoryError(apiError(err, "Unable to undo this import."));
    } finally {
      setBusy("");
    }
  };

  const reset = () => {
    setPreview(null);
    setData(null);
    setProblem("");
  };

  return (
    <div className="space-y-6">
      <PendingSave kind="tally" onSaved={(response) => finish(response.data)} />

      {done && (
        <Message tone="success">
          <p className="font-semibold">{done.message}</p>
          <p className="mt-1">
            Opening balances: {formatMoney(done.data?.balance_total)}.
            {done.data?.phone_missing
              ? ` ${done.data.phone_missing} customers need a phone number.`
              : ""}{" "}
            <Link to="/customers" className="font-semibold underline">
              Customers
            </Link>{" "}
            ·{" "}
            <Link to="/dues" className="font-semibold underline">
              Customer dues
            </Link>
          </p>
        </Message>
      )}

      {!preview && (
        <>
          <div className="rounded-xl bg-slate-50 p-4 text-xs leading-6 text-slate-600">
            <p className="text-sm font-semibold text-slate-800">
              Export from Tally.ERP 9
            </p>
            <ol className="mt-1 list-decimal pl-5">
              <li>
                <b>Masters:</b> Display → List of Accounts → Alt+E → Type of
                Masters: All Masters, Format: XML (Data Interchange).
              </li>
              <li>
                <b>Balances:</b> Display → Account Books → Group Summary →
                Sundry Debtors → Alt+E → Format: XML (Data Interchange).
              </li>
              <li>
                <b>Day Book (optional):</b> Display → Day Book → F12: Format
                Detailed, Show Inventory Details: Yes → Alt+F2: from the start
                of the year → Alt+E → Format: XML (Data Interchange).
              </li>
            </ol>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <FileBox
              label="Masters (Master.xml)"
              hint="Needed. Your customers come from Sundry Debtors."
              file={mastersFile}
              onFile={setMastersFile}
            />
            <FileBox
              label="Customer balances (optional)"
              hint="The Sundry Debtors group summary. Adds what each customer owes."
              file={balancesFile}
              onFile={setBalancesFile}
            />
            <FileBox
              label="Day Book (optional)"
              hint="Shows the bills and items behind each balance. Read on this computer, not uploaded."
              file={dayBookFile}
              onFile={setDayBookFile}
            />
          </div>

          {problem && <Message>{problem}</Message>}

          <div className="flex justify-end">
            <button
              type="button"
              className={darkButton}
              onClick={readFiles}
              disabled={Boolean(busy)}
            >
              {busy === "read" && <Loader2 size={16} className="animate-spin" />}
              Check files
            </button>
          </div>
        </>
      )}

      {preview && data && (
        <div className="space-y-5">
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-4">
            <Row label="Tally company" value={preview.company_name || "—"} />
            <Row
              label="New customers"
              value={`${preview.customers_to_add}${
                preview.phone_missing
                  ? ` (${preview.phone_missing} without a phone: "Phone needed")`
                  : ""
              }`}
            />
            <Row
              label="Already in Balnex (skipped)"
              value={preview.already_in_balnex.length}
            />
            <Row
              label="Opening balances"
              value={
                data.hasBalances
                  ? `${preview.balances.count} customers · ${formatMoney(preview.balances.total)}`
                  : "No balances file"
              }
            />
            {data.hasBalances && (
              <Row
                label="Bills behind the balances"
                value={
                  data.dayBook
                    ? `${data.explained} customers · Day Book ${formatDay(data.dayBook.from)} to ${formatDay(data.dayBook.to)}, ${data.dayBook.bills} bills`
                    : "No Day Book: balances show only the date"
                }
              />
            )}
            {preview.skipped_balances.count > 0 && (
              <Row
                label="Balances of skipped customers"
                value={`${preview.skipped_balances.count} · ${formatMoney(preview.skipped_balances.total)} (not added)`}
                tone="text-amber-700"
              />
            )}
            {preview.plan.limit !== null && (
              <Row
                label="Customers on your plan"
                value={`${preview.plan.used} used of ${preview.plan.limit}`}
                tone={preview.fits ? "" : "text-rose-700"}
              />
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label
                htmlFor="tally-balance-date"
                className="text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Date for the opening balances
              </label>
              <input
                id="tally-balance-date"
                type="date"
                value={balanceDate}
                max={indiaToday()}
                onChange={(event) =>
                  event.target.value && recheck(event.target.value, onlyWithBalance)
                }
                className={inputClass}
              />
              <p className="text-xs text-slate-400">
                Use the date your Tally balances are up to.
              </p>
            </div>
            {(!preview.fits || onlyWithBalance) && data.hasBalances && (
              <label className="flex items-start gap-3 self-center rounded-xl border border-slate-200 p-3">
                <input
                  type="checkbox"
                  checked={onlyWithBalance}
                  onChange={(event) => recheck(balanceDate, event.target.checked)}
                  className="mt-0.5 h-4 w-4"
                />
                <span className="text-sm text-slate-700">
                  Only import the {preview.customers_with_balance} customers who
                  owe money
                </span>
              </label>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Not imported
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
              {preview.advances.count > 0 && (
                <li>
                  {preview.advances.count} customers paid ahead (
                  {formatMoney(preview.advances.total)}). Balnex has no
                  customer credit yet, so take these off by hand.
                </li>
              )}
              {data.suppliers > 0 && <li>{data.suppliers} suppliers (Sundry Creditors)</li>}
              {data.otherLedgers > 0 && (
                <li>{data.otherLedgers} other ledgers, such as expenses and bank</li>
              )}
              {data.unmatched.length > 0 && (
                <li>
                  {data.unmatched.length} balances that don&apos;t match a
                  customer, usually groups inside Sundry Debtors
                </li>
              )}
              <li>Sales, receipts and other Tally entries</li>
            </ul>
            <Names
              title="Customers who paid ahead"
              names={preview.advances.list.map(
                (row) => `${row.name}: ${formatMoney(row.amount)}`,
              )}
            />
            <Names title="Already in Balnex" names={preview.already_in_balnex} />
            <Names
              title="Balances not matching a customer"
              names={data.unmatched.map(
                (row) => `${row.name}: ${formatMoney(row.owes || row.advance)}`,
              )}
            />
          </div>

          {preview.earlier_imports?.length > 0 && (
            <Message>
              This Tally company was already imported on{" "}
              {formatDay(preview.earlier_imports[0].created_at)}. Customers
              already in Balnex are skipped, so nothing is added twice.
            </Message>
          )}
          {!preview.fits && (
            <Message>
              Your plan has room for {preview.plan.room} more customers, but
              this import has {preview.customers_to_add}.
            </Message>
          )}
          {problem && <Message>{problem}</Message>}

          <div className="flex flex-wrap justify-end gap-3">
            <button
              type="button"
              className={lightButton}
              onClick={reset}
              disabled={Boolean(busy)}
            >
              Back
            </button>
            <button
              type="button"
              className={darkButton}
              onClick={runImport}
              disabled={
                Boolean(busy) || !preview.fits || preview.customers_to_add === 0
              }
            >
              {busy === "import" && <Loader2 size={16} className="animate-spin" />}
              Import {preview.customers_to_add} customers
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3 border-t border-slate-100 pt-5">
        <p className="text-sm font-bold text-slate-900">Import history</p>
        {historyError && <Message>{historyError}</Message>}
        {!history && !historyError && (
          <p className="text-sm text-slate-500">Loading...</p>
        )}
        {history?.length === 0 && (
          <p className="text-sm text-slate-500">No imports yet.</p>
        )}
        {history?.map((item) => (
          <div
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
          >
            <div className="text-sm">
              <p className="font-semibold text-slate-900">
                {item.company_name || "Tally"}
              </p>
              <p className="text-xs text-slate-500">
                {formatDay(item.created_at)} · {item.customers_added} customers ·{" "}
                {item.balances_added} balances · {formatMoney(item.balance_total)}
                {item.status === "UNDONE" && " · Undone"}
              </p>
            </div>
            {item.status === "IMPORTED" && (
              <button
                type="button"
                className={lightButton}
                onClick={() => undo(item)}
                disabled={Boolean(busy)}
              >
                {busy === `undo-${item.id}` ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <RotateCcw size={16} />
                )}
                Undo import
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
