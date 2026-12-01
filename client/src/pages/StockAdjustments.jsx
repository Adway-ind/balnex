import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Boxes, CheckCircle2,
  ClipboardList, History, Package, RefreshCw, ChevronRight, Minus, Plus,
} from "lucide-react";
import api from "../services/api";
import PendingSave from "../components/PendingSave";
import { saveSafely } from "../lib/safeSave";

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50";

const tabs = [
  { label: "Overview", to: "/stock", icon: Boxes },
  { label: "Products", to: "/stock/products", icon: Package },
  { label: "Stock In", to: "/stock/in", icon: ArrowDownToLine },
  { label: "Stock Out", to: "/stock/out", icon: ArrowUpFromLine },
  { label: "Adjustments", to: "/stock/adjustments", icon: ClipboardList },
  { label: "History", to: "/stock/history", icon: History },
];

const reasons = [
  "Physical stock count",
  "Opening balance correction",
  "Damaged or missing stock",
  "Data entry correction",
  "Other",
];

export default function StockAdjustments() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [result, setResult] = useState(null);

  const [productId, setProductId] = useState("");
  const [actualQuantity, setActualQuantity] = useState("");
  const [reason, setReason] = useState("Physical stock count");
  const [customReason, setCustomReason] = useState("");
  const [notes, setNotes] = useState("");

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/stock/products", {
        params: { page: 1, limit: 100, include_inactive: "false" },
      });
      if (!response.data?.success || !Array.isArray(response.data?.data)) {
        throw new Error(response.data?.message || "Unexpected products API response.");
      }
      setProducts(response.data.data);
    } catch (err) {
      console.error("Stock adjustment products load error:", err);
      setError(err.response?.data?.message || err.message || "Could not load products.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const product = useMemo(
    () => products.find((item) => String(item.id) === String(productId)),
    [products, productId],
  );

  const systemQuantity = Number(product?.stock_quantity || 0);
  const actual = actualQuantity === "" ? NaN : Number(actualQuantity);
  const difference = Number.isFinite(actual) ? actual - systemQuantity : null;
  const validActual = Number.isFinite(actual) && actual >= 0 && actual <= 999999999999.999;
  const unchanged = validActual && Math.abs(difference) < 0.0005;
  const finalReason = reason === "Other" ? customReason.trim() : reason;

  const reset = () => {
    setProductId("");
    setActualQuantity("");
    setReason("Physical stock count");
    setCustomReason("");
    setNotes("");
    setError("");
    setSuccess("");
    setResult(null);
  };

  // Clear the form, so the same change can't be saved again.
  const finishCheck = async () => {
    reset();
    await loadProducts();
    setSuccess("The earlier stock change is saved.");
  };

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    setResult(null);

    if (!product) return setError("Select a product.");
    if (!validActual) return setError("Enter a valid actual quantity. It cannot be negative.");
    if (!finalReason) return setError("Provide an adjustment reason.");
    if (unchanged) return setError("The actual quantity matches the system quantity. No adjustment is needed.");

    setSaving(true);
    try {
      const response = await saveSafely("stock", {
        path: "/stock/adjustments",
        label: `Stock correction: ${product.name} to ${actualQuantity}`,
        body: {
          items: [{
            product_id: Number(productId),
            actual_quantity: actualQuantity,
          }],
          reason: finalReason,
          notes: notes.trim() || null,
        },
      });

      if (!response.data?.success) {
        throw new Error(response.data?.message || "Stock adjustment failed.");
      }

      setResult(response.data.data || null);
      setSuccess(response.data.message || "Stock adjustment saved.");
      setActualQuantity("");
      setNotes("");
      await loadProducts();
    } catch (err) {
      console.error("Stock adjustment submit error:", err);
      setError(err.response?.data?.message || err.message || "Could not save stock adjustment.");
    } finally {
      setSaving(false);
    }
  };

  const adjustmentItem = result?.items?.[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">Stock Management</h1>
          <p className="mt-1 text-sm text-slate-500">Reconcile system stock with your physical count.</p>
        </div>
        <button type="button" onClick={loadProducts} disabled={loading} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60">
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {tabs.map(({ label, to, icon: Icon }) => (
          <Link key={to} to={to} className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${to === "/stock/adjustments" ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"}`}>
            <Icon size={15} /> {label}
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.8fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Physical Stock Adjustment</h2>
            <p className="mt-1 text-xs text-slate-500">Enter the quantity you physically counted. Balnex calculates the difference.</p>
          </div>

          <form onSubmit={submit} className="space-y-5 p-5">
            <PendingSave kind="stock" onSaved={finishCheck} />
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                <AlertTriangle size={17} className="mt-0.5 shrink-0" /> <span>{error}</span>
              </div>
            )}
            {success && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{success}</p>
                  {result && (
                    <p className="mt-1 text-xs leading-5">
                      Adjustment: {result.adjustment_number} · {adjustmentItem?.difference > 0 ? "Added" : "Removed"} {Math.abs(Number(adjustmentItem?.difference || 0)).toLocaleString("en-IN")} · New stock: {Number(adjustmentItem?.actual_quantity || 0).toLocaleString("en-IN")}
                    </p>
                  )}
                </div>
              </div>
            )}

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600">Product *</span>
              <select required value={productId} onChange={(event) => { setProductId(event.target.value); setActualQuantity(""); setError(""); setSuccess(""); setResult(null); }} className={inputClass} disabled={loading}>
                <option value="">{loading ? "Loading products..." : "Select a product"}</option>
                {products.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ""} · Current: {Number(item.stock_quantity || 0)} {item.unit}</option>
                ))}
              </select>
            </label>

            {product && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-medium text-slate-500">System Quantity</p>
                    <p className="mt-1 text-xl font-bold text-slate-900">{systemQuantity.toLocaleString("en-IN")} <span className="text-xs font-medium text-slate-500">{product.unit}</span></p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-medium text-slate-500">Actual Quantity</p>
                    <p className="mt-1 text-xl font-bold text-slate-900">{validActual ? actual.toLocaleString("en-IN") : "—"} <span className="text-xs font-medium text-slate-500">{product.unit}</span></p>
                  </div>
                  <div className={`rounded-xl border p-3 ${difference > 0 ? "border-emerald-200 bg-emerald-50" : difference < 0 ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-slate-50"}`}>
                    <p className="text-xs font-medium text-slate-500">Difference</p>
                    <p className={`mt-1 flex items-center gap-1 text-xl font-bold ${difference > 0 ? "text-emerald-700" : difference < 0 ? "text-rose-700" : "text-slate-500"}`}>
                      {difference > 0 ? <Plus size={16} /> : difference < 0 ? <Minus size={16} /> : null}
                      {validActual ? `${Math.abs(difference).toLocaleString("en-IN")} ${product.unit}` : "—"}
                    </p>
                    <p className="text-xs text-slate-500">{difference > 0 ? "Stock increase" : difference < 0 ? "Stock decrease" : "No change"}</p>
                  </div>
                </div>

                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-600">Actual Counted Quantity *</span>
                  <input required type="number" min="0" max="999999999999.999" step="0.001" value={actualQuantity} onChange={(event) => setActualQuantity(event.target.value)} className={inputClass} placeholder={`Enter physical count in ${product.unit}`} />
                  <span className="mt-1 block text-xs text-slate-400">Enter the total quantity physically available, not the difference.</span>
                </label>
              </>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Adjustment Reason *</span>
                <select required value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass}>
                  {reasons.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              {reason === "Other" && (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-600">Specify Reason *</span>
                  <input required maxLength={500} value={customReason} onChange={(event) => setCustomReason(event.target.value)} className={inputClass} placeholder="Enter adjustment reason" />
                </label>
              )}
              <label className="block sm:col-span-2">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Notes</span>
                <textarea rows={3} maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} className={inputClass} placeholder="Optional details about this stock count..." />
              </label>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
              <p className="font-semibold">Important</p>
              <p className="mt-1">Saving an adjustment replaces the system quantity with the actual counted quantity. It creates an adjustment document and a stock movement when the quantity changes. Average purchase cost is preserved.</p>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
              <button type="button" onClick={reset} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Clear</button>
              <button type="submit" disabled={saving || loading || !product || !validActual || unchanged || !finalReason} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">
                {saving && <RefreshCw size={15} className="animate-spin" />}
                {saving ? "Saving..." : "Save Adjustment"}
              </button>
            </div>
          </form>
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-blue-600"><ClipboardList size={18} /></div>
              <h3 className="font-semibold text-slate-900">How adjustments work</h3>
            </div>
            <ol className="mt-4 space-y-3 text-xs leading-5 text-slate-600">
              <li className="flex gap-2"><span className="font-bold text-blue-600">1.</span>Choose the product you physically counted.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">2.</span>Enter the actual total quantity found.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">3.</span>Balnex calculates the difference against system stock.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">4.</span>Save to record the adjustment and update the stock balance.</li>
            </ol>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-semibold text-slate-800">Example</p>
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between text-slate-500"><span>System stock</span><span className="font-semibold text-slate-800">20 pcs</span></div>
              <div className="flex justify-between text-slate-500"><span>Physical count</span><span className="font-semibold text-slate-800">17 pcs</span></div>
              <div className="flex justify-between border-t border-slate-100 pt-2"><span className="font-semibold text-slate-700">Adjustment</span><span className="font-bold text-rose-700">−3 pcs</span></div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><History size={16} className="text-slate-500" /> Adjustment history</div>
            <p className="mt-1 text-xs text-slate-500">Every adjustment is recorded with its reason and document number.</p>
            <Link to="/stock/history" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700">View history <ChevronRight size={14} /></Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
