import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import api from "../services/api";
import PendingSave from "./PendingSave";
import { PlanLimit } from "./PlanUsage";
import { isCountedUnit, UNIT_SUGGESTIONS } from "../lib/products";
import { saveError, saveSafely } from "../lib/safeSave";
import { apiError } from "../lib/shop";
import { Button, ErrorMessage } from "./ui";

const fieldClass =
  "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

// The same rates as the Stock page.
const GST_RATES = ["0", "0.1", "0.25", "3", "5", "12", "18", "28"];

const isAmount = (value) => /^\d+(\.\d{1,2})?$/.test(value.trim());
const isQuantity = (value, whole) =>
  (whole ? /^\d+$/ : /^\d+(\.\d{1,3})?$/).test(value.trim());

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-800">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-600">{hint}</span>}
    </label>
  );
}

/**
 * Save a new stock product, then add it to the invoice. It saves the same way
 * as the Stock page, with its opening stock. `forQuote` is set on quotations,
 * which don't use stock.
 */
export default function NewProductForm({ onClose, onSaved, forQuote = false }) {
  const [categories, setCategories] = useState(null);
  const [form, setForm] = useState({
    name: "",
    unit: "pcs",
    wholeNumbers: true,
    sellingPrice: "",
    purchasePrice: "",
    rate: "0",
    code: "",
    supplyType: "GOODS",
    category: "",
    opening: "",
  });
  // A new product follows its unit until the box is changed by hand.
  const [wholeTouched, setWholeTouched] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const firstField = useRef(null);

  const update = (change) => setForm((current) => ({ ...current, ...change }));

  const loadCategories = useCallback(async () => {
    const { data } = await api.get("/stock/categories");
    const active = (data.data || []).filter(
      (item) => Number(item.is_active) === 1,
    );
    setCategories(active);
    return active;
  }, []);

  useEffect(() => {
    firstField.current?.focus();
    // A product can be saved without a category.
    loadCategories().catch(() => setCategories([]));
  }, [loadCategories]);

  // Add a category for this product, then choose it.
  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) return setProblem("Enter a category name.");
    if (name.length > 100) {
      return setProblem("A category name can have up to 100 characters.");
    }

    const sameName = (item) => item.name.toLowerCase() === name.toLowerCase();
    setAddingCategory(true);
    setProblem("");
    try {
      // It may already be there, even if it was added in another tab.
      let added = (await loadCategories()).find(sameName);
      if (!added) {
        await api.post("/stock/categories", { name, description: null });
        added = (await loadCategories()).find(sameName);
      }
      if (added) update({ category: String(added.id) });
      setNewCategory("");
    } catch (err) {
      setProblem(apiError(err, "Unable to add the category."));
    } finally {
      setAddingCategory(false);
    }
    return undefined;
  };

  const finish = (response) => {
    const product = response?.data?.data;
    if (!product?.id) {
      setProblem(
        "Balnex couldn't confirm this. Check your products in Stock before you try again.",
      );
      setBusy(false);
      return;
    }
    onSaved(product);
  };

  const save = async (event) => {
    event.preventDefault();

    if (busy || addingCategory) return undefined;
    if (!form.name.trim()) return setProblem("Enter a name.");
    if (!form.unit.trim()) return setProblem("Enter a unit, such as pcs or kg.");
    if (!isAmount(form.sellingPrice)) {
      return setProblem("Enter a valid selling price.");
    }
    if (form.purchasePrice.trim() && !isAmount(form.purchasePrice)) {
      return setProblem("Enter a valid purchase price, or leave it empty.");
    }
    if (form.code && !/^(\d{4}|\d{6}|\d{8})$/.test(form.code)) {
      return setProblem("The HSN code must have 4, 6 or 8 digits.");
    }
    if (form.opening.trim() && !isQuantity(form.opening, form.wholeNumbers)) {
      return setProblem(
        form.wholeNumbers
          ? "Enter the quantity in stock as a whole number."
          : "Enter a valid quantity in stock, with up to 3 decimal places.",
      );
    }

    const purchasePrice = form.purchasePrice.trim() || "0";

    setBusy(true);
    setProblem("");
    try {
      const response = await saveSafely("stock", {
        path: "/stock/products",
        label: `New product: ${form.name.trim()}`,
        body: {
          name: form.name.trim(),
          sku: null,
          category_id: form.category || null,
          description: null,
          unit: form.unit.trim(),
          whole_numbers: form.wholeNumbers,
          purchase_price: purchasePrice,
          selling_price: form.sellingPrice.trim(),
          hsn_code: form.code || null,
          supply_type: form.supplyType,
          gst_rate: form.rate,
          minimum_stock: "0",
          opening_stock: form.opening.trim() || "0",
          opening_cost: purchasePrice,
        },
      });
      finish(response);
    } catch (err) {
      setProblem(
        saveError(
          err,
          "Balnex couldn't confirm this. Check your products in Stock before you try again.",
        ),
      );
      setBusy(false);
    }
    return undefined;
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 sm:p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-product-title"
        className="h-full w-full max-w-lg overflow-y-auto bg-white sm:h-auto sm:max-h-[92dvh] sm:rounded-xl"
      >
        <header className="flex items-center justify-between border-b border-slate-200 py-2 pl-5 pr-2">
          <h3
            id="new-product-title"
            className="text-lg font-semibold text-slate-950"
          >
            New product
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close new product"
            className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <X size={20} />
          </button>
        </header>

        <form onSubmit={save} noValidate className="space-y-4 p-5">
          <PendingSave
            kind="stock"
            // The unconfirmed save may be other stock work, not a product.
            onSaved={(response) => {
              if (response?.data?.data?.selling_price !== undefined) {
                finish(response);
              }
            }}
          />
          <PlanLimit limit="items" />
          <Field label="Name">
            <input
              ref={firstField}
              value={form.name}
              maxLength={150}
              onChange={(event) => update({ name: event.target.value })}
              className={fieldClass}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Unit">
              <input
                value={form.unit}
                maxLength={30}
                list="new-product-units"
                placeholder="pcs, kg, m…"
                onChange={(event) => {
                  const unit = event.target.value;
                  update({
                    unit,
                    ...(!wholeTouched
                      ? { wholeNumbers: isCountedUnit(unit) }
                      : {}),
                  });
                }}
                className={fieldClass}
              />
              <datalist id="new-product-units">
                {UNIT_SUGGESTIONS.map((unit) => (
                  <option key={unit} value={unit} />
                ))}
              </datalist>
            </Field>
            <Field label="Category (optional)">
              <select
                value={form.category}
                onChange={(event) => update({ category: event.target.value })}
                className={fieldClass}
              >
                <option value="">
                  {categories ? "Uncategorized" : "Loading..."}
                </option>
                {categories?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Field label="New category (optional)">
                <input
                  value={newCategory}
                  maxLength={100}
                  placeholder="e.g. Wiring accessories"
                  onChange={(event) => setNewCategory(event.target.value)}
                  // Add the category instead of saving the product.
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (!busy && !addingCategory) addCategory();
                    }
                  }}
                  className={fieldClass}
                />
              </Field>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={addCategory}
              disabled={busy || addingCategory}
            >
              {addingCategory ? "Adding..." : "Add category"}
            </Button>
          </div>

          <label className="flex items-start gap-3 rounded-lg border border-slate-200 p-3">
            <input
              type="checkbox"
              checked={form.wholeNumbers}
              onChange={(event) => {
                setWholeTouched(true);
                update({ wholeNumbers: event.target.checked });
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300"
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">
                Whole numbers only
              </span>
              <span className="block text-xs text-slate-600">
                For pieces, boxes or bottles. Leave it off for items sold by
                weight, length or volume, such as 1.250 kg or 2.5 m.
              </span>
            </span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Selling price (₹)">
              <input
                value={form.sellingPrice}
                inputMode="decimal"
                maxLength={13}
                onChange={(event) => update({ sellingPrice: event.target.value })}
                className={fieldClass}
              />
            </Field>
            <Field label="Purchase price (₹, optional)">
              <input
                value={form.purchasePrice}
                inputMode="decimal"
                maxLength={13}
                onChange={(event) =>
                  update({ purchasePrice: event.target.value })
                }
                className={fieldClass}
              />
            </Field>
            <Field label="GST rate">
              <select
                value={form.rate}
                onChange={(event) => update({ rate: event.target.value })}
                className={fieldClass}
              >
                {GST_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}%
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Type for GST">
              <select
                value={form.supplyType}
                onChange={(event) => update({ supplyType: event.target.value })}
                className={fieldClass}
              >
                <option value="GOODS">Goods</option>
                <option value="MIXED">Mixed</option>
              </select>
            </Field>
            <Field label="HSN code (optional)">
              <input
                value={form.code}
                inputMode="numeric"
                maxLength={8}
                onChange={(event) =>
                  update({ code: event.target.value.replace(/\D/g, "") })
                }
                className={fieldClass}
              />
            </Field>
            <Field
              label={`In stock now${form.unit.trim() ? ` (${form.unit.trim()})` : ""}`}
              hint={
                forQuote
                  ? "Optional. A quotation doesn't use stock."
                  : "An invoice can't sell more than this."
              }
            >
              <input
                value={form.opening}
                inputMode="decimal"
                maxLength={14}
                placeholder="0"
                onChange={(event) => update({ opening: event.target.value })}
                className={fieldClass}
              />
            </Field>
          </div>

          {form.supplyType === "MIXED" && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
              Balnex can&apos;t work out GST for mixed items, so you can&apos;t
              tax them on a GST tax invoice.
            </p>
          )}

          <p className="text-xs text-slate-600">
            The stock in hand is saved as opening stock in Stock history. Add a
            SKU, description or low stock alert later in Stock.
          </p>

          {problem && <ErrorMessage>{problem}</ErrorMessage>}

          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving..." : "Save and add"}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
