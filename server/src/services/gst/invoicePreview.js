const pool = require("../../config/db");
const { classifyItems, getInvoicePlace } = require("./invoicePlace");
const { calculateInvoiceTotals } = require("./invoiceTotals");
const { getShopState } = require("./shopState");

const MONEY = /^\d{1,10}(?:\.\d{1,2})?$/;
const QUANTITY = /^\d{1,8}(?:\.\d{1,2})?$/;

const matches = (pattern, value) => pattern.test(String(value ?? ""));

const readId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

/**
 * Return the GST rate to use for an item. A product always uses its saved rate.
 * Previews and saved invoices must both use this.
 */
function getTaxRate(item, product, defaultRate) {
  if (product) {
    return item.tax_treatment === "TAXABLE" ? Number(product.gst_rate) : 0;
  }
  return Number(item.tax_rate ?? defaultRate);
}

async function loadByIds(sql, businessId, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();

  const [rows] = await pool.execute(
    `${sql} WHERE business_id = ? AND is_active = 1
        AND id IN (${unique.map(() => "?").join(",")})`,
    [businessId, ...unique],
  );
  return new Map(rows.map((row) => [Number(row.id), row]));
}

/** Return how GST applies to the items. Throw an error if it isn't known yet. */
function getTaxType({ items, customer, settings, deliveryStateCode }) {
  // Empty items don't change the total yet.
  const used = items.filter((item) => item.hasAmount);

  if (used.some((item) => !item.taxTreatment)) {
    throw new Error("Choose a tax type for each item to see GST.");
  }
  if (!used.some((item) => item.taxTreatment === "TAXABLE")) return "NONE";
  if (
    used.some(
      (item) =>
        item.taxTreatment === "TAXABLE" &&
        !(item.taxRate > 0 && item.taxRate <= 100),
    )
  ) {
    throw new Error("Check each item's GST rate.");
  }
  if (!customer) throw new Error("Choose a customer to see GST.");

  return getInvoicePlace({
    items: used,
    serviceCategory: classifyItems(used).serviceCategory,
    supplierStateCode: getShopState(settings).state_code || "",
    customer,
    deliveryStateCode,
  }).taxType;
}

/**
 * Work out the totals for an invoice that's still being filled in. This only
 * reads from the database. Saving the invoice checks everything again.
 *
 * Unfinished items count as 0. If GST isn't known yet, the GST and total are
 * null and `message` says why. Never guess them.
 */
async function previewInvoice(businessId, body) {
  const {
    customer_id: customerInput,
    invoice_type: invoiceType,
    delivery_state_code: deliveryInput,
    discount_value: discountInput,
  } = body;
  const input = body.items.map((item) =>
    item && typeof item === "object" && !Array.isArray(item) ? item : {},
  );
  const customerId = readId(customerInput);

  const [[settingsRows], [customers], products, services] = await Promise.all([
    pool.execute(
      `SELECT s.default_tax_rate, s.gstin, s.gst_registration_type,
              s.state_code AS settings_state_code,
              s.state_name AS settings_state_name,
              b.state_code AS business_state_code,
              b.state_name AS business_state_name
         FROM businesses b
         LEFT JOIN business_settings s ON s.business_id = b.id
        WHERE b.id = ?
        LIMIT 1`,
      [businessId],
    ),
    customerId
      ? pool.execute(
          `SELECT gstin, gst_verification_status, state_code
             FROM customers
            WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
          [customerId, businessId],
        )
      : [[]],
    loadByIds(
      "SELECT id, supply_type, gst_rate FROM products",
      businessId,
      input.map((item) => readId(item.product_id)),
    ),
    loadByIds(
      "SELECT id, supply_type, service_category FROM services",
      businessId,
      input.map((item) => readId(item.service_id)),
    ),
  ]);
  const settings = settingsRows[0] || {};

  const items = input.map((item) => {
    const product = products.get(readId(item.product_id));
    const service = services.get(readId(item.service_id));
    const isReady =
      matches(QUANTITY, item.quantity) && matches(MONEY, item.unit_price);
    const rate = getTaxRate(item, product, settings.default_tax_rate);

    return {
      isReady,
      hasAmount:
        isReady && Number(item.quantity) > 0 && Number(item.unit_price) > 0,
      quantity: isReady ? item.quantity : 0,
      unitPrice: isReady ? item.unit_price : 0,
      taxTreatment: item.tax_treatment || "",
      taxRate: Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : 0,
      supplyType: product?.supply_type || service?.supply_type || null,
      serviceCategory: product ? "GENERAL" : service?.service_category || null,
    };
  });

  // A discount over the subtotal can't be saved. Until it's fixed, use the
  // subtotal, so that the total isn't below zero.
  const { subtotal } = calculateInvoiceTotals({
    lines: items,
    discount: 0,
    taxType: "NONE",
  });
  const discount = matches(MONEY, discountInput)
    ? Math.min(Number(discountInput), subtotal)
    : 0;

  let taxType = "NONE";
  let message = "";

  if (invoiceType === "GST_TAX_INVOICE") {
    try {
      taxType = getTaxType({
        items,
        customer: customers[0],
        settings,
        deliveryStateCode: matches(/^\d{2}$/, deliveryInput)
          ? String(deliveryInput)
          : null,
      });
    } catch (error) {
      // GST rules throw plain errors. Anything else is a real problem.
      if (error.constructor !== Error) throw error;
      taxType = null;
      message = error.message;
    }
  }

  const totals = calculateInvoiceTotals({ lines: items, discount, taxType });
  const ifKnown = (amount) => (taxType ? amount : null);

  return {
    subtotal: totals.subtotal,
    discount: totals.discount,
    after_discount: totals.afterDiscount,
    taxable_value: totals.taxableValue,
    tax_type: taxType,
    tax_total: ifKnown(totals.taxTotal),
    cgst_total: ifKnown(totals.cgstTotal),
    sgst_total: ifKnown(totals.sgstTotal),
    igst_total: ifKnown(totals.igstTotal),
    total: ifKnown(totals.total),
    // Before the discount and GST, in the same order as the request.
    line_amounts: totals.lines.map((line, index) =>
      items[index].isReady ? line.gross : null,
    ),
    // Each line after the discount and GST, for quotations. Only when GST is
    // known.
    lines: taxType
      ? totals.lines.map((line, index) => ({
          tax_rate: items[index].taxTreatment === "TAXABLE" ? items[index].taxRate : 0,
          taxable: line.taxable,
          cgst: line.cgstAmount,
          sgst: line.sgstAmount,
          igst: line.igstAmount,
          line_total: line.lineTotal,
        }))
      : null,
    message,
  };
}

module.exports = { getTaxRate, previewInvoice };
