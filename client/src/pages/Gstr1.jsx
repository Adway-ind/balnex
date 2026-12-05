import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, LoaderCircle, RefreshCw } from "lucide-react";
import api from "../services/api";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
} from "../components/ui";
import { apiError, indiaToday } from "../lib/shop";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n) => String(n).padStart(2, "0");

/** The last 12 months, newest first, as { value: YYYY-MM, label }. */
function monthOptions(today) {
  const [year, month] = today.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const index = year * 12 + (month - 1) - i;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    return { value: `${y}-${pad(m)}`, label: `${MONTHS[m - 1]} ${y}` };
  });
}

/** GST quarters (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar) for the last 6 quarters. */
function quarterOptions(today) {
  const [year, month] = today.split("-").map(Number);
  const startMonth = [1, 4, 7, 10].filter((m) => m <= month).pop();
  return Array.from({ length: 6 }, (_, i) => {
    const index = year * 12 + (startMonth - 1) - i * 3;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    const end = m + 2;
    return {
      value: `${y}-${pad(m)}`,
      label: `${MONTHS[m - 1]}–${MONTHS[end - 1]} ${y}`,
    };
  });
}

// GST amounts always show paise, so they can be checked against the portal.
const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function Amount({ value }) {
  return <span className="tabular-nums">{rupees.format(Number(value) || 0)}</span>;
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function Gstr1() {
  const today = indiaToday();
  const months = useMemo(() => monthOptions(today), [today]);
  const quarters = useMemo(() => quarterOptions(today), [today]);
  const [kind, setKind] = useState("month");
  // Default to the last full month and quarter, which are the ones filed.
  const [month, setMonth] = useState(months[1].value);
  const [quarter, setQuarter] = useState(quarters[1].value);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const params = useMemo(
    () =>
      kind === "month"
        ? { month, months: 1 }
        : { month: quarter, months: 3 },
    [kind, month, quarter],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/reports/gstr1", { params });
      setReport(data.data);
    } catch (err) {
      setReport(null);
      setError(apiError(err, "Unable to load the GSTR-1 report."));
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    load();
  }, [load]);

  const download = async () => {
    setDownloading(true);
    setError("");
    try {
      const response = await api.get("/reports/gstr1/excel", {
        params,
        responseType: "blob",
      });
      const name =
        response.headers?.["content-disposition"]?.match(/filename="([^"]+)"/)?.[1] ||
        `GSTR-1-${params.month}.xlsx`;
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) {
      setError(apiError(err, "Unable to download the Excel file."));
    } finally {
      setDownloading(false);
    }
  };

  const s = report?.sections;
  const rows = s
    ? [
        ["4A", "B2B – customers with a GSTIN", count(s.b2b.invoices, "bill", "bills"), s.b2b],
        ["5", "B2C large – other state, over ₹1,00,000", count(s.b2cl.invoices, "bill", "bills"), s.b2cl],
        ["7", "B2C others", count(s.b2cs.rows.length, "row", "rows"), s.b2cs],
        ["12", "HSN summary – B2B", count(s.hsn_b2b.rows.length, "code", "codes"), s.hsn_b2b],
        ["12", "HSN summary – B2C", count(s.hsn_b2c.rows.length, "code", "codes"), s.hsn_b2c],
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="GSTR-1 report"
        description="Your sales in the tables the GST portal asks for. Download it for the GST offline tool or your accountant."
      >
        <Button variant="secondary" onClick={load} disabled={loading} aria-label="Refresh">
          <RefreshCw size={16} />
        </Button>
        <Button
          onClick={download}
          disabled={downloading || loading || !report?.eligible}
        >
          {downloading ? (
            <LoaderCircle size={16} className="animate-spin" />
          ) : (
            <Download size={16} />
          )}
          Download Excel
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-end gap-3">
        <div role="tablist" aria-label="Period" className="flex gap-2">
          {[
            ["month", "Month"],
            ["quarter", "Quarter"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={kind === value}
              onClick={() => setKind(value)}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${
                kind === value
                  ? "bg-brand-700 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="text-sm font-semibold text-slate-700">
          <span className="sr-only">{kind === "month" ? "Month" : "Quarter"}</span>
          <select
            value={kind === "month" ? month : quarter}
            onChange={(event) =>
              kind === "month"
                ? setMonth(event.target.value)
                : setQuarter(event.target.value)
            }
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm"
          >
            {(kind === "month" ? months : quarters).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && <ErrorMessage onRetry={load}>{error}</ErrorMessage>}
      {loading && !report && <p className="text-sm text-slate-600">Loading...</p>}

      {report && !report.eligible && (
        <Panel>
          <EmptyState title="GSTR-1 is for shops with a regular GST registration">
            Composition shops file CMP-08 and GSTR-4 instead. If your shop has
            a regular registration, save your GSTIN in Settings.
          </EmptyState>
        </Panel>
      )}

      {report?.eligible && (
        <>
          {report.warnings.length > 0 && (
            <section
              role="alert"
              className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle size={18} /> Check these before you file
              </p>
              <ul className="space-y-2">
                {report.warnings.map((warning) => (
                  <li key={warning.code}>
                    {warning.message}
                    {warning.invoices.length > 0 && (
                      <span className="block text-amber-800">
                        Bills: {warning.invoices.slice(0, 20).join(", ")}
                        {warning.invoices.length > 20 &&
                          ` and ${warning.invoices.length - 20} more`}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              ["Bills", report.bills, false],
              ["Taxable value", report.totals.taxable, true],
              ["IGST", report.totals.igst, true],
              ["CGST", report.totals.cgst, true],
              ["SGST", report.totals.sgst, true],
            ].map(([label, value, money]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {label}
                </p>
                <p className="mt-1 text-xl font-bold text-slate-950">
                  {money ? <Amount value={value} /> : value}
                </p>
              </div>
            ))}
          </div>

          <Panel
            title={`GSTR-1 for ${report.period.label}`}
            description={`GSTIN ${report.shop.gstin}. Taxable value and GST don't include exempt, nil-rated or non-GST items.`}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Table</th>
                    <th className="px-3 py-3">Section</th>
                    <th className="px-3 py-3">Count</th>
                    <th className="px-3 py-3 text-right">Taxable</th>
                    <th className="px-3 py-3 text-right">IGST</th>
                    <th className="px-3 py-3 text-right">CGST</th>
                    <th className="px-5 py-3 text-right">SGST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map(([table, name, count, part]) => (
                    <tr key={name}>
                      <td className="px-5 py-3 font-semibold">{table}</td>
                      <td className="px-3 py-3">{name}</td>
                      <td className="px-3 py-3 text-slate-600">{count}</td>
                      <td className="px-3 py-3 text-right"><Amount value={part.taxable} /></td>
                      <td className="px-3 py-3 text-right"><Amount value={part.igst} /></td>
                      <td className="px-3 py-3 text-right"><Amount value={part.cgst} /></td>
                      <td className="px-5 py-3 text-right"><Amount value={part.sgst} /></td>
                    </tr>
                  ))}
                  <tr>
                    <td className="px-5 py-3 font-semibold">8</td>
                    <td className="px-3 py-3">Nil-rated, exempt and non-GST</td>
                    <td className="px-3 py-3 text-slate-600" colSpan={5}>
                      Nil-rated <Amount value={s.exempt.nil} /> · Exempt{" "}
                      <Amount value={s.exempt.exempt} /> · Non-GST{" "}
                      <Amount value={s.exempt.non_gst} />
                    </td>
                  </tr>
                  <tr>
                    <td className="px-5 py-3 font-semibold">9B</td>
                    <td className="px-3 py-3">Credit notes</td>
                    <td className="px-3 py-3 text-slate-600" colSpan={5}>
                      Not in Balnex yet
                    </td>
                  </tr>
                  <tr>
                    <td className="px-5 py-3 font-semibold">13</td>
                    <td className="px-3 py-3">Documents issued</td>
                    <td className="px-3 py-3 text-slate-600" colSpan={5}>
                      {s.docs.rows.length
                        ? s.docs.rows
                            .map((row) => `${row.from} to ${row.to}`)
                            .join("; ")
                        : "None"}{" "}
                      · {count(s.docs.total, "bill", "bills")}, {s.docs.cancelled} cancelled
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Panel>

          {s.b2b.rows.length > 0 && (
            <Panel title="B2B bills" description="Each bill, split by GST rate.">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Bill</th>
                      <th className="px-3 py-3">Customer</th>
                      <th className="px-3 py-3">GSTIN</th>
                      <th className="px-3 py-3 text-right">Rate</th>
                      <th className="px-3 py-3 text-right">Taxable</th>
                      <th className="px-5 py-3 text-right">Bill value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {s.b2b.rows.map((row) => (
                      <tr key={`${row.invoice_number}-${row.rate}`}>
                        <td className="px-5 py-3 font-semibold">{row.invoice_number}</td>
                        <td className="px-3 py-3">{row.name}</td>
                        <td className="px-3 py-3 font-mono text-xs">{row.gstin}</td>
                        <td className="px-3 py-3 text-right">{row.rate}%</td>
                        <td className="px-3 py-3 text-right"><Amount value={row.taxable} /></td>
                        <td className="px-5 py-3 text-right"><Amount value={row.value} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          <p className="text-sm text-slate-600">
            Amounts come from the GST saved on each bill. Cancelled bills are
            left out but counted in table 13. Balnex doesn&apos;t file the
            return: check the report, or have your accountant check it, before
            you file.
          </p>
        </>
      )}
    </div>
  );
}
