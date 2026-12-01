import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  ClipboardList,
  History,
  Package,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  ShoppingCart,
  SlidersHorizontal,
  X,
} from "lucide-react";
import api from "../services/api";

const tabs = [
  { label: "Overview", to: "/stock", icon: Boxes },
  { label: "Products", to: "/stock/products", icon: Package },
  { label: "Stock In", to: "/stock/in", icon: ArrowDownToLine },
  { label: "Stock Out", to: "/stock/out", icon: ArrowUpFromLine },
  { label: "Adjustments", to: "/stock/adjustments", icon: ClipboardList },
  { label: "History", to: "/stock/history", icon: History },
];

const movementTypes = [
  { value: "", label: "All movements" },
  { value: "OPENING", label: "Opening stock" },
  { value: "STOCK_IN", label: "Stock In" },
  { value: "STOCK_OUT", label: "Stock Out" },
  { value: "SALE", label: "Sale" },
  { value: "SALE_REVERSAL", label: "Sale reversal" },
  { value: "SALE_RETURN", label: "Sales return" },
  { value: "ADJUSTMENT_IN", label: "Adjustment increase" },
  { value: "ADJUSTMENT_OUT", label: "Adjustment decrease" },
];

const movementMeta = {
  OPENING: { label: "Opening stock", tone: "blue", icon: Package, direction: "in" },
  STOCK_IN: { label: "Stock In", tone: "emerald", icon: ArrowDownToLine, direction: "in" },
  STOCK_OUT: { label: "Stock Out", tone: "amber", icon: ArrowUpFromLine, direction: "out" },
  SALE: { label: "Sale", tone: "rose", icon: ShoppingCart, direction: "out" },
  SALE_REVERSAL: { label: "Sale reversal", tone: "emerald", icon: RotateCcw, direction: "in" },
  SALE_RETURN: { label: "Sales return", tone: "emerald", icon: RotateCcw, direction: "in" },
  ADJUSTMENT_IN: { label: "Adjustment (+)", tone: "emerald", icon: SlidersHorizontal, direction: "in" },
  ADJUSTMENT_OUT: { label: "Adjustment (-)", tone: "amber", icon: SlidersHorizontal, direction: "out" },
};

const badgeTone = {
  blue: "bg-blue-50 text-blue-700 ring-blue-200",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  amber: "bg-amber-50 text-amber-700 ring-amber-200",
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
};

const money = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
  }).format(number);
};

const quantity = (value) => {
  const number = Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString("en-IN", { maximumFractionDigits: 3 })
    : "—";
};

const dateTime = (value) => {
  if (!value) return "—";
  const parsed = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(parsed.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(parsed);
};

export default function StockHistory() {
  const [rows, setRows] = useState([]);
  const [products, setProducts] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, pages: 0 });
  const [productId, setProductId] = useState("");
  const [movementType, setMovementType] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [productsLoading, setProductsLoading] = useState(true);
  const [error, setError] = useState("");

  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    try {
      const response = await api.get("/stock/products", {
        params: { page: 1, limit: 100, include_inactive: "true" },
      });
      if (!response.data?.success || !Array.isArray(response.data?.data)) {
        throw new Error(response.data?.message || "Unexpected products API response.");
      }
      setProducts(response.data.data);
    } catch (err) {
      console.error("Stock history product filter load error:", err);
      // History itself remains usable if the optional filter list fails.
    } finally {
      setProductsLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = { page, limit: 25 };
      if (productId) params.product_id = productId;
      if (movementType) params.movement_type = movementType;
      const response = await api.get("/stock/movements", { params });
      if (!response.data?.success || !Array.isArray(response.data?.data)) {
        throw new Error(response.data?.message || "Unexpected stock history API response.");
      }
      setRows(response.data.data);
      setPagination(response.data.pagination || { page, limit: 25, total: response.data.data.length, pages: 1 });
    } catch (err) {
      console.error("Stock history load error:", err);
      setError(err.response?.data?.message || err.message || "Could not load stock history.");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [page, productId, movementType]);

  useEffect(() => { loadProducts(); }, [loadProducts]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const totalLabel = useMemo(
    () => Number(pagination.total || 0).toLocaleString("en-IN"),
    [pagination.total],
  );

  const clearFilters = () => {
    setProductId("");
    setMovementType("");
    setPage(1);
  };

  const pageCount = Math.max(1, Number(pagination.pages || 0));
  const currentPage = Number(pagination.page || page);
  const hasFilters = Boolean(productId || movementType);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">Stock Management</h1>
          <p className="mt-1 text-sm text-slate-500">A complete ledger of stock movements across your business.</p>
        </div>
        <button type="button" onClick={loadHistory} disabled={loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60">
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {tabs.map(({ label, to, icon: Icon }) => (
          <Link key={to} to={to}
            className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${
              to === "/stock/history" ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
            }`}>
            <Icon size={15} /> {label}
          </Link>
        ))}
      </nav>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-slate-900">Movement Ledger</h2>
            <p className="mt-1 text-xs text-slate-500">{totalLabel} movement records found</p>
          </div>
          {hasFilters && (
            <button type="button" onClick={clearFilters}
              className="inline-flex items-center gap-1 self-start text-xs font-semibold text-blue-700 hover:text-blue-800">
              <X size={14} /> Clear filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">Filter by product</span>
            <select value={productId} disabled={productsLoading}
              onChange={(event) => { setProductId(event.target.value); setPage(1); }}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50">
              <option value="">{productsLoading ? "Loading products..." : "All products"}</option>
              {products.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}{item.sku ? ` · ${item.sku}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">Filter by movement</span>
            <select value={movementType}
              onChange={(event) => { setMovementType(event.target.value); setPage(1); }}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50">
              {movementTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          {error}
          <button type="button" onClick={loadHistory} className="ml-2 font-semibold underline">Try again</button>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-semibold text-slate-900">Stock Transactions</h2>
            <p className="mt-1 text-xs text-slate-500">Newest movements appear first.</p>
          </div>
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
            Page {currentPage} of {pageCount}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 px-5 py-16 text-sm text-slate-500">
            <RefreshCw size={16} className="animate-spin" /> Loading stock history...
          </div>
        ) : rows.length === 0 ? (
          <div className="px-5 py-16 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <History size={22} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">No stock movements found</h3>
            <p className="mt-1 text-xs text-slate-500">
              {hasFilters ? "Try changing or clearing the filters." : "Stock transactions will appear here when stock changes are recorded."}
            </p>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[1050px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Date & time</th>
                    <th className="px-5 py-3 font-semibold">Product</th>
                    <th className="px-5 py-3 font-semibold">Movement</th>
                    <th className="px-5 py-3 text-right font-semibold">Change</th>
                    <th className="px-5 py-3 text-right font-semibold">Before</th>
                    <th className="px-5 py-3 text-right font-semibold">After</th>
                    <th className="px-5 py-3 text-right font-semibold">Unit cost</th>
                    <th className="px-5 py-3 text-right font-semibold">Total cost</th>
                    <th className="px-5 py-3 font-semibold">Reason / notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => {
                    const meta = movementMeta[row.movement_type] || { label: row.movement_type || "Movement", tone: "blue", icon: History, direction: "in" };
                    const Icon = meta.icon;
                    const incoming = meta.direction === "in";
                    return (
                      <tr key={row.id} className="align-top hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-5 py-4 text-xs text-slate-500">{dateTime(row.created_at)}</td>
                        <td className="px-5 py-4">
                          <p className="font-semibold text-slate-800">{row.product_name || "Product"}</p>
                          <p className="mt-0.5 text-xs text-slate-400">{row.sku || "No SKU"} · ID #{row.product_id}</p>
                        </td>
                        <td className="px-5 py-4">
                          <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${badgeTone[meta.tone]}`}>
                            <Icon size={12} /> {meta.label}
                          </span>
                        </td>
                        <td className={`whitespace-nowrap px-5 py-4 text-right font-semibold ${incoming ? "text-emerald-700" : "text-rose-700"}`}>
                          {incoming ? "+" : "−"}{quantity(row.quantity)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-4 text-right text-slate-600">{quantity(row.quantity_before)}</td>
                        <td className="whitespace-nowrap px-5 py-4 text-right font-semibold text-slate-800">{quantity(row.quantity_after)}</td>
                        <td className="whitespace-nowrap px-5 py-4 text-right text-slate-600">{money(row.unit_cost)}</td>
                        <td className="whitespace-nowrap px-5 py-4 text-right text-slate-600">{money(row.total_cost)}</td>
                        <td className="max-w-[220px] px-5 py-4">
                          <p className="break-words text-xs font-medium text-slate-700">{row.reason || "—"}</p>
                          {row.notes && <p className="mt-1 break-words text-xs leading-4 text-slate-400">{row.notes}</p>}
                          {row.source_document_id && <p className="mt-1 text-xs text-slate-400">Source #{row.source_document_id}</p>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-slate-100 lg:hidden">
              {rows.map((row) => {
                const meta = movementMeta[row.movement_type] || { label: row.movement_type || "Movement", tone: "blue", icon: History, direction: "in" };
                const Icon = meta.icon;
                const incoming = meta.direction === "in";
                return (
                  <article key={row.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{row.product_name || "Product"}</p>
                        <p className="mt-0.5 text-xs text-slate-400">{row.sku || "No SKU"}</p>
                      </div>
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold ring-1 ring-inset ${badgeTone[meta.tone]}`}>
                        <Icon size={11} /> {meta.label}
                      </span>
                    </div>
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Quantity change</p>
                        <p className={`mt-0.5 text-lg font-bold ${incoming ? "text-emerald-700" : "text-rose-700"}`}>
                          {incoming ? "+" : "−"}{quantity(row.quantity)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Stock after</p>
                        <p className="mt-0.5 text-sm font-bold text-slate-800">{quantity(row.quantity_after)}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs">
                      <div><p className="text-slate-400">Before</p><p className="mt-0.5 font-semibold text-slate-700">{quantity(row.quantity_before)}</p></div>
                      <div><p className="text-slate-400">Unit cost</p><p className="mt-0.5 font-semibold text-slate-700">{money(row.unit_cost)}</p></div>
                      <div><p className="text-slate-400">Total cost</p><p className="mt-0.5 font-semibold text-slate-700">{money(row.total_cost)}</p></div>
                      <div><p className="text-slate-400">Date</p><p className="mt-0.5 font-semibold text-slate-700">{dateTime(row.created_at)}</p></div>
                    </div>
                    {(row.reason || row.notes) && (
                      <div className="text-xs">
                        {row.reason && <p className="font-medium text-slate-700">{row.reason}</p>}
                        {row.notes && <p className="mt-1 whitespace-pre-wrap text-slate-500">{row.notes}</p>}
                      </div>
                    )}
                    {row.source_document_id && <p className="text-xs text-slate-400">Source #{row.source_document_id}</p>}
                  </article>
                );
              })}
            </div>
          </>
        )}

        <div className="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <p className="text-xs text-slate-500">
            Showing {rows.length ? ((currentPage - 1) * Number(pagination.limit || 25)) + 1 : 0}
            {"–"}{((currentPage - 1) * Number(pagination.limit || 25)) + rows.length} of {totalLabel}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" disabled={loading || currentPage <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
              <ChevronLeft size={14} /> Previous
            </button>
            <span className="min-w-16 text-center text-xs font-semibold tabular-nums text-slate-600">
              {currentPage} / {pageCount}
            </span>
            <button type="button" disabled={loading || currentPage >= pageCount || !pagination.total}
              onClick={() => setPage((value) => value + 1)}
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
