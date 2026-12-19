import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BadgeCheck, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import { keepDraft } from "../lib/invoiceDraft";
import { addDays, apiError, formatMoney, indiaToday } from "../lib/shop";
import { loadAllProducts } from "../lib/products";
import { saveError, saveSafely } from "../lib/safeSave";
import { useInvoiceTotals } from "../lib/useInvoiceTotals";
import {
  applyTax,
  checkInvoice,
  getAddressNeeds,
  getBillReasons,
  getCustomerAddress,
  getInvoiceTypes,
  needsCustomerState,
  needsDeliveryState,
  newLine,
  REASON_LABELS,
  stateName,
  STATES,
  SUPPLY_LABELS,
  toRequest,
  TREATMENT_LABELS,
  TYPE_LABELS,
} from "../lib/invoice";
import NewProductForm from "./NewProductForm";
import NewServiceForm from "./NewServiceForm";
import ManageServices from "./ManageServices";
import PendingSave from "./PendingSave";
import { PlanLimit } from "./PlanUsage";
import { hasAccess } from "../lib/planUsage";
import { Button, ErrorMessage } from "./ui";

const fieldClass =
  "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-600";

function Field({ label, hint, className = "", children }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-slate-800">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-600">{hint}</span>}
    </label>
  );
}

/** Choose one of a few options. */
function Choice({ legend, options, value, onChange, hideLegend = false }) {
  const name = useId();

  return (
    <fieldset>
      <legend
        className={
          hideLegend
            ? "sr-only"
            : "mb-1 block text-sm font-medium text-slate-800"
        }
      >
        {legend}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([key, label]) => (
          <label
            key={key}
            className={`flex min-h-11 cursor-pointer items-center rounded-lg border px-4 text-sm font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-700 ${
              value === key
                ? "border-brand-700 bg-brand-700 text-white"
                : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
            }`}
          >
            <input
              type="radio"
              name={name}
              checked={value === key}
              onChange={() => onChange(key)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Section({ title, children }) {
  return (
    <section className="space-y-4 border-t border-slate-200 pt-5 first:border-0 first:pt-0">
      <h3 className="font-semibold text-slate-950">{title}</h3>
      {children}
    </section>
  );
}

const isActive = (item) =>
  item.is_active === undefined || Number(item.is_active) === 1;

function hasCompanies(subscription) {
  const end =
    subscription?.status === "TRIALING"
      ? subscription.trial_ends_at
      : subscription?.status === "ACTIVE"
        ? subscription.current_period_ends_at
        : null;

  return (
    Boolean(end) &&
    new Date(end).getTime() > Date.now() &&
    hasAccess(subscription, "COMPANIES")
  );
}

function CustomerSearch({ type, onChoose, onAdd }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    // Ignore replies to older searches.
    let active = true;
    const timer = setTimeout(
      async () => {
        try {
          const { data } = await api.get("/customers/search", {
            params: { search: search.trim(), type, page, limit: 20 },
          });
          if (!active) return;
          setResult((current) => ({
            customers:
              page === 1
                ? data.data
                : [...(current?.customers || []), ...data.data],
            hasMore: Boolean(data.pagination?.hasMore),
          }));
          setError("");
        } catch (err) {
          if (active) setError(apiError(err, "Unable to load customers."));
        }
      },
      page === 1 ? 250 : 0,
    );

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, type, page]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search
          size={17}
          aria-hidden="true"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
        />
        <input
          type="search"
          value={search}
          maxLength={100}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          // Don't create the invoice when the user presses Enter to search.
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          aria-label="Search name, phone or GSTIN"
          placeholder="Search name, phone or GSTIN"
          className={`${fieldClass} pl-10`}
        />
      </div>

      {error && <ErrorMessage>{error}</ErrorMessage>}

      <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {result?.customers.map((customer) => (
          <li key={customer.id}>
            <button
              type="button"
              onClick={() => onChoose(customer)}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-brand-50"
            >
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold text-slate-950">
                  {customer.name}
                </span>
                <span className="block text-xs text-slate-600">
                  {customer.phone || "No phone"}
                </span>
              </span>
              <span className="shrink-0 text-xs text-slate-700">
                {customer.gstin ? "GST registered" : "No GSTIN"}
              </span>
            </button>
          </li>
        ))}
        {!result && !error && (
          <li className="p-3 text-sm text-slate-600">Loading...</li>
        )}
        {result?.customers.length === 0 && (
          <li className="p-3 text-sm text-slate-600">
            {search.trim() ? "Nothing matches." : "None yet."}
          </li>
        )}
        {result?.hasMore && (
          <li>
            <button
              type="button"
              onClick={() => setPage((current) => current + 1)}
              className="min-h-11 w-full text-sm font-semibold text-brand-700 hover:bg-brand-50"
            >
              Show more
            </button>
          </li>
        )}
      </ul>

      <button
        type="button"
        onClick={() => onAdd(type)}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:underline"
      >
        {type === "COMPANY" ? "Add a company" : "Add a customer"}
      </button>
    </div>
  );
}

/** Show the billing details that will be saved on the invoice. */
function CustomerDetails({
  customer,
  needsState,
  needsAddress,
  // The address being edited, or null.
  addressDraft,
  onAddressDraft,
  onChange,
  onUpdate,
}) {
  const [state, setState] = useState("");
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const isCompany = customer.customer_type === "COMPANY";
  const verified = customer.gst_verification_status === "VERIFIED";

  const address = getCustomerAddress(customer);
  const usesRegistered = Boolean(
    customer.gstin && customer.gst_registered_address,
  );
  const editingAddress =
    !usesRegistered && (addressDraft !== null || (needsAddress && !address));

  const saveState = async () => {
    setSaving("state");
    setError("");
    try {
      const details = { state_code: state, state_name: stateName(state) };
      await api.patch(`/customers/${customer.id}/state`, details);
      onUpdate(details);
    } catch (err) {
      setError(apiError(err, "Unable to save the state."));
    } finally {
      setSaving("");
    }
  };

  const saveAddress = async () => {
    setSaving("address");
    setError("");
    try {
      const { data } = await api.patch(`/customers/${customer.id}/address`, {
        billing_address: addressDraft,
      });
      onUpdate({ billing_address: data.data.billing_address });
      onAddressDraft(null);
    } catch (err) {
      setError(apiError(err, "Unable to save the address."));
    } finally {
      setSaving("");
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words font-semibold text-slate-950">
            {customer.name}
          </p>
          <p className="text-sm text-slate-700">
            {isCompany ? "Company" : "Individual"}
            {customer.phone ? `, ${customer.phone}` : ""}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={onChange}
          disabled={Boolean(saving)}
        >
          Change
        </Button>
      </div>

      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-slate-600">GSTIN</dt>
          <dd className="flex flex-wrap items-center gap-1.5 font-medium text-slate-950">
            {customer.gstin || "Not GST registered"}
            {customer.gstin && verified && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-800">
                <BadgeCheck size={15} aria-hidden="true" /> Verified
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-slate-600">State</dt>
          <dd className="font-medium text-slate-950">
            {customer.state_code
              ? `${customer.state_name || stateName(customer.state_code)} (${customer.state_code})`
              : "Not added"}
          </dd>
        </div>
        {customer.gst_legal_name && (
          <div>
            <dt className="text-slate-600">Legal name</dt>
            <dd className="break-words font-medium text-slate-950">
              {customer.gst_legal_name}
            </dd>
          </div>
        )}
        <div>
          <dt className="text-slate-600">
            {usesRegistered ? "Registered address" : "Billing address"}
          </dt>
          <dd className="whitespace-pre-line break-words font-medium text-slate-950">
            {address || "Not added"}
          </dd>
        </div>
      </dl>

      {!usesRegistered && !editingAddress && (
        <Button
          type="button"
          variant="secondary"
          className="mt-3"
          onClick={() => onAddressDraft(address)}
        >
          {address ? "Change address" : "Add address"}
        </Button>
      )}

      {editingAddress && (
        <div className="mt-4 space-y-3">
          <Field
            label="Customer's address"
            hint={
              needsAddress
                ? "Required for this invoice. Also saved for future invoices."
                : "Optional. Add it if the customer asks. Also saved for future invoices."
            }
          >
            <textarea
              rows={3}
              maxLength={500}
              value={addressDraft ?? ""}
              onChange={(event) => onAddressDraft(event.target.value)}
              placeholder="Building, street, city and PIN code"
              disabled={saving === "address"}
              className={fieldClass}
            />
          </Field>
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={saveAddress}
              disabled={!addressDraft?.trim() || Boolean(saving)}
            >
              {saving === "address" ? "Saving..." : "Save address"}
            </Button>
            {addressDraft !== null && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => onAddressDraft(null)}
                disabled={Boolean(saving)}
              >
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}

      {customer.gstin && !verified && (
        <p className="mt-3 text-sm text-amber-900">
          This GSTIN isn&apos;t verified. Verify it in{" "}
          {isCompany ? "Companies" : "Customers"} before creating a GST tax
          invoice, then choose this customer again.
        </p>
      )}

      {needsState && !customer.state_code && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field
            label="Customer's state"
            hint="Needed for this invoice"
            className="flex-1"
          >
            <select
              value={state}
              onChange={(event) => setState(event.target.value)}
              className={fieldClass}
            >
              <option value="">Choose a state</option>
              {STATES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </Field>
          <Button
            type="button"
            onClick={saveState}
            disabled={!state || Boolean(saving)}
            className="sm:mb-5"
          >
            {saving === "state" ? "Saving..." : "Save state"}
          </Button>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <ErrorMessage>{error}</ErrorMessage>
        </div>
      )}
    </div>
  );
}

function ItemCard({
  // From the API. This is undefined while it loads, and null if the quantity or
  // price isn't valid.
  amount,
  line,
  index,
  canRemove,
  invoiceType,
  services,
  products,
  onKind,
  onItem,
  onChange,
  onTreatment,
  onRemove,
  onNewService,
  onManageServices,
  onNewProduct,
  onServiceType,
}) {
  const [typeError, setTypeError] = useState("");
  const [savingType, setSavingType] = useState(false);
  const usesGst = invoiceType !== "NON_GST_INVOICE";
  const isGst = invoiceType === "GST_TAX_INVOICE";
  const product = products.find((item) => Number(item.id) === line.itemId);
  const service =
    line.kind === "SERVICE"
      ? services.find((item) => Number(item.id) === line.itemId)
      : null;
  // Saved without a price: the price is typed for each invoice.
  const typesPrice = Boolean(service) && service.default_price == null;
  const ready = line.kind === "OTHER" || line.itemId;

  // The API never uses a GST rate of 0 for a taxable item.
  const treatments = Object.entries(TREATMENT_LABELS).filter(
    ([key]) =>
      key !== "TAXABLE" || !product || Number(product.gst_rate) > 0,
  );

  const chooseServiceType = async (supplyType) => {
    setSavingType(true);
    setTypeError("");
    try {
      await onServiceType(line, supplyType);
    } catch (err) {
      setTypeError(apiError(err, "Unable to save the type."));
    } finally {
      setSavingType(false);
    }
  };

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold text-slate-950">Item {index + 1}</h4>
        {canRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-rose-800 hover:bg-rose-50"
          >
            <Trash2 size={16} aria-hidden="true" />
            Remove
            <span className="sr-only">item {index + 1}</span>
          </button>
        )}
      </div>

      <Choice
        legend={`Type of item ${index + 1}`}
        hideLegend
        value={line.kind}
        onChange={onKind}
        options={[
          ["SERVICE", "Service"],
          ["PRODUCT", "Product"],
          ...(usesGst ? [] : [["OTHER", "Other item"]]),
        ]}
      />

      {line.kind === "SERVICE" && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Service" className="min-w-0 flex-1">
            <select
              value={line.itemId || ""}
              onChange={(event) => onItem(event.target.value)}
              className={fieldClass}
            >
              <option value="">
                {services.length ? "Choose a service" : "No services yet"}
              </option>
              {services.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} –{" "}
                  {item.default_price == null
                    ? "price on invoice"
                    : formatMoney(item.default_price)}
                </option>
              ))}
            </select>
          </Field>
          <Button type="button" variant="secondary" onClick={onNewService}>
            <Plus size={17} /> New service
          </Button>
          {services.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              onClick={onManageServices}
            >
              <Pencil size={16} /> Manage
            </Button>
          )}
        </div>
      )}

      {line.kind === "PRODUCT" && (
        <div className="space-y-1">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Field label="Product" className="min-w-0 flex-1">
              <select
                value={line.itemId || ""}
                onChange={(event) => onItem(event.target.value)}
                className={fieldClass}
              >
                <option value="">
                  {products.length ? "Choose a product" : "No products yet"}
                </option>
                {products.map((item) => {
                  const left = Number(item.stock_quantity);

                  return (
                    <option
                      key={item.id}
                      value={item.id}
                      disabled={left <= 0 && Number(item.id) !== line.itemId}
                    >
                      {item.name}
                      {item.sku ? ` (${item.sku})` : ""} –{" "}
                      {formatMoney(item.selling_price)},{" "}
                      {left > 0 ? `${left} ${item.unit} left` : "out of stock"}
                    </option>
                  );
                })}
              </select>
            </Field>
            <Button type="button" variant="secondary" onClick={onNewProduct}>
              <Plus size={17} /> New product
            </Button>
          </div>
          {(product || !products.length) && (
            <p className="text-xs text-slate-600">
              {product
                ? `${Number(product.stock_quantity)} ${product.unit} in stock`
                : "No products yet. Add one with New product."}
            </p>
          )}
        </div>
      )}

      {line.kind === "SERVICE" && line.itemId && usesGst && !line.supplyType && (
        <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <p>
            For GST, choose what this service is. This is saved for future
            invoices. If you aren&apos;t sure, ask your accountant.
          </p>
          <div className="flex flex-wrap gap-2">
            {["SERVICE", "GOODS"].map((type) => (
              <Button
                key={type}
                type="button"
                variant="secondary"
                disabled={savingType}
                onClick={() => chooseServiceType(type)}
              >
                {SUPPLY_LABELS[type]}
              </Button>
            ))}
          </div>
          {typeError && <p role="alert">{typeError}</p>}
        </div>
      )}

      {ready && (
        <div className="grid gap-4 sm:grid-cols-6">
          <Field label="Description" className="sm:col-span-4">
            <input
              value={line.description}
              maxLength={255}
              onChange={(event) =>
                onChange({ description: event.target.value })
              }
              className={fieldClass}
            />
          </Field>
          <Field label="HSN/SAC code" className="sm:col-span-2">
            <input
              value={line.hsn}
              inputMode="numeric"
              maxLength={8}
              // The API uses the code saved with the service or product.
              disabled={line.kind !== "OTHER"}
              placeholder={line.kind === "OTHER" ? "Optional" : "Not added"}
              onChange={(event) =>
                onChange({ hsn: event.target.value.replace(/\D/g, "") })
              }
              className={fieldClass}
            />
          </Field>
          <Field label="Quantity" className="sm:col-span-2">
            <input
              value={line.quantity}
              inputMode="decimal"
              maxLength={11}
              onChange={(event) => onChange({ quantity: event.target.value })}
              className={fieldClass}
            />
          </Field>
          <Field label="Price for one (₹)" className="sm:col-span-2">
            <input
              value={line.price}
              inputMode="decimal"
              maxLength={13}
              placeholder={typesPrice ? "Enter this job's price" : undefined}
              onChange={(event) => onChange({ price: event.target.value })}
              className={fieldClass}
            />
          </Field>
          <div className="sm:col-span-2">
            <p className="mb-1 text-sm font-medium text-slate-800">
              {isGst ? "Amount before GST" : "Amount"}
            </p>
            <p className="flex min-h-11 items-center text-lg font-bold text-slate-950">
              {amount === undefined
                ? "..."
                : amount === null
                  ? "—"
                  : formatMoney(amount)}
            </p>
          </div>

          {isGst && (
            <>
              <Field label="Tax type" className="sm:col-span-3">
                <select
                  value={line.treatment}
                  onChange={(event) => onTreatment(event.target.value)}
                  className={fieldClass}
                >
                  <option value="">Choose a tax type</option>
                  {treatments.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              {line.treatment === "TAXABLE" && (
                <Field
                  label="GST rate (%)"
                  className="sm:col-span-3"
                  hint={
                    product
                      ? "To change this, edit the product in Stock."
                      : undefined
                  }
                >
                  <input
                    value={line.taxRate}
                    inputMode="decimal"
                    maxLength={6}
                    // The API always uses a product's saved GST rate.
                    disabled={Boolean(product)}
                    onChange={(event) =>
                      onChange({ taxRate: event.target.value })
                    }
                    className={fieldClass}
                  />
                </Field>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Show the totals from the API. */
function Totals({ totals, error, onRetry, isGst, advance }) {
  if (error) return <ErrorMessage onRetry={onRetry}>{error}</ErrorMessage>;

  const rows = totals
    ? [
        ["Subtotal", totals.subtotal],
        totals.discount > 0 && ["Discount", -totals.discount],
        isGst &&
          totals.discount > 0 && ["After discount", totals.after_discount],
        totals.cgst_total > 0 && ["CGST", totals.cgst_total],
        totals.sgst_total > 0 && ["SGST", totals.sgst_total],
        totals.igst_total > 0 && ["IGST", totals.igst_total],
      ].filter(Boolean)
    : [];

  return (
    <dl
      className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm"
      aria-live="polite"
      aria-busy={!totals}
    >
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-slate-700">{label}</dt>
          <dd className="font-medium text-slate-950">{formatMoney(value)}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-4 border-t border-slate-300 pt-3 text-lg font-bold text-slate-950 first:border-0 first:pt-0">
        <dt>Total</dt>
        <dd>
          {!totals
            ? "Updating..."
            : totals.total === null
              ? "—"
              : formatMoney(totals.total)}
        </dd>
      </div>
      {advance > 0 && totals?.total > 0 && (
        <>
          <div className="flex justify-between gap-4 text-violet-800">
            <dt>From advance</dt>
            <dd className="font-medium">
              {formatMoney(-Math.min(advance, totals.total))}
            </dd>
          </div>
          <div className="flex justify-between gap-4 font-bold text-slate-950">
            <dt>Left to pay</dt>
            <dd>{formatMoney(Math.max(0, totals.total - advance))}</dd>
          </div>
        </>
      )}
      {totals?.message && (
        <p className="text-sm text-amber-900">{totals.message}</p>
      )}
    </dl>
  );
}

// How long a new quotation is valid for, unless the shop changes it.
const QUOTE_VALID_DAYS = 15;

/**
 * The New invoice form. With mode "quote" it saves a quotation instead: no
 * stock check or plan limit, and "Valid till" in place of the due date. With
 * `quotation`, it makes a bill from that quote, filled in from it. With
 * `draft`, it opens again as it was before the user went to add a customer.
 */
export default function InvoiceForm({
  initialCustomerId,
  onClose,
  onCreated,
  mode = "invoice",
  quotation = null,
  draft = null,
}) {
  const navigate = useNavigate();
  // After adding a customer, choose that one. Otherwise the user had none.
  const startCustomerId = draft ? draft.newCustomerId : initialCustomerId;
  const isQuote = mode === "quote";
  const noun = isQuote ? "quotation" : "invoice";
  const [options, setOptions] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [customerType, setCustomerType] = useState(
    draft?.customerType || "INDIVIDUAL",
  );
  const [customer, setCustomer] = useState(null);
  const [addressDraft, setAddressDraft] = useState(null);
  const [form, setForm] = useState(() =>
    draft?.form
      ? draft.form
      : quotation?.form
      ? // A bill made from a quote is dated today, with the usual due date.
        { ...quotation.form, invoiceDate: indiaToday(), dueDate: "" }
      : {
          invoiceType: "",
          billReason: "",
          invoiceDate: indiaToday(),
          dueDate: isQuote ? addDays(indiaToday(), QUOTE_VALID_DAYS) : "",
          deliveryState: "",
          deliveryAddress: "",
          discount: "",
          lines: [newLine()],
        },
  );
  // The item that a new service will be added to.
  const [serviceLine, setServiceLine] = useState(null);
  // The saved services dialog, and the service being edited from it.
  const [managing, setManaging] = useState(false);
  const [editingService, setEditingService] = useState(null);
  // The item that a new product will be added to.
  const [productLine, setProductLine] = useState(null);
  // After the first try, check again with every change. This clears each
  // message as soon as its problem is fixed.
  const [tried, setTried] = useState(false);
  const [failed, setFailed] = useState("");
  const [saving, setSaving] = useState(false);
  // What this customer paid ahead, as { customerId, amount }.
  const [advance, setAdvance] = useState(null);
  const [useAdvance, setUseAdvance] = useState(true);
  const closeButton = useRef(null);

  const customerId = customer ? Number(customer.id) : null;

  useEffect(() => {
    if (!customerId || isQuote) return undefined;
    let current = true;

    api
      .get(`/invoices/customer/${customerId}/advance`)
      .then(({ data }) => {
        if (!current) return;
        setAdvance({ customerId, amount: Number(data.data.advance) || 0 });
        setUseAdvance(true);
      })
      // The bill can still be made. The API takes the advance off anyway.
      .catch(() => {});

    return () => {
      current = false;
    };
  }, [customerId, isQuote]);

  const advanceAmount =
    !isQuote && advance?.customerId === customerId ? advance.amount : 0;

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [settings, services, products, plan, customers] =
        await Promise.all([
          api.get("/settings"),
          api.get("/services"),
          loadAllProducts(),
          // Without a plan check, the form still works for individuals.
          api.get("/subscriptions/current").catch(() => null),
          startCustomerId ? api.get("/customers") : null,
        ]);
      const types = getInvoiceTypes(
        settings.data.data?.gst_registration_type,
      );
      const initial = customers?.data.data.find(
        (item) => Number(item.id) === Number(startCustomerId),
      );

      setOptions({
        settings: settings.data.data,
        services: services.data.data.filter(isActive),
        products: products.filter(isActive),
        types,
        companies: hasCompanies(plan?.data.subscription),
      });
      const stock = new Map(
        products.map((item) => [Number(item.id), Number(item.stock_quantity) || 0]),
      );
      setForm((current) => ({
        ...current,
        invoiceType: current.invoiceType || types[0] || "",
        // Stock may have changed since the quote was made.
        lines: current.lines.map((line) =>
          line.kind === "PRODUCT"
            ? { ...line, available: stock.get(line.itemId) ?? 0 }
            : line,
        ),
      }));
      if (initial) {
        setCustomer(initial);
        setCustomerType(initial.customer_type || "INDIVIDUAL");
      }
    } catch (err) {
      setLoadError(
        apiError(err, "Unable to load what's needed for an invoice."),
      );
    }
  }, [startCustomerId]);

  useEffect(() => {
    load();
    closeButton.current?.focus();
  }, [load]);

  const update = (change) => setForm((current) => ({ ...current, ...change }));

  const changeCustomer = () => {
    setCustomer(null);
    // Don't use this customer's delivery address for someone else.
    setAddressDraft(null);
    update({ deliveryAddress: "" });
  };

  const updateLine = (key, change) =>
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line) =>
        line.key === key
          ? typeof change === "function"
            ? change(line, current)
            : { ...line, ...change }
          : line,
      ),
    }));

  // Keep this form while the user adds a customer or company, then come back.
  const addCustomer = (type) => {
    if (saving) return;
    navigate(
      keepDraft(
        {
          page: isQuote || quotation ? "/quotations" : "/invoices",
          mode,
          quotation,
          customerType: type,
          form: {
            ...form,
            lines: form.lines.map(({ available: _available, ...line }) => line),
          },
        },
        type,
      ),
    );
  };

  const close = () => {
    const started = customer || form.lines.some((line) => line.kind);

    if (saving) return;
    if (
      started &&
      !window.confirm(`Close this ${noun}? Your changes will be lost.`)
    ) {
      return;
    }
    onClose();
  };

  const services = options?.services || [];
  const products = options?.products || [];
  const settings = options?.settings;
  const reasons = getBillReasons(settings?.gst_registration_type);

  const findRate = (line) => {
    const saved =
      line.kind === "SERVICE"
        ? services.find((item) => Number(item.id) === line.itemId)
            ?.default_tax_rate
        : products.find((item) => Number(item.id) === line.itemId)?.gst_rate;
    return Number(saved) || 0;
  };

  const changeType = (invoiceType, billReason) =>
    setForm((current) => ({
      ...current,
      invoiceType,
      billReason,
      lines: current.lines.map((line) =>
        line.kind === "OTHER" && invoiceType !== "NON_GST_INVOICE"
          ? { ...newLine(), key: line.key }
          : line.kind
            ? applyTax(line, invoiceType, billReason, findRate(line))
            : line,
      ),
    }));

  const applyService = (key, service) =>
    updateLine(key, (line, current) =>
      applyTax(
        {
          ...newLine("SERVICE"),
          key,
          quantity: line.quantity,
          itemId: Number(service.id),
          description: service.name,
          hsn: service.hsn_sac_code || "",
          price: String(service.default_price ?? ""),
          supplyType: service.supply_type || "",
        },
        current.invoiceType,
        current.billReason,
        Number(service.default_tax_rate) || 0,
      ),
    );

  const chooseItem = (line, id) => {
    if (!id) return updateLine(line.key, { ...newLine(line.kind), key: line.key });

    if (line.kind === "SERVICE") {
      const service = services.find((item) => String(item.id) === id);
      if (service) applyService(line.key, service);
      return undefined;
    }

    const product = products.find((item) => String(item.id) === id);
    if (product) applyProduct(line.key, product);
    return undefined;
  };

  const applyProduct = (key, product) =>
    updateLine(key, (current, currentForm) =>
      applyTax(
        {
          ...newLine("PRODUCT"),
          key,
          quantity: current.quantity,
          itemId: Number(product.id),
          description: product.name,
          hsn: product.hsn_code || "",
          price: String(product.selling_price ?? ""),
          available: Number(product.stock_quantity) || 0,
          supplyType: product.supply_type || "",
        },
        currentForm.invoiceType,
        currentForm.billReason,
        Number(product.gst_rate) || 0,
      ),
    );

  // Save what an older service is, so it can be used on GST invoices.
  const saveServiceType = async (line, supplyType) => {
    await api.patch(`/services/${line.itemId}`, {
      supply_type: supplyType,
      service_category: "GENERAL",
    });
    setOptions((current) => ({
      ...current,
      services: current.services.map((item) =>
        Number(item.id) === line.itemId
          ? { ...item, supply_type: supplyType, service_category: "GENERAL" }
          : item,
      ),
    }));
    setForm((current) => ({
      ...current,
      lines: current.lines.map((item) =>
        item.kind === "SERVICE" && item.itemId === line.itemId
          ? { ...item, supplyType }
          : item,
      ),
    }));
  };

  const context = {
    customerId: customer ? Number(customer.id) : null,
    customerState: customer?.state_code || "",
    shopState: settings?.state_code || "",
    gstinNotVerified:
      Boolean(customer?.gstin) &&
      customer.gst_verification_status !== "VERIFIED",
    hasGstin: Boolean(customer?.gstin),
    customerAddress: getCustomerAddress(customer),
  };
  const isGst = form.invoiceType === "GST_TAX_INVOICE";
  const {
    totals,
    lastTotals,
    error: totalsError,
    reload: reloadTotals,
  } = useInvoiceTotals(form, context, Boolean(options));
  // Use the last totals, so fields don't disappear while new ones load.
  const needs = getAddressNeeds(form, context, lastTotals);
  const check = () => {
    if (addressDraft?.trim()) {
      return "Save the customer's address, or cancel your change, first.";
    }
    if (!isQuote) return checkInvoice(form, context, totals);
    if (form.dueDate && form.dueDate < form.invoiceDate) {
      return "The valid-till date can't be before the quote date.";
    }
    // A quote doesn't use stock, so don't check it.
    return checkInvoice(
      {
        ...form,
        dueDate: "",
        lines: form.lines.map((line) => ({ ...line, available: Infinity })),
      },
      context,
      totals,
    );
  };
  const problem = (tried && check()) || failed;

  const submit = async (event) => {
    event.preventDefault();

    setTried(true);
    setFailed("");
    if (saving || check()) return;
    // Only save a total that the user has seen.
    if (!totals) {
      setFailed("Wait for the total to update, then try again.");
      return;
    }

    setSaving(true);
    try {
      const request = toRequest(form, context, totals);
      const response = isQuote
        ? await saveSafely("quote", {
            path: "/quotations",
            label: `${formatMoney(totals.total)} quotation for ${customer.name}`,
            body: {
              ...request,
              quote_date: form.invoiceDate,
              valid_until: form.dueDate || null,
              // Kept so "Make invoice" can fill in this form.
              form: {
                ...form,
                lines: form.lines.map(({ available: _available, ...line }) => line),
              },
            },
          })
        : await saveSafely("invoice", {
            path: "/invoices",
            label: `${formatMoney(totals.total)} invoice for ${customer.name}`,
            body: {
              ...request,
              ...(quotation ? { quotation_id: Number(quotation.id) } : {}),
              ...(useAdvance ? {} : { use_advance: false }),
            },
          });
      await onCreated(response);
    } catch (err) {
      setFailed(saveError(err, `Unable to create the ${noun}.`));
      // The total may have changed since it was shown.
      reloadTotals();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 sm:p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="invoice-form-title"
        className="flex h-full w-full max-w-3xl flex-col overflow-hidden bg-white sm:h-auto sm:max-h-[92dvh] sm:rounded-xl"
      >
        <header className="flex items-center justify-between border-b border-slate-200 py-2 pl-5 pr-2">
          <h2
            id="invoice-form-title"
            className="text-lg font-semibold text-slate-950"
          >
            {isQuote
              ? "New quotation"
              : quotation
                ? `New invoice from ${quotation.quote_number}`
                : "New invoice"}
          </h2>
          <button
            ref={closeButton}
            type="button"
            onClick={close}
            disabled={saving}
            aria-label="Close"
            className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <X size={20} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {loadError && (
            <ErrorMessage onRetry={load}>{loadError}</ErrorMessage>
          )}
          {!options && !loadError && (
            <p className="text-sm text-slate-600">Loading...</p>
          )}
          {options && !options.types.length && (
            <ErrorMessage>
              Save your GST registration in Settings before creating {isQuote ? "a quotation" : "an invoice"}.
            </ErrorMessage>
          )}

          {options && options.types.length > 0 && (
            <form
              id="invoice-form"
              onSubmit={submit}
              noValidate
              className="space-y-6"
            >
              <PendingSave kind={isQuote ? "quote" : "invoice"} onSaved={onCreated} />
              {!isQuote && <PlanLimit limit="invoices" />}

              <Section title="Customer">
                {customer ? (
                  <CustomerDetails
                    key={customer.id}
                    customer={customer}
                    needsState={
                      isGst && (needsCustomerState(form) || needs.state)
                    }
                    needsAddress={needs.address}
                    addressDraft={addressDraft}
                    onAddressDraft={setAddressDraft}
                    onChange={changeCustomer}
                    onUpdate={(details) =>
                      setCustomer((current) => ({ ...current, ...details }))
                    }
                  />
                ) : (
                  <>
                    {options.companies && (
                      <Choice
                        legend="Customer type"
                        value={customerType}
                        onChange={setCustomerType}
                        options={[
                          ["INDIVIDUAL", "Individual"],
                          ["COMPANY", "Company"],
                        ]}
                      />
                    )}
                    <CustomerSearch
                      key={customerType}
                      type={options.companies ? customerType : "INDIVIDUAL"}
                      onChoose={setCustomer}
                      onAdd={addCustomer}
                    />
                  </>
                )}
              </Section>

              <Section title="Invoice">
                {options.types.length > 1 && (
                  <Choice
                    legend="Invoice type"
                    value={form.invoiceType}
                    onChange={(type) =>
                      changeType(
                        type,
                        type === "BILL_OF_SUPPLY" && reasons.length === 1
                          ? reasons[0]
                          : "",
                      )
                    }
                    options={options.types.map((type) => [
                      type,
                      TYPE_LABELS[type],
                    ])}
                  />
                )}
                {form.invoiceType === "BILL_OF_SUPPLY" && (
                  <Choice
                    legend="Reason"
                    value={form.billReason}
                    onChange={(reason) => changeType("BILL_OF_SUPPLY", reason)}
                    options={reasons.map((reason) => [
                      reason,
                      REASON_LABELS[reason],
                    ])}
                  />
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={isQuote ? "Quote date" : "Invoice date"}>
                    <input
                      type="date"
                      value={form.invoiceDate}
                      onChange={(event) =>
                        update({ invoiceDate: event.target.value })
                      }
                      className={fieldClass}
                    />
                  </Field>
                  <Field
                    label={isQuote ? "Valid till (optional)" : "Due date (optional)"}
                    hint={
                      isQuote
                        ? "After this date the quotation shows as expired."
                        : `If empty: ${Number(settings.default_due_days) || 0} days after the invoice date`
                    }
                  >
                    <input
                      type="date"
                      min={form.invoiceDate}
                      value={form.dueDate}
                      onChange={(event) =>
                        update({ dueDate: event.target.value })
                      }
                      className={fieldClass}
                    />
                  </Field>
                </div>
              </Section>

              <Section title="Items">
                {form.lines.map((line, index) => (
                  <ItemCard
                    key={line.key}
                    line={line}
                    index={index}
                    amount={totals ? totals.line_amounts[index] : undefined}
                    canRemove={form.lines.length > 1}
                    invoiceType={form.invoiceType}
                    services={services}
                    products={products}
                    onKind={(kind) =>
                      updateLine(line.key, (_line, current) =>
                        kind === "OTHER"
                          ? applyTax(
                              { ...newLine(kind), key: line.key },
                              current.invoiceType,
                              current.billReason,
                              0,
                            )
                          : { ...newLine(kind), key: line.key },
                      )
                    }
                    onItem={(id) => chooseItem(line, id)}
                    onChange={(change) => updateLine(line.key, change)}
                    onTreatment={(treatment) =>
                      updateLine(line.key, {
                        treatment,
                        taxRate:
                          treatment === "TAXABLE"
                            ? String(findRate(line) || "")
                            : "0",
                      })
                    }
                    onRemove={() =>
                      setForm((current) => ({
                        ...current,
                        lines: current.lines.filter(
                          (item) => item.key !== line.key,
                        ),
                      }))
                    }
                    onNewService={() => setServiceLine(line.key)}
                    onManageServices={() => setManaging(true)}
                    onNewProduct={() => setProductLine(line.key)}
                    onServiceType={saveServiceType}
                  />
                ))}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      lines: [...current.lines, newLine()],
                    }))
                  }
                >
                  <Plus size={17} /> Add item
                </Button>
              </Section>

              <Section title="Total">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-4">
                    {isGst && needsDeliveryState(form) && (
                      <Field
                        label="Delivery state"
                        hint="Where the goods are delivered"
                      >
                        <select
                          value={form.deliveryState}
                          onChange={(event) =>
                            update({ deliveryState: event.target.value })
                          }
                          className={fieldClass}
                        >
                          <option value="">Choose a state</option>
                          {STATES.map(([code, name]) => (
                            <option key={code} value={code}>
                              {name} ({code})
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                    {isGst && needsDeliveryState(form) && (
                      <Field
                        label={
                          needs.delivery
                            ? "Delivery address"
                            : "Delivery address (optional)"
                        }
                        hint={
                          needs.delivery
                            ? "Required because the goods are going to a different state from the customer's address"
                            : needs.isLarge
                              ? "If empty, the customer's address is used"
                              : "Add it if it's different or the customer asks"
                        }
                      >
                        <textarea
                          rows={3}
                          maxLength={500}
                          value={form.deliveryAddress}
                          onChange={(event) =>
                            update({ deliveryAddress: event.target.value })
                          }
                          placeholder="Building, street, city and PIN code"
                          className={fieldClass}
                        />
                      </Field>
                    )}
                    <Field
                      label="Discount (₹)"
                      hint={
                        isGst
                          ? "Taken off before GST is added"
                          : "For the whole invoice"
                      }
                    >
                      <input
                        value={form.discount}
                        inputMode="decimal"
                        maxLength={13}
                        placeholder="0"
                        onChange={(event) =>
                          update({ discount: event.target.value })
                        }
                        className={fieldClass}
                      />
                    </Field>
                  </div>
                  {advanceAmount > 0 && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-950">
                      <input
                        type="checkbox"
                        checked={useAdvance}
                        onChange={(event) => setUseAdvance(event.target.checked)}
                        className="mt-0.5 h-4 w-4"
                      />
                      <span>
                        <strong>
                          Use the {formatMoney(advanceAmount)} advance
                        </strong>{" "}
                        {customer.name} already paid.
                      </span>
                    </label>
                  )}
                  <Totals
                    advance={useAdvance ? advanceAmount : 0}
                    totals={totals}
                    error={totalsError}
                    onRetry={reloadTotals}
                    isGst={isGst}
                  />
                </div>
              </Section>
            </form>
          )}
        </div>

        {options && options.types.length > 0 && (
          <footer className="space-y-3 border-t border-slate-200 p-4">
            {problem && <ErrorMessage>{problem}</ErrorMessage>}
            <div className="flex justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={close}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" form="invoice-form" disabled={saving}>
                {saving
                  ? isQuote
                    ? "Saving..."
                    : "Creating..."
                  : isQuote
                    ? "Save quotation"
                    : "Create invoice"}
              </Button>
            </div>
          </footer>
        )}
      </section>

      {serviceLine && (
        <NewServiceForm
          onClose={() => setServiceLine(null)}
          onSaved={(service) => {
            setOptions((current) => ({
              ...current,
              services: [
                ...current.services.filter(
                  (item) => Number(item.id) !== Number(service.id),
                ),
                service,
              ],
            }));
            applyService(serviceLine, service);
            setServiceLine(null);
          }}
        />
      )}

      {managing && (
        <ManageServices
          services={services}
          onClose={() => setManaging(false)}
          onEdit={(service) => setEditingService(service)}
          onDeleted={(service) => {
            const id = Number(service.id);
            setOptions((current) => ({
              ...current,
              services: current.services.filter(
                (item) => Number(item.id) !== id,
              ),
            }));
            // A deleted service can't go on a new invoice, so clear it from
            // this one's items.
            setForm((current) => ({
              ...current,
              lines: current.lines.map((line) =>
                line.kind === "SERVICE" && line.itemId === id
                  ? {
                      ...newLine("SERVICE"),
                      key: line.key,
                      quantity: line.quantity,
                    }
                  : line,
              ),
            }));
          }}
        />
      )}

      {editingService && (
        <NewServiceForm
          service={editingService}
          onClose={() => setEditingService(null)}
          onSaved={(service) => {
            const id = Number(service.id);
            setOptions((current) => ({
              ...current,
              services: current.services.map((item) =>
                Number(item.id) === id ? service : item,
              ),
            }));
            // Items on this invoice show the new name and code. Their price
            // and GST stay as they are.
            setForm((current) => ({
              ...current,
              lines: current.lines.map((line) =>
                line.kind === "SERVICE" && line.itemId === id
                  ? {
                      ...line,
                      description: service.name,
                      hsn: service.hsn_sac_code || "",
                      supplyType: service.supply_type || "",
                    }
                  : line,
              ),
            }));
            setEditingService(null);
          }}
        />
      )}

      {productLine && (
        <NewProductForm
          forQuote={isQuote}
          onClose={() => setProductLine(null)}
          onSaved={(product) => {
            setOptions((current) => ({
              ...current,
              products: [
                ...current.products.filter(
                  (item) => Number(item.id) !== Number(product.id),
                ),
                product,
              ],
            }));
            applyProduct(productLine, product);
            setProductLine(null);
          }}
        />
      )}
    </div>
  );
}
