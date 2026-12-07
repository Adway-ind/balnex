// Invoice rules that match the API. The mobile app has the same rules in
// src/lib/invoice.ts, so change both together. The API checks everything again.
// Don't calculate totals or GST here. useInvoiceTotals gets them from the API.

const TYPES = {
  REGULAR: ["GST_TAX_INVOICE", "NON_GST_INVOICE", "BILL_OF_SUPPLY"],
  COMPOSITION: ["NON_GST_INVOICE", "BILL_OF_SUPPLY"],
  NOT_REGISTERED: ["NON_GST_INVOICE"],
};

export const TYPE_LABELS = {
  GST_TAX_INVOICE: "GST tax invoice",
  NON_GST_INVOICE: "Non-GST invoice",
  BILL_OF_SUPPLY: "Bill of supply",
};

const REASONS = {
  REGULAR: ["EXEMPT_SUPPLY", "NIL_RATED_SUPPLY"],
  COMPOSITION: ["COMPOSITION_SCHEME"],
};

export const REASON_LABELS = {
  EXEMPT_SUPPLY: "Exempt supply",
  NIL_RATED_SUPPLY: "Nil-rated supply",
  COMPOSITION_SCHEME: "Composition scheme",
};

const REASON_TREATMENT = {
  EXEMPT_SUPPLY: "EXEMPT",
  NIL_RATED_SUPPLY: "NIL_RATED",
  COMPOSITION_SCHEME: "COMPOSITION_SUPPLY",
};

export const TREATMENT_LABELS = {
  TAXABLE: "Taxable",
  EXEMPT: "Exempt",
  NIL_RATED: "Nil-rated",
};

export const SUPPLY_LABELS = {
  SERVICE: "Service",
  GOODS: "Goods",
  MIXED: "Mixed",
};

export const getInvoiceTypes = (registration) => TYPES[registration] || [];

export const getBillReasons = (registration) => REASONS[registration] || [];

// Only for adding up quantities, which have up to 3 decimal places.
const roundQuantity = (value) =>
  Math.round((value + Number.EPSILON) * 1000) / 1000;

export const newLine = (kind = "") => ({
  key: `${Date.now()}-${Math.random()}`,
  // SERVICE, PRODUCT or OTHER. It's empty until the user chooses one.
  kind,
  itemId: null,
  description: "",
  hsn: "",
  quantity: "1",
  price: "",
  taxRate: "0",
  treatment: "",
  // Stock left. Only for products.
  available: null,
  supplyType: "",
});

/** Choose the tax treatment that suits the invoice type and GST rate. */
export function applyTax(line, invoiceType, billReason, rate) {
  let treatment = "";

  if (invoiceType === "GST_TAX_INVOICE") {
    treatment = rate > 0 ? "TAXABLE" : "";
  } else if (invoiceType === "NON_GST_INVOICE") {
    treatment = "NON_GST";
  } else if (invoiceType === "BILL_OF_SUPPLY") {
    treatment = REASON_TREATMENT[billReason] || "";
  }

  return {
    ...line,
    treatment,
    taxRate: treatment === "TAXABLE" ? String(rate) : "0",
  };
}

const isTaxable = (line) => line.treatment === "TAXABLE";

/** Taxed goods use the delivery state for GST. */
export const needsDeliveryState = (form) =>
  form.lines.some((line) => isTaxable(line) && line.supplyType === "GOODS");

/** Taxed services use the customer's state for GST. */
export const needsCustomerState = (form) =>
  form.lines.some((line) => isTaxable(line) && line.supplyType !== "GOODS");

const isMoney = (value) => /^\d+(\.\d{1,2})?$/.test(String(value).trim());
const isState = (value) => /^\d{2}$/.test(value);

// CGST Rule 46(e): from this taxable value, a tax invoice for a customer without
// a GSTIN must show their address, the delivery address and the state. The value
// is after the discount and before GST. It leaves out exempt and nil-rated items.
export const ADDRESS_REQUIRED_FROM = 50000;

/** Return the address to use on this customer's invoices, or "". */
export const getCustomerAddress = (customer) =>
  (customer?.gstin && customer.gst_registered_address) ||
  customer?.billing_address ||
  "";

/** Return which details the invoice must have. */
export function getAddressNeeds(form, context, totals) {
  const isLarge =
    form.invoiceType === "GST_TAX_INVOICE" &&
    !context.hasGstin &&
    (totals?.taxable_value ?? 0) >= ADDRESS_REQUIRED_FROM;

  return {
    isLarge,
    address:
      isLarge || (context.hasGstin && form.invoiceType !== "NON_GST_INVOICE"),
    state: isLarge,
    // Goods going to another state can't be going to the customer's address.
    delivery:
      isLarge &&
      needsDeliveryState(form) &&
      isState(form.deliveryState) &&
      form.deliveryState !== context.customerState,
  };
}

/**
 * Return the first problem with the invoice, or "" if there isn't one. Some
 * checks need the totals, so don't save the invoice until they have loaded.
 */
export function checkInvoice(form, context, totals) {
  const { invoiceType, lines } = form;
  const usesGst = invoiceType !== "NON_GST_INVOICE";

  if (!context.customerId) return "Choose a customer.";
  if (!invoiceType) return "Choose an invoice type.";
  if (!form.invoiceDate) return "Choose the invoice date.";
  if (form.dueDate && form.dueDate < form.invoiceDate) {
    return "The due date can't be before the invoice date.";
  }
  if (invoiceType === "BILL_OF_SUPPLY" && !form.billReason) {
    return "Choose a reason for the bill of supply.";
  }
  if (!lines.length) return "Add at least one item.";

  const needed = new Map();

  for (const [index, line] of lines.entries()) {
    const name = `item ${index + 1}`;
    const rate = Number(line.taxRate);

    if (!line.kind || (line.kind !== "OTHER" && !line.itemId)) {
      return `Choose a service or product for ${name}.`;
    }
    if (!line.description.trim()) return `Enter a description for ${name}.`;
    if (line.description.trim().length > 255) {
      return `The description for ${name} is too long.`;
    }
    // Invoices save quantities with up to 3 decimal places, the same as stock.
    if (
      !/^\d{1,8}(\.\d{1,3})?$/.test(String(line.quantity).trim()) ||
      Number(line.quantity) <= 0
    ) {
      return `Enter a quantity above 0 for ${name}, with up to 3 decimal places.`;
    }
    if (!isMoney(line.price)) return `Enter a valid price for ${name}.`;
    if (line.hsn && !/^(\d{4}|\d{6}|\d{8})$/.test(line.hsn.trim())) {
      return `The HSN/SAC code for ${name} must have 4, 6 or 8 digits.`;
    }
    if (usesGst && line.kind === "OTHER") {
      return `For this invoice type, choose a saved service or product for ${name}.`;
    }
    if (usesGst && !line.supplyType) {
      return `Choose whether ${name} is a service or goods.`;
    }
    if (!line.treatment) return `Choose a tax type for ${name}.`;
    if (
      isTaxable(line)
        ? !isMoney(line.taxRate) || rate <= 0 || rate > 100
        : rate !== 0
    ) {
      return `Check the GST rate for ${name}.`;
    }

    const allowed =
      invoiceType === "GST_TAX_INVOICE"
        ? ["TAXABLE", "EXEMPT", "NIL_RATED"]
        : invoiceType === "NON_GST_INVOICE"
          ? ["NON_GST"]
          : [REASON_TREATMENT[form.billReason]];
    if (!allowed.includes(line.treatment)) {
      return `The tax type for ${name} doesn't match the invoice type.`;
    }

    if (line.kind === "PRODUCT") {
      const total = roundQuantity(
        (needed.get(line.itemId) || 0) + Number(line.quantity),
      );
      needed.set(line.itemId, total);
      if (total > (line.available ?? 0)) {
        return `Only ${line.available ?? 0} of ${line.description} left in stock.`;
      }
    }
  }

  if (usesGst) {
    const supplyTypes = new Set(lines.map((line) => line.supplyType));
    if (supplyTypes.size > 1 && supplyTypes.has("MIXED")) {
      return "Mixed items can't be combined with other items on this invoice. Create a separate invoice for them.";
    }
  }

  if (invoiceType === "GST_TAX_INVOICE") {
    if (!lines.some(isTaxable)) {
      return "A GST tax invoice needs at least one taxable item.";
    }
    if (lines.some((line) => isTaxable(line) && line.supplyType === "MIXED")) {
      return "Balnex can't work out GST for mixed items. Save them as a service or goods instead.";
    }
    if (!isState(context.shopState)) {
      return "Add your shop's state in Settings first.";
    }
    if (context.gstinNotVerified) {
      return "Verify this customer's GSTIN before creating a GST tax invoice.";
    }
    if (needsDeliveryState(form) && !isState(form.deliveryState)) {
      return "Choose the delivery state.";
    }
    if (needsCustomerState(form) && !isState(context.customerState)) {
      return "Add this customer's state before creating a GST tax invoice.";
    }
    if (
      needsDeliveryState(form) &&
      needsCustomerState(form) &&
      form.deliveryState !== context.customerState
    ) {
      return "The goods and services have different GST states. Create one invoice for the goods and another for the services.";
    }
  }

  if (form.discount && !isMoney(form.discount)) {
    return "Enter a valid discount.";
  }

  if (totals) {
    if (Number(form.discount) > totals.subtotal) {
      return "The discount can't be more than the subtotal.";
    }
    if (totals.total === null) return totals.message;
    if (totals.total <= 0) return "The invoice total must be more than 0.";
  }

  const addressNeeds = getAddressNeeds(form, context, totals);

  if (addressNeeds.address && !context.customerAddress) {
    return addressNeeds.isLarge
      ? "Add this customer's address. It's required when the taxable value is ₹50,000 or more."
      : "Add this customer's address. Invoices for customers with a GSTIN must show it.";
  }
  if (addressNeeds.state && !isState(context.customerState)) {
    return "Add this customer's state. It's required when the taxable value is ₹50,000 or more.";
  }
  if (addressNeeds.delivery && !form.deliveryAddress.trim()) {
    return "Enter the delivery address. The goods are going to a different state from the customer's address.";
  }
  if (form.deliveryAddress.trim().length > 500) {
    return "The delivery address is too long.";
  }

  return "";
}

const toPreviewItem = (line) => ({
  service_id: line.kind === "SERVICE" ? line.itemId : null,
  product_id: line.kind === "PRODUCT" ? line.itemId : null,
  quantity: Number(line.quantity),
  unit_price: Number(line.price),
  tax_treatment: line.treatment,
  tax_rate: Number(line.taxRate) || 0,
});

/** Return the details that can change the invoice's totals. */
export function toPreview(form, context) {
  return {
    customer_id: context.customerId,
    invoice_type: form.invoiceType,
    delivery_state_code: needsDeliveryState(form) ? form.deliveryState : null,
    discount_value: Number(form.discount) || 0,
    items: form.lines.map(toPreviewItem),
  };
}

export function toRequest(form, context, totals) {
  return {
    ...toPreview(form, context),
    // The API won't save the invoice if its total is different.
    expected_total: totals.total,
    invoice_date: form.invoiceDate,
    due_date: form.dueDate || null,
    bill_of_supply_reason:
      form.invoiceType === "BILL_OF_SUPPLY" ? form.billReason : null,
    delivery_address: needsDeliveryState(form)
      ? form.deliveryAddress.trim() || null
      : null,
    discount_type: "FIXED",
    items: form.lines.map((line) => ({
      ...toPreviewItem(line),
      description: line.description.trim(),
      hsn_sac_code: line.hsn.trim() || null,
    })),
  };
}

export const STATES = [
  ["01", "Jammu and Kashmir"],
  ["02", "Himachal Pradesh"],
  ["03", "Punjab"],
  ["04", "Chandigarh"],
  ["05", "Uttarakhand"],
  ["06", "Haryana"],
  ["07", "Delhi"],
  ["08", "Rajasthan"],
  ["09", "Uttar Pradesh"],
  ["10", "Bihar"],
  ["11", "Sikkim"],
  ["12", "Arunachal Pradesh"],
  ["13", "Nagaland"],
  ["14", "Manipur"],
  ["15", "Mizoram"],
  ["16", "Tripura"],
  ["17", "Meghalaya"],
  ["18", "Assam"],
  ["19", "West Bengal"],
  ["20", "Jharkhand"],
  ["21", "Odisha"],
  ["22", "Chhattisgarh"],
  ["23", "Madhya Pradesh"],
  ["24", "Gujarat"],
  ["26", "Dadra and Nagar Haveli and Daman and Diu"],
  ["27", "Maharashtra"],
  ["29", "Karnataka"],
  ["30", "Goa"],
  ["31", "Lakshadweep"],
  ["32", "Kerala"],
  ["33", "Tamil Nadu"],
  ["34", "Puducherry"],
  ["35", "Andaman and Nicobar Islands"],
  ["36", "Telangana"],
  ["37", "Andhra Pradesh"],
  ["38", "Ladakh"],
];

export const stateName = (code) =>
  STATES.find(([value]) => value === code)?.[1] || "";

export const stateLabel = (name, code) =>
  name && code ? `${name} (${code})` : name || code || "";

/** Return the customer and delivery details saved on an invoice. */
export function getSavedPlaces(invoice) {
  const customerState = stateLabel(
    invoice.recipient_state_name,
    invoice.recipient_state_code,
  );

  return {
    customerState,
    deliveryAddress: invoice.delivery_address || "",
    // Services don't have a delivery state, so use the customer's.
    deliveryState: invoice.delivery_state_code
      ? stateLabel(invoice.delivery_state_name, invoice.delivery_state_code)
      : invoice.delivery_address
        ? customerState
        : "",
    placeOfSupply: stateLabel(
      invoice.place_of_supply_state_name,
      invoice.place_of_supply_state_code,
    ),
  };
}
