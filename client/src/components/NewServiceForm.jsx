import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import api from "../services/api";
import { PlanLimit } from "./PlanUsage";
import { apiError } from "../lib/shop";
import { SUPPLY_LABELS } from "../lib/invoice";
import { Button, ErrorMessage } from "./ui";

const fieldClass =
  "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

const isAmount = (value) => /^\d+(\.\d{1,2})?$/.test(value.trim());

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-800">
        {label}
      </span>
      {children}
    </label>
  );
}

/** Save a new service, then add it to the invoice. */
export default function NewServiceForm({ onClose, onSaved }) {
  const [categories, setCategories] = useState(null);
  const [form, setForm] = useState({
    name: "",
    supplyType: "SERVICE",
    category: "",
    price: "",
    rate: "",
    code: "",
    description: "",
  });
  const [newCategory, setNewCategory] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const firstField = useRef(null);

  const update = (change) => setForm((current) => ({ ...current, ...change }));

  const loadCategories = useCallback(async () => {
    const { data } = await api.get("/services/categories");
    const active = data.data.filter((item) => item.status === "ACTIVE");
    setCategories(active);
    return active;
  }, []);

  useEffect(() => {
    firstField.current?.focus();
    loadCategories()
      .then((active) => {
        if (active.length === 1) {
          setForm((current) => ({
            ...current,
            category: current.category || String(active[0].id),
          }));
        }
      })
      .catch((err) => setProblem(apiError(err, "Unable to load categories.")));
  }, [loadCategories]);

  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) return setProblem("Enter a category name.");

    setBusy("category");
    setProblem("");
    try {
      await api.post("/services/categories", { category_name: name });
      const active = await loadCategories();
      const added = active.find(
        (item) => item.category_name.toLowerCase() === name.toLowerCase(),
      );
      if (added) update({ category: String(added.id) });
      setNewCategory("");
    } catch (err) {
      setProblem(apiError(err, "Unable to add the category."));
    } finally {
      setBusy("");
    }
    return undefined;
  };

  const save = async (event) => {
    event.preventDefault();

    if (busy) return undefined;
    if (!form.name.trim()) return setProblem("Enter a name.");
    if (!form.category) return setProblem("Choose a category.");
    if (!isAmount(form.price)) return setProblem("Enter a valid price.");
    if (!isAmount(form.rate) || Number(form.rate) > 100) {
      return setProblem("Enter a GST rate from 0 to 100.");
    }
    if (form.code && !/^(\d{4}|\d{6}|\d{8})$/.test(form.code)) {
      return setProblem("The HSN/SAC code must have 4, 6 or 8 digits.");
    }

    setBusy("save");
    setProblem("");
    try {
      const { data } = await api.post("/services", {
        name: form.name.trim(),
        description: form.description.trim() || null,
        supply_type: form.supplyType,
        service_category: "GENERAL",
        hsn_sac_code: form.code || null,
        business_category_id: Number(form.category),
        default_price: form.price.trim(),
        default_tax_rate: form.rate.trim(),
      });
      if (!data.data?.id) throw new Error("Invalid reply");
      onSaved(data.data);
    } catch (err) {
      setProblem(
        apiError(
          err,
          "Balnex couldn't confirm this. Check your service list before you try again.",
        ),
      );
      setBusy("");
    }
    return undefined;
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 sm:p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-service-title"
        className="h-full w-full max-w-lg overflow-y-auto bg-white sm:h-auto sm:max-h-[92dvh] sm:rounded-xl"
      >
        <header className="flex items-center justify-between border-b border-slate-200 py-2 pl-5 pr-2">
          <h3
            id="new-service-title"
            className="text-lg font-semibold text-slate-950"
          >
            New service
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busy)}
            aria-label="Close new service"
            className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <X size={20} />
          </button>
        </header>

        <form onSubmit={save} noValidate className="space-y-4 p-5">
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
            <Field label="Type for GST">
              <select
                value={form.supplyType}
                onChange={(event) => update({ supplyType: event.target.value })}
                className={fieldClass}
              >
                {Object.entries(SUPPLY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Category">
              <select
                value={form.category}
                onChange={(event) => update({ category: event.target.value })}
                className={fieldClass}
              >
                <option value="">
                  {!categories
                    ? "Loading..."
                    : categories.length
                      ? "Choose a category"
                      : "Add one below"}
                </option>
                {categories?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.category_name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Price (₹)">
              <input
                value={form.price}
                inputMode="decimal"
                maxLength={13}
                onChange={(event) => update({ price: event.target.value })}
                className={fieldClass}
              />
            </Field>
            <Field label="GST rate (%), or 0">
              <input
                value={form.rate}
                inputMode="decimal"
                maxLength={6}
                onChange={(event) => update({ rate: event.target.value })}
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

          <Field label="HSN/SAC code (optional)">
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
          <Field label="Description (optional)">
            <textarea
              rows={2}
              value={form.description}
              maxLength={2000}
              onChange={(event) => update({ description: event.target.value })}
              className={fieldClass}
            />
          </Field>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Field label="Add a category (optional)">
                <input
                  value={newCategory}
                  maxLength={100}
                  onChange={(event) => setNewCategory(event.target.value)}
                  // Add the category instead of saving the service.
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (!busy) addCategory();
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
              disabled={Boolean(busy)}
            >
              {busy === "category" ? "Adding..." : "Add category"}
            </Button>
          </div>

          {problem && <ErrorMessage>{problem}</ErrorMessage>}

          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={Boolean(busy)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={Boolean(busy)}>
              {busy === "save" ? "Saving..." : "Save and add"}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
