import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine, Boxes, CheckCircle2, ChevronRight, History,
  Package, RefreshCw, AlertTriangle, ClipboardList, Truck, X,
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
  { label: "Stock Out", to: "/stock/out", icon: ArrowDownToLine },
  { label: "Adjustments", to: "/stock/adjustments", icon: ClipboardList },
  { label: "History", to: "/stock/history", icon: History },
];

const initialForm = {
  product_id: "",
  quantity: "",
  unit_cost: "",
  supplier_name: "",
  supplier_phone: "",
  reference: "",
  reason: "Purchase received",
  notes: "",
};

// Suppliers aren't customers. They're saved in each Stock In's notes, as
// "Supplier: name | Phone: number", so the list comes from earlier entries.
// The phone app writes "Supplier: name and phone" on one line.
function readSuppliers(movements) {
  const found = new Map();

  for (const movement of movements) {
    const line = String(movement.notes || "")
      .split("\n")
      .find((text) => text.startsWith("Supplier:"));
    if (!line) continue;

    const [namePart, phonePart] = line.slice("Supplier:".length).split("| Phone:");
    const name = namePart.trim();
    if (!name) continue;

    const key = name.toLowerCase();
    // The list is newest first, so keep the latest phone number.
    if (!found.has(key)) {
      found.set(key, { name, phone: (phonePart || "").trim(), count: 0 });
    }
    found.get(key).count += 1;
  }

  return [...found.values()];
}

export default function StockIn() {
  const [products, setProducts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [form, setForm] = useState(initialForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [result, setResult] = useState(null);

  const loadOptions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [productResponse, movementResponse] = await Promise.all([
        api.get("/stock/products", {
          params: { page: 1, limit: 100, include_inactive: "false" },
        }),
        // The page still works without earlier suppliers.
        api
          .get("/stock/movements", {
            params: { movement_type: "STOCK_IN", page: 1, limit: 100 },
          })
          .catch(() => null),
      ]);

      if (!productResponse.data?.success || !Array.isArray(productResponse.data?.data)) {
        throw new Error("Unexpected products API response.");
      }
      setProducts(productResponse.data.data);

      const movements = movementResponse?.data?.data;
      setSuppliers(Array.isArray(movements) ? readSuppliers(movements) : []);
    } catch (err) {
      console.error("Stock In options load error:", err);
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
    loadOptions();
  }, [loadOptions]);

  const selectedProduct = products.find(
    (product) => String(product.id) === String(form.product_id),
  );

  // Earlier suppliers that match what's typed, to pick from.
  const supplierMatches = useMemo(() => {
    const query = form.supplier_name.trim().toLowerCase();
    const list = query
      ? suppliers.filter(
          (supplier) =>
            supplier.name.toLowerCase().includes(query) ||
            supplier.phone.includes(query),
        )
      : suppliers;
    return list.slice(0, 8);
  }, [suppliers, form.supplier_name]);
  const chosenSupplier = suppliers.find(
    (supplier) =>
      supplier.name.toLowerCase() === form.supplier_name.trim().toLowerCase(),
  );

  const setField = (name, value) =>
    setForm((current) => ({ ...current, [name]: value }));

  // Clear the form, so the same change can't be saved again.
  const finishCheck = async () => {
    setForm(initialForm);
    setResult(null);
    await loadOptions();
    setSuccess("The earlier stock change is saved.");
  };

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    setResult(null);

    const supplierDetails = form.supplier_name.trim()
      ? `Supplier: ${form.supplier_name.trim()}${form.supplier_phone.trim() ? ` | Phone: ${form.supplier_phone.trim()}` : ""}`
      : "";

    const referenceDetails = form.reference.trim()
      ? `Reference: ${form.reference.trim()}`
      : "";

    const notes = [
      supplierDetails,
      referenceDetails,
      form.notes.trim(),
    ].filter(Boolean).join("\n");

    try {
      const response = await saveSafely("stock", {
        path: "/stock/stock-in",
        label: `Stock in: ${form.quantity} of ${selectedProduct?.name || "a product"}`,
        body: {
          product_id: Number(form.product_id),
          quantity: form.quantity,
          unit_cost: form.unit_cost,
          reason: form.reason.trim(),
          notes: notes || null,
        },
      });

      if (!response.data?.success) {
        throw new Error(response.data?.message || "Stock In failed.");
      }

      setResult(response.data.data || null);
      setSuccess(response.data.message || "Stock added successfully.");
      setForm(initialForm);
      await loadOptions();
    } catch (err) {
      console.error("Stock In submit error:", err);
      setError(
        err.response?.data?.message ||
          err.message ||
          "Could not record stock received.",
      );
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
            Record incoming stock and update your inventory balance.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOptions}
          disabled={loading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {tabs.map(({ label, to, icon: Icon }) => {
          const active = to === "/stock/in";
          return (
            <Link key={to} to={to} className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${active ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"}`}>
              <Icon size={15} />{label}
            </Link>
          );
        })}
      </nav>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.8fr)]">
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Record Stock In</h2>
            <p className="mt-1 text-xs text-slate-500">
              Add received quantity and purchase cost to an existing product.
            </p>
          </div>

          <form onSubmit={submit} className="space-y-5 p-5">
            <PendingSave kind="stock" onSaved={finishCheck} />
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                <AlertTriangle size={17} className="mt-0.5 shrink-0" />{error}
              </div>
            )}
            {success && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{success}</p>
                  {result && (
                    <p className="mt-1 text-xs">
                      Previous: {Number(result.quantity_before).toLocaleString("en-IN")} · Added: {Number(result.quantity_added_or_removed).toLocaleString("en-IN")} · New balance: {Number(result.quantity_after).toLocaleString("en-IN")} · Average cost: ₹{Number(result.average_cost).toFixed(2)}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Product *</span>
                <select required value={form.product_id} onChange={(e) => setField("product_id", e.target.value)} className={inputClass} disabled={loading}>
                  <option value="">{loading ? "Loading products..." : "Select a product"}</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}{product.sku ? ` · ${product.sku}` : ""} · Current: {Number(product.stock_quantity || 0)} {product.unit}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Quantity Received *</span>
                <input required type="number" min="0.001" step="0.001" value={form.quantity} onChange={(e) => setField("quantity", e.target.value)} className={inputClass} placeholder="e.g. 25" />
                {selectedProduct && <span className="mt-1 block text-xs text-slate-400">Unit: {selectedProduct.unit}</span>}
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Purchase Cost per Unit (₹) *</span>
                <input required type="number" min="0" step="0.01" value={form.unit_cost} onChange={(e) => setField("unit_cost", e.target.value)} className={inputClass} placeholder="e.g. 180.00" />
              </label>
            </div>

            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-2">
                <Truck size={16} className="text-slate-500" />
                <h3 className="text-sm font-semibold text-slate-800">Supplier (optional)</h3>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Who you bought this stock from. Type a new supplier, or pick one you used before.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-600">Supplier name</span>
                  <div className="relative">
                    <input
                      maxLength={150}
                      value={form.supplier_name}
                      onChange={(e) => setField("supplier_name", e.target.value)}
                      className={`${inputClass} ${form.supplier_name ? "pr-9" : ""}`}
                      placeholder="Supplier or wholesaler name"
                      autoComplete="off"
                    />
                    {form.supplier_name && (
                      <button
                        type="button"
                        onClick={() => setForm((current) => ({ ...current, supplier_name: "", supplier_phone: "" }))}
                        aria-label="Clear supplier"
                        className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-600">Supplier phone</span>
                  <input maxLength={30} value={form.supplier_phone} onChange={(e) => setField("supplier_phone", e.target.value)} className={inputClass} placeholder="Optional phone number" />
                </label>
              </div>

              {suppliers.length > 0 && !chosenSupplier && supplierMatches.length > 0 && (
                <div className="mt-3">
                  <p className="mb-2 text-xs font-semibold text-slate-500">
                    {form.supplier_name.trim() ? "Matching suppliers" : "Suppliers you used before"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {supplierMatches.map((supplier) => (
                      <button
                        key={supplier.name}
                        type="button"
                        onClick={() =>
                          setForm((current) => ({
                            ...current,
                            supplier_name: supplier.name,
                            supplier_phone: supplier.phone,
                          }))
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <Truck size={13} />
                        {supplier.name}
                        {supplier.phone && <span className="font-normal text-slate-400">· {supplier.phone}</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {chosenSupplier && (
                <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 size={14} />
                  Supplier used before, on {chosenSupplier.count} earlier Stock In{chosenSupplier.count === 1 ? "" : "s"}.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Purchase Reference / Bill No.</span>
                <input maxLength={100} value={form.reference} onChange={(e) => setField("reference", e.target.value)} className={inputClass} placeholder="Optional reference number" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Reason *</span>
                <input required maxLength={500} value={form.reason} onChange={(e) => setField("reason", e.target.value)} className={inputClass} placeholder="e.g. Purchase received" />
              </label>
              <label className="block sm:col-span-2">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Notes</span>
                <textarea rows={3} maxLength={1000} value={form.notes} onChange={(e) => setField("notes", e.target.value)} className={inputClass} placeholder="Additional details..." />
              </label>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => { setForm(initialForm); setError(""); setSuccess(""); setResult(null); }} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Clear</button>
              <button type="submit" disabled={saving || loading || !products.length} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">
                {saving && <RefreshCw size={15} className="animate-spin" />}
                {saving ? "Saving..." : "Record Stock In"}
              </button>
            </div>
          </form>
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-blue-600"><ArrowDownToLine size={18} /></div>
              <h3 className="font-semibold text-slate-900">How Stock In works</h3>
            </div>
            <ol className="mt-4 space-y-3 text-xs leading-5 text-slate-600">
              <li className="flex gap-2"><span className="font-bold text-blue-600">1.</span> Select the product being received.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">2.</span> Enter quantity and actual purchase cost per unit.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">3.</span> Add supplier and bill reference details if available.</li>
              <li className="flex gap-2"><span className="font-bold text-blue-600">4.</span> Save. Stock quantity and weighted average cost are updated in one database transaction.</li>
            </ol>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-800">
            <p className="font-semibold">About suppliers</p>
            <p className="mt-1">Suppliers are kept apart from your customers. The supplier and bill number are saved in the Stock In&apos;s notes, and suppliers from your last 100 Stock Ins are offered to pick from.</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><History size={16} className="text-slate-500" /> Stock history</div>
            <p className="mt-1 text-xs text-slate-500">After recording stock, review the movement in your inventory history.</p>
            <Link to="/stock/history" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700">View history <ChevronRight size={14} /></Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
