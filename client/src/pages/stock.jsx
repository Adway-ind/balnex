import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  FolderPlus,
  Edit3,
  History,
  Package,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import api from "../services/api";
import PendingSave from "../components/PendingSave";
import { PlanLimit } from "../components/PlanUsage";
import { saveSafely } from "../lib/safeSave";
import { isCountedUnit, isWholeOnly, UNIT_SUGGESTIONS } from "../lib/products";

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);

const qty = (value) =>
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(
    Number(value) || 0,
  );

const emptyForm = {
  name: "",
  sku: "",
  category_id: "",
  description: "",
  unit: "pcs",
  whole_numbers: true,
  purchase_price: "0",
  selling_price: "0",
  hsn_code: "",
  supply_type: "GOODS",
  gst_rate: "0",
  minimum_stock: "0",
  opening_stock: "0",
  opening_cost: "0",
};

const tabs = [
  { label: "Overview", to: "/stock", icon: Boxes, end: true },
  { label: "Products", to: "/stock/products", icon: Package },
  { label: "Stock In", to: "/stock/in", icon: ArrowDownToLine },
  { label: "Stock Out", to: "/stock/out", icon: ArrowUpFromLine },
  { label: "Adjustments", to: "/stock/adjustments", icon: ClipboardList },
  { label: "History", to: "/stock/history", icon: History },
];

function Metric({ title, value, caption, icon: Icon, tone }) {
  const tones = {
    blue: "bg-blue-50 text-blue-600",
    violet: "bg-violet-50 text-violet-600",
    green: "bg-emerald-50 text-emerald-600",
    amber: "bg-amber-50 text-amber-600",
  };
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-500">{title}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{value}</p>
          <p className="mt-1 text-xs text-slate-400">{caption}</p>
        </div>
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tones[tone]}`}>
          <Icon size={19} />
        </div>
      </div>
    </div>
  );
}

function Field({ label, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">
        {label}
      </span>
      {children}
    </label>
  );
}

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-50";

export default function Stock() {
  const location = useLocation();
  const isProductsPage = location.pathname.replace(/\/+$/, "").endsWith("/products");

  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState("");
  // Missing until the API is updated, so don't show a wrong 0.
  const inStockKnown = !overviewLoading && overview?.in_stock_count !== undefined;

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [includeInactive, setIncludeInactive] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [form, setForm] = useState(emptyForm);
  // Once the whole-numbers box is changed by hand, the unit no longer sets it.
  const [wholeTouched, setWholeTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [categoryForm, setCategoryForm] = useState({ name: "", description: "" });
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState("");

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError("");
    try {
      const response = await api.get("/stock/overview");
      if (!response.data?.success) {
        throw new Error(response.data?.message || "Unable to load stock overview");
      }
      setOverview(response.data.data || {});
    } catch (error) {
      console.error("Stock overview load error:", error);
      setOverviewError(
        error.response?.data?.message || error.message || "Could not load stock overview",
      );
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadCategories = useCallback(async () => {
    try {
      const response = await api.get("/stock/categories");
      if (response.data?.success) setCategories(response.data.data || []);
    } catch (error) {
      console.error("Stock categories load error:", error);
    }
  }, []);

  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    setProductsError("");
    try {
      const response = await api.get("/stock/products", {
        params: {
          q: search.trim() || undefined,
          page,
          limit: 10,
          include_inactive: includeInactive ? "true" : "false",
        },
      });
      if (!response.data?.success) {
        throw new Error(response.data?.message || "Unable to load products");
      }
      setProducts(response.data.data || []);
      setPagination(response.data.pagination || { page, pages: 1, total: 0 });
    } catch (error) {
      console.error("Stock products load error:", error);
      setProductsError(
        error.response?.data?.message || error.message || "Could not load products",
      );
    } finally {
      setProductsLoading(false);
    }
  }, [search, page, includeInactive]);

  useEffect(() => {
    loadOverview();
    loadCategories();
  }, [loadOverview, loadCategories]);

  useEffect(() => {
    if (isProductsPage) loadProducts();
  }, [isProductsPage, loadProducts]);

  useEffect(() => {
    setPage(1);
  }, [search, includeInactive]);

  const lowStockProducts = overview?.low_stock_products || [];

  const openCreate = () => {
    setEditingProduct(null);
    setForm(emptyForm);
    setWholeTouched(false);
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (product) => {
    setEditingProduct(product);
    setWholeTouched(true);
    setForm({
      ...emptyForm,
      name: product.name || "",
      sku: product.sku || "",
      category_id: product.category_id ? String(product.category_id) : "",
      description: product.description || "",
      unit: product.unit || "pcs",
      whole_numbers: isWholeOnly(product),
      purchase_price: String(product.purchase_price ?? 0),
      selling_price: String(product.selling_price ?? 0),
      hsn_code: product.hsn_code || "",
      supply_type: product.supply_type || "GOODS",
      gst_rate: String(product.gst_rate ?? 0),
      minimum_stock: String(product.minimum_stock ?? 0),
    });
    setFormError("");
    setModalOpen(true);
  };

  const updateField = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));

  const openCategoryCreate = () => {
    setEditingCategory(null);
    setCategoryForm({ name: "", description: "" });
    setCategoryError("");
    setCategoryModalOpen(true);
  };

  const openCategoryEdit = (category) => {
    setEditingCategory(category);
    setCategoryForm({
      name: category.name || "",
      description: category.description || "",
    });
    setCategoryError("");
    setCategoryModalOpen(true);
  };

  const saveCategory = async (event) => {
    event.preventDefault();
    setCategorySaving(true);
    setCategoryError("");
    try {
      const payload = {
        name: categoryForm.name.trim(),
        description: categoryForm.description.trim() || null,
      };
      const response = editingCategory
        ? await api.patch(`/stock/categories/${editingCategory.id}`, payload)
        : await api.post("/stock/categories", payload);
      if (!response.data?.success) {
        throw new Error(response.data?.message || "Could not save category");
      }
      await loadCategories();
      setCategoryModalOpen(false);
      setSuccessMessage(editingCategory ? "Category updated successfully." : "Category created successfully.");
    } catch (error) {
      setCategoryError(error.response?.data?.message || error.message || "Could not save category");
    } finally {
      setCategorySaving(false);
    }
  };

  const toggleCategoryStatus = async (category) => {
    const nextStatus = Number(category.is_active) === 1 ? 0 : 1;
    const confirmed = window.confirm(
      `${nextStatus ? "Activate" : "Deactivate"} category "${category.name}"?`,
    );
    if (!confirmed) return;
    try {
      const response = await api.patch(`/stock/categories/${category.id}`, {
        is_active: nextStatus,
      });
      if (!response.data?.success) {
        throw new Error(response.data?.message || "Could not update category");
      }
      await loadCategories();
      setSuccessMessage(nextStatus ? "Category activated." : "Category deactivated.");
    } catch (error) {
      setCategoryError(error.response?.data?.message || error.message || "Could not update category");
      setCategoryModalOpen(true);
    }
  };

  // Close a new product's form, so it can't be saved again.
  const finishCheck = async () => {
    if (!editingProduct) setModalOpen(false);
    setFormError("");
    setSuccessMessage("The earlier stock change is saved.");
    await Promise.all([loadProducts(), loadOverview(), loadCategories()]);
  };

  const saveProduct = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    setSuccessMessage("");

    const payload = {
      name: form.name.trim(),
      sku: form.sku.trim() || null,
      category_id: form.category_id || null,
      description: form.description.trim() || null,
      unit: form.unit.trim(),
      whole_numbers: form.whole_numbers,
      purchase_price: form.purchase_price,
      selling_price: form.selling_price,
      hsn_code: form.hsn_code.trim() || null,
      supply_type: form.supply_type,
      gst_rate: form.gst_rate,
      minimum_stock: form.minimum_stock,
    };

    try {
      let response;
      if (editingProduct) {
        response = await api.patch(`/stock/products/${editingProduct.id}`, payload);
      } else {
        response = await saveSafely("stock", {
          path: "/stock/products",
          label: `New product: ${payload.name}`,
          body: {
            ...payload,
            opening_stock: form.opening_stock,
            opening_cost: form.opening_cost || form.purchase_price,
          },
        });
      }
      if (!response.data?.success) {
        throw new Error(response.data?.message || "Could not save product");
      }
      setModalOpen(false);
      setSuccessMessage(
        editingProduct ? "Product updated successfully." : "Product created successfully.",
      );
      await Promise.all([loadProducts(), loadOverview(), loadCategories()]);
    } catch (error) {
      console.error("Save stock product error:", error);
      setFormError(
        error.response?.data?.message || error.message || "Could not save product",
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleProductStatus = async (product) => {
    const nextStatus = Number(product.is_active) === 1 ? 0 : 1;
    const confirmed = window.confirm(
      nextStatus ? `Reactivate "${product.name}"?` : `Archive "${product.name}"?`,
    );
    if (!confirmed) return;
    try {
      const response = await api.patch(`/stock/products/${product.id}`, {
        is_active: nextStatus,
      });
      if (!response.data?.success) {
        throw new Error(response.data?.message || "Could not update product status");
      }
      setSuccessMessage(nextStatus ? "Product reactivated." : "Product archived.");
      await Promise.all([loadProducts(), loadOverview()]);
    } catch (error) {
      setProductsError(
        error.response?.data?.message || error.message || "Could not update product",
      );
    }
  };

  const pageNumbers = useMemo(() => {
    const total = Math.max(1, Number(pagination.pages) || 1);
    return Array.from({ length: total }, (_, index) => index + 1).filter(
      (number) => number === 1 || number === total || Math.abs(number - page) <= 1,
    );
  }, [pagination.pages, page]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Stock Management
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage products, stock levels, and inventory movements.
          </p>
        </div>
        <button
          type="button"
          onClick={isProductsPage ? loadProducts : loadOverview}
          disabled={isProductsPage ? productsLoading : overviewLoading}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw size={15} className={(isProductsPage ? productsLoading : overviewLoading) ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {tabs.map(({ label, to, icon: Icon, end }) => {
          const active = end
            ? location.pathname.replace(/\/+$/, "") === "/stock"
            : location.pathname.replace(/\/+$/, "") === to;
          return (
            <Link
              key={to}
              to={to}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                active
                  ? "bg-blue-50 text-blue-700"
                  : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              }`}
            >
              <Icon size={15} />
              {label}
            </Link>
          );
        })}
      </nav>

      {!modalOpen && <PendingSave kind="stock" onSaved={finishCheck} />}

      {isProductsPage ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Metric title="Active Products" value={overviewLoading ? "—" : qty(overview?.product_count)} caption="Available in product catalogue" icon={Package} tone="blue" />
            <Metric title="Products in Stock" value={inStockKnown ? qty(overview.in_stock_count) : "—"} caption={inStockKnown ? `${qty(Math.max(0, Number(overview.product_count || 0) - Number(overview.in_stock_count)))} out of stock` : ""} icon={Boxes} tone="violet" />
            <Metric title="Inventory Value" value={overviewLoading ? "—" : money(overview?.stock_value)} caption="Based on weighted average cost" icon={CircleDollarSign} tone="green" />
          </div>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div>
                <h2 className="font-semibold text-slate-900">Products</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {pagination.total || 0} product records
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => { setCategoryError(""); setCategoryModalOpen(true); }}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <FolderPlus size={16} /> Manage Categories
                </button>
                <button
                  type="button"
                  onClick={openCreate}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
                >
                  <Plus size={16} />
                  Add Product
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-sm">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search product name or SKU..."
                  className={`${inputClass} pl-9`}
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(event) => setIncludeInactive(event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Include archived products
              </label>
            </div>

            {successMessage && (
              <div className="mx-4 mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                <Check size={16} /> {successMessage}
                <button type="button" onClick={() => setSuccessMessage("")} className="ml-auto"><X size={15} /></button>
              </div>
            )}

            {productsError && (
              <div className="m-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {productsError}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Product</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Purchase Price</th>
                    <th className="px-4 py-3">Selling Price</th>
                    <th className="px-4 py-3">Available Stock</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productsLoading ? (
                    <tr><td colSpan="7" className="px-5 py-14 text-center text-sm text-slate-400">Loading products...</td></tr>
                  ) : products.length ? (
                    products.map((product) => (
                      <tr key={product.id} className="transition hover:bg-slate-50/70">
                        <td className="px-5 py-4">
                          <p className="text-sm font-semibold text-slate-800">{product.name}</p>
                          <p className="mt-0.5 text-xs text-slate-400">{product.sku ? `SKU: ${product.sku}` : "No SKU"} · {product.unit}</p>
                        </td>
                        <td className="px-4 py-4 text-sm text-slate-600">{product.category_name || "Uncategorized"}</td>
                        <td className="px-4 py-4 text-sm text-slate-700">{money(product.purchase_price)}</td>
                        <td className="px-4 py-4 text-sm font-semibold text-slate-800">{money(product.selling_price)}</td>
                        <td className="px-4 py-4">
                          <p className={`text-sm font-semibold ${Number(product.stock_quantity) <= Number(product.minimum_stock) ? "text-amber-700" : "text-slate-800"}`}>
                            {qty(product.stock_quantity)} {product.unit}
                          </p>
                          <p className="text-xs text-slate-400">Minimum: {qty(product.minimum_stock)}</p>
                        </td>
                        <td className="px-4 py-4">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${Number(product.is_active) === 1 ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                            {Number(product.is_active) === 1 ? "Active" : "Archived"}
                          </span>
                        </td>
                        <td className="px-5 py-4">
                          <div className="flex justify-end gap-1">
                            <button type="button" onClick={() => openEdit(product)} title="Edit product" className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 hover:text-blue-600"><Edit3 size={16} /></button>
                            <button type="button" onClick={() => toggleProductStatus(product)} title={Number(product.is_active) === 1 ? "Archive product" : "Reactivate product"} className="rounded-lg p-2 text-slate-500 hover:bg-amber-50 hover:text-amber-700"><Archive size={16} /></button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="7" className="px-5 py-14 text-center">
                        <div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-600"><Package size={21} /></div>
                        <p className="mt-3 text-sm font-semibold text-slate-800">No products found</p>
                        <p className="mt-1 text-xs text-slate-500">Add your first product to start tracking inventory.</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-3 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500">
                Page {pagination.page || page} of {pagination.pages || 1} · {pagination.total || 0} products
              </p>
              <div className="flex items-center gap-1">
                <button type="button" disabled={page <= 1 || productsLoading} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><ChevronLeft size={16} /></button>
                {pageNumbers.map((number, index) => (
                  <span key={number} className="flex items-center">
                    {index > 0 && pageNumbers[index - 1] !== number - 1 && <span className="px-1 text-slate-400">…</span>}
                    <button type="button" onClick={() => setPage(number)} className={`h-8 min-w-8 rounded-lg px-2 text-xs font-semibold ${page === number ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{number}</button>
                  </span>
                ))}
                <button type="button" disabled={page >= (pagination.pages || 1) || productsLoading} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><ChevronRight size={16} /></button>
              </div>
            </div>
          </section>
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Metric title="Total Products" value={overviewLoading ? "—" : qty(overview?.product_count)} caption="Active products in catalogue" icon={Package} tone="blue" />
            <Metric title="Products in Stock" value={inStockKnown ? qty(overview.in_stock_count) : "—"} caption={inStockKnown ? `${qty(Math.max(0, Number(overview.product_count || 0) - Number(overview.in_stock_count)))} out of stock` : ""} icon={Boxes} tone="violet" />
            <Metric title="Stock Value" value={overviewLoading ? "—" : money(overview?.stock_value)} caption="Based on average purchase cost" icon={CircleDollarSign} tone="green" />
            <Metric title="Low Stock Items" value={overviewLoading ? "—" : qty(overview?.low_stock_count)} caption="At or below minimum stock level" icon={AlertTriangle} tone="amber" />
          </div>
          {overviewError && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{overviewError}</div>}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:col-span-2">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <div><h2 className="font-semibold text-slate-900">Low Stock Alerts</h2><p className="mt-0.5 text-xs text-slate-500">Products that need replenishment</p></div>
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">{overviewLoading ? "…" : lowStockProducts.length} items</span>
              </div>
              {overviewLoading ? (
                <div className="p-5 text-sm text-slate-400">Loading stock overview...</div>
              ) : lowStockProducts.length ? (
                <div className="divide-y divide-slate-100">
                  {lowStockProducts.map((product) => (
                    <div key={product.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div><p className="text-sm font-semibold text-slate-800">{product.name}</p><p className="text-xs text-slate-400">{product.sku ? `SKU: ${product.sku} · ` : ""}Minimum: {qty(product.minimum_stock)} {product.unit}</p></div>
                      <p className="text-sm font-bold text-amber-700">{qty(product.quantity)} {product.unit}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-5 py-12 text-center"><div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><Boxes size={21} /></div><p className="mt-3 text-sm font-semibold text-slate-800">No low stock alerts</p><p className="mt-1 text-xs text-slate-500">Your active products are above their minimum stock levels.</p></div>
              )}
            </section>
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="font-semibold text-slate-900">Stock Operations</h2>
              <p className="mt-1 text-xs text-slate-500">Use the navigation above to manage inventory.</p>
              <div className="mt-5 space-y-3">
                <Link to="/stock/products" className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 hover:bg-slate-50"><Package size={18} className="text-blue-600" /><span className="text-sm font-semibold text-slate-800">Manage Products</span><ChevronRight size={16} className="ml-auto text-slate-400" /></Link>
                <Link to="/stock/in" className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 hover:bg-slate-50"><ArrowDownToLine size={18} className="text-emerald-600" /><span className="text-sm font-semibold text-slate-800">Stock In</span><ChevronRight size={16} className="ml-auto text-slate-400" /></Link>
                <Link to="/stock/out" className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 hover:bg-slate-50"><ArrowUpFromLine size={18} className="text-orange-600" /><span className="text-sm font-semibold text-slate-800">Stock Out</span><ChevronRight size={16} className="ml-auto text-slate-400" /></Link>
                <Link to="/stock/history" className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 hover:bg-slate-50"><History size={18} className="text-violet-600" /><span className="text-sm font-semibold text-slate-800">Stock History</span><ChevronRight size={16} className="ml-auto text-slate-400" /></Link>
              </div>
            </section>
          </div>
        </>
      )}

      {categoryModalOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center overflow-y-auto bg-slate-950/40 p-3 backdrop-blur-[2px] sm:p-6">
          <div className="my-auto w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Manage Categories</h2>
                <p className="mt-0.5 text-xs text-slate-500">Create, rename, activate or deactivate product categories.</p>
              </div>
              <button type="button" onClick={() => { setCategoryModalOpen(false); setEditingCategory(null); }} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={19} /></button>
            </div>
            <div className="max-h-[70vh] space-y-5 overflow-y-auto p-5">
              {categoryError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{categoryError}</div>}
              <form onSubmit={saveCategory} className="rounded-xl border border-slate-200 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-800">{editingCategory ? "Edit Category" : "Create Category"}</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Category Name *"><input required maxLength={100} value={categoryForm.name} onChange={(e) => setCategoryForm((v) => ({ ...v, name: e.target.value }))} className={inputClass} placeholder="e.g. Electronics" /></Field>
                  <Field label="Description"><input maxLength={500} value={categoryForm.description} onChange={(e) => setCategoryForm((v) => ({ ...v, description: e.target.value }))} className={inputClass} placeholder="Optional description" /></Field>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  {editingCategory && <button type="button" onClick={() => { setEditingCategory(null); setCategoryForm({ name: "", description: "" }); setCategoryError(""); }} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">Cancel edit</button>}
                  <button type="submit" disabled={categorySaving} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{categorySaving && <RefreshCw size={13} className="animate-spin" />}{editingCategory ? "Save Category" : "Add Category"}</button>
                </div>
              </form>
              <div>
                <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-slate-800">Existing Categories</h3><span className="text-xs text-slate-400">{categories.length} total</span></div>
                {categories.length ? (
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {categories.map((category) => (
                      <div key={category.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-slate-800">{category.name}</p><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${Number(category.is_active) === 1 ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{Number(category.is_active) === 1 ? "Active" : "Inactive"}</span></div>
                          <p className="mt-0.5 text-xs text-slate-500">{category.description || "No description"} · {Number(category.product_count) || 0} products</p>
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <button type="button" onClick={() => openCategoryEdit(category)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Edit</button>
                          <button type="button" onClick={() => toggleCategoryStatus(category)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">{Number(category.is_active) === 1 ? "Deactivate" : "Activate"}</button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">No categories yet. Create your first category above.</div>}
              </div>
            </div>
            <div className="flex justify-end border-t border-slate-100 px-5 py-3"><button type="button" onClick={() => { setCategoryModalOpen(false); setEditingCategory(null); }} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">Done</button></div>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/40 p-3 backdrop-blur-[2px] sm:p-6">
          <div className="my-auto w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
              <div><h2 className="text-lg font-bold text-slate-900">{editingProduct ? "Edit Product" : "Add Product"}</h2><p className="mt-0.5 text-xs text-slate-500">{editingProduct ? "Update product details." : "Create a product and optionally enter its opening stock."}</p></div>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={19} /></button>
            </div>
            <form onSubmit={saveProduct} className="max-h-[75vh] space-y-5 overflow-y-auto p-5 sm:p-6">
              {!editingProduct && <PendingSave kind="stock" onSaved={finishCheck} />}
              {!editingProduct && <PlanLimit limit="items" />}
              {formError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{formError}</div>}
              <div>
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-400">Basic Information</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Product Name *"><input required maxLength={150} value={form.name} onChange={(e) => updateField("name", e.target.value)} className={inputClass} placeholder="e.g. A4 Paper Ream" /></Field>
                  <Field label="SKU"><input maxLength={80} value={form.sku} onChange={(e) => updateField("sku", e.target.value)} className={inputClass} placeholder="Optional product code" /></Field>
                  <Field label="Category"><select value={form.category_id} onChange={(e) => updateField("category_id", e.target.value)} className={inputClass}><option value="">Uncategorized</option>{categories.filter((category) => Number(category.is_active) === 1).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></Field>
                  <Field label="Unit *">
                    <input
                      required
                      maxLength={30}
                      list="stock-unit-suggestions"
                      value={form.unit}
                      onChange={(e) => {
                        const unit = e.target.value;
                        setForm((current) => ({
                          ...current,
                          unit,
                          // A new product follows its unit until the box is changed by hand.
                          ...(!editingProduct && !wholeTouched ? { whole_numbers: isCountedUnit(unit) } : {}),
                        }));
                      }}
                      className={inputClass}
                      placeholder="pcs, kg, sheet, ream…"
                    />
                    <datalist id="stock-unit-suggestions">
                      {UNIT_SUGGESTIONS.map((unit) => <option key={unit} value={unit} />)}
                    </datalist>
                  </Field>
                  <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={form.whole_numbers}
                      onChange={(e) => {
                        setWholeTouched(true);
                        updateField("whole_numbers", e.target.checked);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      <span className="block text-sm font-semibold text-slate-800">Whole numbers only</span>
                      <span className="block text-xs text-slate-500">
                        For items sold as pieces, boxes or bottles. Leave it off for items sold by weight, length or volume, such as 1.250 kg or 2.5 m.
                      </span>
                    </span>
                  </label>
                  <Field label="Description" className="sm:col-span-2"><textarea rows={2} maxLength={2000} value={form.description} onChange={(e) => updateField("description", e.target.value)} className={inputClass} placeholder="Optional product description" /></Field>
                </div>
              </div>
              <div>
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-400">Pricing & Tax</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Purchase Price (₹) *"><input required type="number" min="0" step="0.01" value={form.purchase_price} onChange={(e) => updateField("purchase_price", e.target.value)} className={inputClass} /></Field>
                  <Field label="Selling Price (₹) *"><input required type="number" min="0" step="0.01" value={form.selling_price} onChange={(e) => updateField("selling_price", e.target.value)} className={inputClass} /></Field>
                  <Field label="GST Rate (%)"><select value={form.gst_rate} onChange={(e) => updateField("gst_rate", e.target.value)} className={inputClass}>{["0", "0.1", "0.25", "3", "5", "12", "18", "28"].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></Field>
                  <Field label="HSN Code"><input maxLength={8} inputMode="numeric" value={form.hsn_code} onChange={(e) => updateField("hsn_code", e.target.value.replace(/\D/g, "").slice(0, 8))} className={inputClass} placeholder="4, 6 or 8 digits" /></Field>
                  <Field label="Supply Type"><select value={form.supply_type} onChange={(e) => updateField("supply_type", e.target.value)} className={inputClass}><option value="GOODS">Goods</option><option value="MIXED">Mixed</option></select></Field>
                  <Field label="Minimum Stock Alert"><input type="number" min="0" step={form.whole_numbers ? "1" : "0.001"} value={form.minimum_stock} onChange={(e) => updateField("minimum_stock", e.target.value)} className={inputClass} /></Field>
                </div>
              </div>
              {!editingProduct && (
                <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4">
                  <h3 className="mb-1 text-sm font-semibold text-slate-800">Opening Stock</h3>
                  <p className="mb-3 text-xs text-slate-500">Optional. This creates an opening stock movement in the inventory history.</p>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Opening Quantity"><input type="number" min="0" step={form.whole_numbers ? "1" : "0.001"} value={form.opening_stock} onChange={(e) => updateField("opening_stock", e.target.value)} className={inputClass} /></Field>
                    <Field label="Opening Unit Cost (₹)"><input type="number" min="0" step="0.01" value={form.opening_cost} onChange={(e) => updateField("opening_cost", e.target.value)} className={inputClass} /></Field>
                  </div>
                </div>
              )}
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{saving && <RefreshCw size={15} className="animate-spin" />}{editingProduct ? "Save Changes" : "Create Product"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
