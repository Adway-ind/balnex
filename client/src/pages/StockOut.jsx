import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  History,
  Package,
  RefreshCw,
  XCircle,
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
  "Damaged",
  "Lost",
  "Internal Use",
  "Expired",
  "Sample / Giveaway",
  "Other",
];

export default function StockOut() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [result, setResult] = useState(null);

  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("Damaged");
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
      console.error("Stock Out products load error:", err);
      setError(
        err.response?.data?.message ||
          err.message ||
          "Could not load products.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const selectedProduct = useMemo(
    () => products.find((item) => String(item.id) === String(productId)),
    [products, productId],
  );

  const available = Number(selectedProduct?.stock_quantity || 0);
  const requested = Number(quantity);
  const exceedsAvailable =
    quantity !== "" && Number.isFinite(requested) && requested > available;

  const resetForm = () => {
    setProductId("");
    setQuantity("");
    setReason("Damaged");
    setCustomReason("");
    setNotes("");
    setError("");
    setSuccess("");
    setResult(null);
  };

  // Clear the form, so the same change can't be saved again.
  const finishCheck = async () => {
    resetForm();
    await loadProducts();
    setSuccess("The earlier stock change is saved.");
  };

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    setResult(null);

    const finalReason = reason === "Other" ? customReason.trim() : reason;

    if (!selectedProduct) {
      setError("Select a product.");
      return;
    }
    if (!Number.isFinite(requested) || requested <= 0) {
      setError("Enter a quantity greater than zero.");
      return;
    }
    if (requested > available) {
      setError(`Insufficient stock. Only ${available} ${selectedProduct.unit} available.`);
      return;
    }
    if (!finalReason) {
      setError("Enter a reason for stock removal.");
      return;
    }

    setSaving(true);
    try {
      const response = await saveSafely("stock", {
        path: "/stock/stock-out",
        label: `Stock out: ${quantity} of ${selectedProduct.name}`,
        body: {
          product_id: Number(productId),
          quantity,
          reason: finalReason,
          notes: notes.trim() || null,
        },
      });

      if (!response.data?.success) {
        throw new Error(response.data?.message || "Stock Out failed.");
      }

      const movement = response.data.data || null;
      setResult(movement);
      setSuccess(response.data.message || "Stock removed successfully.");
      setQuantity("");
      setNotes("");
      setReason("Damaged");
      setCustomReason("");
      await loadProducts();
    } catch (err) {
      console.error("Stock Out submit error:", err);
      setError(
        err.response?.data?.message ||
          err.message ||
          "Could not record stock removal.",
      );
      if (err.response?.data?.code === "INSUFFICIENT_STOCK") {
        await loadProducts();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Stock Management
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Record stock removed from your available inventory.
          </p>
        </div>
        <button
          type="button"
          onClick={loadProducts}
          disabled={loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {tabs.map(({ label, to, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${
              to === "/stock/out"
                ? "bg-blue-50 text-blue-700"
                : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
            }`}
          >
            <Icon size={15} /> {label}
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.8fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Record Stock Out</h2>
            <p className="mt-1 text-xs text-slate-500">
              Remove quantity from inventory and keep a permanent movement record.
            </p>
          </div>

          <form onSubmit={submit} className="space-y-5 p-5">
            <PendingSave kind="stock" onSaved={finishCheck} />
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {success && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{success}</p>
                  {result && (
                    <p className="mt-1 text-xs leading-5">
                      Previous stock: {Number(result.quantity_before).toLocaleString("en-IN")} ·
                      Removed: {Number(result.quantity_added_or_removed).toLocaleString("en-IN")} ·
                      New balance: {Number(result.quantity_after).toLocaleString("en-IN")} ·
                      Average cost unchanged: ₹{Number(result.average_cost).toFixed(2)}
                    </p>
                  )}
                </div>
                <button type="button" onClick={() => setSuccess("")} aria-label="Dismiss success">
                  <XCircle size={16} />
                </button>
              </div>
            )}

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                Product *
              </span>
              <select
                required
                value={productId}
                onChange={(event) => {
                  setProductId(event.target.value);
                  setQuantity("");
                  setError("");
                  setSuccess("");
                  setResult(null);
                }}
                className={inputClass}
                disabled={loading}
              >
                <option value="">
                  {loading ? "Loading products..." : "Select a product"}
                </option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}
                    {product.sku ? ` · ${product.sku}` : ""}
                    {" · "}
                    {Number(product.stock_quantity || 0)} {product.unit}
                  </option>
                ))}
              </select>
            </label>

            {selectedProduct && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-medium text-slate-500">Available Stock</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {available.toLocaleString("en-IN")}{" "}
                    <span className="text-xs font-medium text-slate-500">{selectedProduct.unit}</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-medium text-slate-500">Minimum Stock</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {Number(selectedProduct.minimum_stock || 0).toLocaleString("en-IN")}{" "}
                    <span className="text-xs font-medium text-slate-500">{selectedProduct.unit}</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-medium text-slate-500">After Removal</p>
                  <p className={`mt-1 text-lg font-bold ${requested > 0 && requested <= available ? (available - requested <= Number(selectedProduct.minimum_stock || 0) ? "text-amber-700" : "text-slate-900") : "text-slate-400"}`}>
                    {requested > 0 && requested <= available
                      ? `${(available - requested).toLocaleString("en-IN")} ${selectedProduct.unit}`
                      : "—"}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                  Quantity to Remove *
                </span>
                <input
                  required
                  type="number"
                  min="0.001"
                  max={available > 0 ? available : undefined}
                  step="0.001"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  className={inputClass}
                  placeholder="e.g. 2"
                  disabled={!selectedProduct}
                />
                {selectedProduct && (
                  <span className="mt-1 block text-xs text-slate-400">
                    Entered in {selectedProduct.unit}
                  </span>
                )}
                {exceedsAvailable && (
                  <span className="mt-1 block text-xs font-medium text-rose-600">
                    Quantity exceeds available stock.
                  </span>
                )}
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                  Reason *
                </span>
                <select
                  required
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  className={inputClass}
                >
                  {reasons.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </label>
            </div>

            {reason === "Other" && (
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                  Specify Reason *
                </span>
                <input
                  required
                  maxLength={500}
                  value={customReason}
                  onChange={(event) => setCustomReason(event.target.value)}
                  className={inputClass}
                  placeholder="Enter reason for stock removal"
                />
              </label>
            )}

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                Notes
              </span>
              <textarea
                rows={3}
                maxLength={1000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                className={inputClass}
                placeholder="Optional details about this stock removal..."
              />
            </label>

            {selectedProduct && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
                <p className="font-semibold">Stock valuation</p>
                <p className="mt-1">
                  Stock Out reduces quantity only. The product's purchase price
                  and weighted average cost are not changed by this operation.
                </p>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={resetForm}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Clear
              </button>
              <button
                type="submit"
                disabled={saving || loading || !products.length || exceedsAvailable || !selectedProduct}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && <RefreshCw size={15} className="animate-spin" />}
                {saving ? "Saving..." : "Record Stock Out"}
              </button>
            </div>
          </form>
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-orange-50 text-orange-600">
                <ArrowUpFromLine size={18} />
              </div>
              <h3 className="font-semibold text-slate-900">How Stock Out works</h3>
            </div>
            <ol className="mt-4 space-y-3 text-xs leading-5 text-slate-600">
              <li className="flex gap-2"><span className="font-bold text-blue-600">1.</span>Select the product being removed.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">2.</span>Enter a quantity that does not exceed available stock.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">3.</span>Choose a reason and add optional notes.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">4.</span>Save. The server locks the balance, validates stock, updates quantity and records the movement in one transaction.</li>
            </ol>
          </div>

          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs leading-5 text-rose-800">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle size={16} /> Negative stock is blocked
            </div>
            <p className="mt-1">
              The frontend checks the available quantity for convenience.
              The backend independently checks it under a database lock, so
              concurrent requests cannot remove more stock than exists.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <History size={16} className="text-slate-500" /> Stock history
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Every successful stock-out operation is recorded as a movement.
            </p>
            <Link to="/stock/history" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700">
              View history <ChevronRight size={14} />
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
