const express = require("express");

const router = express.Router();

const pool = require("../config/db");

const { requireAuth } = require("../middleware/authMiddleware");

const {
  requireActiveSubscription,
} = require("../middleware/subscriptionMiddleware");

const {
  validateInvoiceType,

  INVOICE_TYPES,

  ITEM_TREATMENTS,
} = require("../services/gst/invoiceTypeValidator");

const {
  classifyItems,
  getInvoicePlace,
} = require("../services/gst/invoicePlace");
const { calculateInvoiceTotals } = require("../services/gst/invoiceTotals");
const {
  getTaxRate,
  previewInvoice,
} = require("../services/gst/invoicePreview");

const { getShopState, getStateName } = require("../services/gst/shopState");
const { getPendingBalance } = require("../services/pendingBalanceService");
const { getAverageCost } = require("../services/stockCost");
const {
  lockPlan,
  replyToLimit,
  requireRoom,
} = require("../services/planLimits");
const { getInvoiceAddresses } = require("../services/gst/invoiceAddress");
const { markInvoiced } = require("./quotationRoutes");
const { MAX_ADDRESS_LENGTH, readAddress } = require("../services/address");
const { loadBalanceLines } = require("../services/tallyBalanceLines");
const { createShareLinks, MAX_LINKS } = require("../services/invoiceShareLinks");
const {
  getAdvance,
  applyAdvance,
  returnAdvance,
  toPaise,
  fromPaise,
} = require("../services/customerAdvances");
const { getIndiaDay } = require("../utils/indiaTime");

const {
  claimRequest,
  commitRequest,
  protectRequest,
  replyIfSaved,
  saveReply,
} = require("../middleware/requestKey");

const MAX_AMOUNT = 9999999999.99;

function roundMoney(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    throw new Error("Invalid monetary value.");
  }

  return Math.round((number + Number.EPSILON) * 100) / 100;
}

// Stock is saved to 3 decimal places. Without rounding, 0.1 + 0.2 is slightly
// more than 0.3, so selling all the stock could be refused.
function roundQuantity(value) {
  return Number(value.toFixed(3));
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function validMoney(value) {
  return (
    value !== null &&
    value !== undefined &&
    value !== "" &&
    /^\d+(?:\.\d{1,2})?$/.test(String(value)) &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0 &&
    Number(value) <= MAX_AMOUNT
  );
}

router.use(requireAuth);

// GET /api/invoices

router.get("/", async (req, res) => {
  try {
    const [invoices] = await pool.execute(
      `

      SELECT

        i.id,

        i.customer_id,

        c.name AS customer_name,

        c.phone AS customer_phone,

        i.invoice_number,

        i.invoice_type,

        COALESCE(item_summary.service_descriptions, '') AS service_descriptions,

        COALESCE(item_summary.item_count, 0) AS item_count,

        i.total_amount,

        i.invoice_date,

        i.due_date,

        i.status,

        i.created_at,

        COALESCE(p.total_paid, 0) AS total_paid,

        CASE

          WHEN i.status = 'CANCELLED' THEN 0

          ELSE GREATEST(

            0,

            i.total_amount - COALESCE(p.total_paid, 0)

          )

        END AS outstanding_balance,

        CASE

          WHEN i.status = 'CANCELLED' THEN 'CANCELLED'

          WHEN COALESCE(p.total_paid, 0) = 0 THEN 'UNPAID'

          WHEN COALESCE(p.total_paid, 0) >= i.total_amount THEN 'PAID'

          ELSE 'PARTIAL'

        END AS payment_status

      FROM invoices i

      JOIN customers c

        ON c.id = i.customer_id

       AND c.business_id = i.business_id

      LEFT JOIN (

        SELECT

          invoice_id,

          SUM(amount) AS total_paid

        FROM payments

        GROUP BY invoice_id

      ) p ON p.invoice_id = i.id

      LEFT JOIN (

        SELECT

          invoice_id,

          GROUP_CONCAT(

            description ORDER BY id SEPARATOR ', '

          ) AS service_descriptions,

          COUNT(*) AS item_count

        FROM invoice_items

        GROUP BY invoice_id

      ) item_summary ON item_summary.invoice_id = i.id

      WHERE i.business_id = ?

      ORDER BY i.created_at DESC

      `,

      [req.user.businessId],
    );

    res.json({ success: true, data: invoices });
  } catch (error) {
    console.error("List invoices error:", error.message);

    res.status(500).json({
      success: false,

      message: "Failed to fetch invoices",
    });
  }
});

// POST /api/invoices/share-links
// Private links that open invoice PDFs without logging in, for sending on
// WhatsApp Web, which can't take files. Body: { invoice_ids: [1, 2] }.
router.post("/share-links", async (req, res) => {
  try {
    const ids = req.body?.invoice_ids;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > MAX_LINKS ||
      !ids.every((id) => Number.isSafeInteger(id) && id > 0)
    ) {
      return res.status(400).json({
        success: false,
        message: `Choose between 1 and ${MAX_LINKS} invoices.`,
      });
    }

    const links = await createShareLinks({
      req,
      businessId: req.user.businessId,
      userId: req.user.userId,
      invoiceIds: ids,
    });
    if (!links) {
      return res.status(404).json({ success: false, message: "Invoice not found" });
    }

    res.status(201).json({ success: true, data: links });
  } catch (error) {
    console.error("Invoice share links error:", error.message);
    if (error.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({
        success: false,
        message: "Invoice links aren't ready yet. Run migration 021.",
      });
    }
    res.status(500).json({ success: false, message: "Failed to create invoice links" });
  }
});

// GET /api/invoices/customer/:customerId/dues
// One customer's unpaid bills, oldest first, with what was billed on each,
// so the shop can tell the customer exactly what they owe for.
router.get("/customer/:customerId/advance", async (req, res) => {
  const customerId = Number(req.params.customerId);

  if (!Number.isSafeInteger(customerId) || customerId <= 0) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid customer ID" });
  }

  try {
    const paise = await getAdvance(pool, {
      businessId: req.user.businessId,
      customerId,
    });

    return res.json({ success: true, data: { advance: fromPaise(paise) } });
  } catch (error) {
    console.error("Customer advance error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load this customer's advance.",
    });
  }
});

router.get("/customer/:customerId/dues", async (req, res) => {
  try {
    const customerId = Number(req.params.customerId);
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid customer ID" });
    }

    const [invoices] = await pool.execute(
      `SELECT i.id, i.invoice_number, i.invoice_type,
              DATE_FORMAT(i.invoice_date, '%Y-%m-%d') AS invoice_date,
              DATE_FORMAT(i.due_date, '%Y-%m-%d') AS due_date,
              i.total_amount,
              COALESCE(p.total_paid, 0) AS total_paid,
              GREATEST(0, i.total_amount - COALESCE(p.total_paid, 0)) AS outstanding_balance
         FROM invoices i
         JOIN customers c
           ON c.id = i.customer_id
          AND c.business_id = i.business_id
         LEFT JOIN (
           SELECT invoice_id, SUM(amount) AS total_paid
             FROM payments
            GROUP BY invoice_id
         ) p ON p.invoice_id = i.id
        WHERE i.business_id = ?
          AND i.customer_id = ?
          AND i.status <> 'CANCELLED'
          AND i.total_amount - COALESCE(p.total_paid, 0) > 0.004
        ORDER BY i.due_date IS NULL, i.due_date, i.invoice_date, i.id
        LIMIT 200`,
      [req.user.businessId, customerId],
    );

    const ids = invoices.map((invoice) => invoice.id);
    const items = new Map(ids.map((id) => [id, []]));
    if (ids.length) {
      const [rows] = await pool.query(
        `SELECT invoice_id, description, quantity, unit_price, line_total
           FROM invoice_items
          WHERE invoice_id IN (?)
          ORDER BY invoice_id, id`,
        [ids],
      );
      for (const row of rows) {
        items.get(row.invoice_id).push({
          description: row.description,
          quantity: Number(row.quantity),
          unit_price: Number(row.unit_price),
          line_total: Number(row.line_total),
        });
      }
    }

    const data = [];
    for (const invoice of invoices) {
      data.push({
        ...invoice,
        total_amount: Number(invoice.total_amount),
        total_paid: Number(invoice.total_paid),
        outstanding_balance: Number(invoice.outstanding_balance),
        items: items.get(invoice.id),
        tally_lines:
          invoice.invoice_type === "OPENING_BALANCE"
            ? await loadBalanceLines(invoice.id)
            : [],
      });
    }

    res.json({ success: true, data });
  } catch (error) {
    console.error("Customer dues error:", error.message);
    res.status(500).json({ success: false, message: "Failed to load this customer's dues" });
  }
});

// GET /api/invoices/:id

// What the customer owes, shown before an invoice is sent or shared.
router.get("/:id/pending-balance", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const balance =
      Number.isSafeInteger(id) && id > 0
        ? await getPendingBalance({
            businessId: req.user.businessId,
            invoiceId: id,
          })
        : null;

    if (!balance) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found.",
      });
    }

    res.setHeader("Cache-Control", "private, no-store");

    return res.json({ success: true, data: balance });
  } catch (error) {
    console.error("Pending balance error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to check the pending balance.",
    });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,

        message: "Invalid invoice ID",
      });
    }

    const [invoices] = await pool.execute(
      `

      SELECT

        i.*,

        c.name AS customer_name,

        c.phone AS customer_phone,

        COALESCE(i.supplier_gstin, bs.gstin) AS supplier_gstin,

        COALESCE(i.supplier_legal_name, bs.gst_legal_name) AS supplier_legal_name,

        COALESCE(i.supplier_trade_name, bs.gst_trade_name) AS supplier_trade_name,

        COALESCE(

          i.supplier_registered_address,

          bs.gst_registered_address

        ) AS supplier_registered_address,

        COALESCE(p.total_paid, 0) AS total_paid,

        COALESCE(p.advance_paid, 0) AS advance_paid,

        CASE

          WHEN i.status = 'CANCELLED' THEN 0

          ELSE GREATEST(

            0,

            i.total_amount - COALESCE(p.total_paid, 0)

          )

        END AS outstanding_balance,

        CASE

          WHEN i.status = 'CANCELLED' THEN 'CANCELLED'

          WHEN COALESCE(p.total_paid, 0) = 0 THEN 'UNPAID'

          WHEN COALESCE(p.total_paid, 0) >= i.total_amount THEN 'PAID'

          ELSE 'PARTIAL'

        END AS payment_status

      FROM invoices i

      JOIN customers c

        ON c.id = i.customer_id

       AND c.business_id = i.business_id

      LEFT JOIN business_settings bs

        ON bs.business_id = i.business_id

      LEFT JOIN (

        SELECT invoice_id, SUM(amount) AS total_paid,

          SUM(CASE WHEN payment_method = 'ADVANCE' THEN amount ELSE 0 END)

            AS advance_paid

        FROM payments

        GROUP BY invoice_id

      ) p ON p.invoice_id = i.id

      WHERE i.id = ?

        AND i.business_id = ?

      `,

      [id, req.user.businessId],
    );

    if (!invoices.length) {
      return res.status(404).json({
        success: false,

        message: "Invoice not found",
      });
    }

    const [items] = await pool.execute(
      `

      SELECT *

      FROM invoice_items

      WHERE invoice_id = ?

      ORDER BY id

      `,

      [id],
    );

    // An opening balance from Tally can list the bills behind it.
    const tallyLines =
      invoices[0].invoice_type === "OPENING_BALANCE"
        ? await loadBalanceLines(id)
        : [];

    res.json({
      success: true,

      data: {
        ...invoices[0],

        items,

        tally_lines: tallyLines,
      },
    });
  } catch (error) {
    console.error("Get invoice error:", error.message);

    res.status(500).json({
      success: false,

      message: "Failed to fetch invoice",
    });
  }
});

// POST /api/invoices/preview

// Work out an invoice's totals without saving anything. The website and app
// show these, so that only the API calculates GST.
router.post("/preview", async (req, res) => {
  if (!Array.isArray(req.body?.items)) {
    return res.status(400).json({
      success: false,
      message: "Add at least one item.",
    });
  }

  try {
    const data = await previewInvoice(req.user.businessId, req.body);

    res.setHeader("Cache-Control", "private, no-store");

    return res.json({ success: true, data });
  } catch (error) {
    console.error("Invoice preview error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to work out the total.",
    });
  }
});

// POST /api/invoices

router.post("/", protectRequest("CREATE_INVOICE"), requireActiveSubscription, async (req, res) => {
  let connection;

  try {
    const {
      customer_id,

      total_amount,

      invoice_date,

      due_date = null,

      items,

      discount_value = 0,

      invoice_type = null,

      supply_type = "SERVICE",

      bill_of_supply_reason = null,

      service_category = "GENERAL",

      delivery_state_code: deliveryStateCodeInput = null,
      delivery_address: deliveryAddressInput = null,
      expected_total: expectedTotal = null,
      quotation_id: quotationInput = null,
      use_advance: useAdvance = true,
    } = req.body || {};

    // Set when the bill is made from a quotation.
    const quotationId =
      quotationInput === null || quotationInput === undefined
        ? null
        : Number(quotationInput);

    if (
      quotationId !== null &&
      (!Number.isSafeInteger(quotationId) || quotationId <= 0)
    ) {
      return res.status(400).json({
        success: false,

        message: "Invalid quotation.",
      });
    }

    let invoiceTypeToSave = invoice_type;

    const businessId = req.user.businessId;

    const customerId = Number(customer_id);

    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return res.status(400).json({
        success: false,

        message: "A valid customer_id is required",
      });
    }

    const today = new Date().toISOString().slice(0, 10);

    const billDate = invoice_date ?? today;

    if (!validDate(billDate)) {
      return res.status(400).json({
        success: false,

        message: "invoice_date must be a valid YYYY-MM-DD date",
      });
    }

    await pool.execute(
      `

      INSERT IGNORE INTO business_settings

        (business_id, invoice_prefix)

      VALUES (?, ?)

      `,

      [businessId, `BLX${businessId}`],
    );

    const [settingsRows] = await pool.execute(
      `

    SELECT

  s.invoice_prefix,

  s.default_due_days,

  s.default_tax_rate,

  s.gstin,

  s.gst_registration_type,

  s.gst_verification_status,

  s.gst_legal_name,

  s.gst_trade_name,

  s.gst_registered_address,

  s.state_code AS settings_state_code,

  s.state_name AS settings_state_name,

  b.state_code AS business_state_code,

  b.state_name AS business_state_name,

  s.bank_name,

  s.bank_account_holder,

  s.bank_account_number,

  s.bank_ifsc,

  s.bank_branch,

  s.upi_id,

  s.upi_qr_url,

  s.show_payment_details

FROM business_settings s

JOIN businesses b ON b.id = s.business_id

WHERE s.business_id = ?

LIMIT 1

  `,

      [businessId],
    );

    if (!settingsRows.length) {
      return res.status(500).json({
        success: false,

        message: "Invoice settings not found.",
      });
    }

    const businessSettings = {
      ...settingsRows[0],
      ...getShopState(settingsRows[0]),
    };

    if (invoice_type === "GST_TAX_INVOICE") {
      if (
        businessSettings.gst_registration_type !== "REGULAR" ||
        !businessSettings.gstin ||
        businessSettings.gst_verification_status !== "VERIFIED"
      ) {
        throw new Error(
          "A verified regular GST registration is required to issue a GST Tax Invoice.",
        );
      }

      const gstinStateCode = businessSettings.gstin.substring(0, 2);

      if (gstinStateCode !== String(businessSettings.state_code || "").trim()) {
        throw new Error(
          "Supplier GSTIN state code does not match the registered business state.",
        );
      }
    }

    let effectiveDueDate = due_date;

    if (due_date === null || due_date === "") {
      const calculatedDate = new Date(`${billDate}T00:00:00Z`);

      calculatedDate.setUTCDate(
        calculatedDate.getUTCDate() + Number(businessSettings.default_due_days),
      );

      effectiveDueDate = calculatedDate.toISOString().slice(0, 10);
    }

    if (!validDate(effectiveDueDate) || effectiveDueDate < billDate) {
      return res.status(400).json({
        success: false,

        message: "due_date must be valid and cannot precede invoice_date",
      });
    }

    const isMultiService = Array.isArray(items);

    if (isMultiService && items.length === 0) {
      return res.status(400).json({
        success: false,

        message: "Add at least one service to the invoice",
      });
    }

    if (!isMultiService && !validMoney(total_amount)) {
      return res.status(400).json({
        success: false,

        message: "A valid positive invoice amount is required",
      });
    }

    if (
      isMultiService &&
      (!validMoney(discount_value) || !Number.isFinite(Number(discount_value)))
    ) {
      return res.status(400).json({
        success: false,

        message: "Invalid invoice discount",
      });
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    // This must come first, so a repeated request waits before any checks.

    await claimRequest(connection, req);

    // Lock the business subscription while checking its plan limit.

    const subscription = await lockPlan(connection, businessId);

    if (!subscription) {
      await connection.rollback();

      return res.status(403).json({
        success: false,

        code: "SUBSCRIPTION_REQUIRED",

        message: "No subscription was found for this business.",
      });
    }

    // Validate subscription.

    if (subscription.status === "TRIALING") {
      if (
        !subscription.trial_ends_at ||
        new Date(subscription.trial_ends_at) <= new Date()
      ) {
        await connection.rollback();

        return res.status(403).json({
          success: false,

          code: "TRIAL_EXPIRED",

          message:
            "Your free trial has expired. Renew your plan to create invoices.",
        });
      }
    } else if (subscription.status === "ACTIVE") {
      if (
        !subscription.current_period_ends_at ||
        new Date(subscription.current_period_ends_at) <= new Date()
      ) {
        await connection.rollback();

        return res.status(403).json({
          success: false,

          code: "SUBSCRIPTION_EXPIRED",

          message:
            "Your subscription period has ended. Renew your plan to create invoices.",
        });
      }
    } else {
      await connection.rollback();

      return res.status(403).json({
        success: false,

        code: "SUBSCRIPTION_INACTIVE",

        message:
          "Your subscription does not allow invoice creation. Please renew your plan.",
      });
    }

    // Check the limit for this month, or for the whole trial.

    await requireRoom(connection, subscription, "invoices");

    // Verify customer belongs to this business.

    const [customers] = await connection.execute(
      `

      SELECT

    id,

    name,

    phone,

    email,

    gstin,

    gst_legal_name,

    gst_trade_name,

    gst_registered_address,
    billing_address,
    gst_verification_status,
    gst_verified_at,
    gst_verification_provider,
    state_code,
    state_name
FROM customers

WHERE id = ?

  AND business_id = ?

  AND deleted_at IS NULL

      `,

      [customerId, businessId],
    );

    if (!customers.length) {
      await connection.rollback();

      return res.status(404).json({
        success: false,

        message: "Customer not found",
      });
    }

    const customer = customers[0];

    const supplierStateCode = String(businessSettings.state_code || "").trim();

    const customerStateCode = String(customer.state_code || "").trim();

    const deliveryStateCode =
      deliveryStateCodeInput === null ||
      deliveryStateCodeInput === undefined ||
      deliveryStateCodeInput === ""
        ? null
        : String(deliveryStateCodeInput).trim();

    if (deliveryStateCode !== null && !/^\d{2}$/.test(deliveryStateCode)) {
      throw new Error("Invalid delivery state code.");
    }

    const enteredDeliveryAddress = readAddress(deliveryAddressInput);

    if (enteredDeliveryAddress === undefined) {
      throw new Error(
        `The delivery address must be text with up to ${MAX_ADDRESS_LENGTH} characters.`,
      );
    }

    // The delivery or place of supply can be a third state.
    const stateName = (code) => {
      if (!code) return null;
      if (code === customerStateCode && customer.state_name) {
        return customer.state_name;
      }
      if (code === supplierStateCode && businessSettings.state_name) {
        return businessSettings.state_name;
      }
      return getStateName(code);
    };

    const customerGstin = String(customer.gstin || "").trim();

    if (customerGstin && customer.gst_verification_status === "VERIFIED") {
      const gstinStateCode = customerGstin.substring(0, 2);

      if (gstinStateCode !== customerStateCode) {
        throw new Error(
          "Customer GSTIN state code does not match the recorded customer state.",
        );
      }
    }

    let hasTaxableGoods = false;
    let taxableValue = 0;
    let taxType = "NONE";
    let placeOfSupply = {
      placeOfSupplyStateCode: null,

      taxType: null,

      placeOfSupplyRule: null,

      placeOfSupplyMethod: null,

      reviewStatus: "NOT_REQUIRED",

      reviewReason: null,
    };

    // Resolve and lock products and balances in ascending product ID order.

    // This prevents cross-business access and reduces deadlock risk for multi-product invoices.

    const requestedProductIds = Array.isArray(items)
      ? [
          ...new Set(
            items

              .filter(
                (item) =>
                  item && typeof item === "object" && !Array.isArray(item),
              )

              .map((item) => item.product_id)

              .filter(
                (value) =>
                  value !== null && value !== undefined && value !== "",
              )

              .map((value) => Number(value)),
          ),
        ].sort((a, b) => a - b)
      : [];

    const invoiceProducts = new Map();

    const lockedStockBalances = new Map();

    if (requestedProductIds.length) {
      if (
        requestedProductIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
      ) {
        throw new Error("Invalid product ID");
      }

      const placeholders = requestedProductIds.map(() => "?").join(",");

      const [productRows] = await connection.execute(
        `SELECT id, name, hsn_code, supply_type, gst_rate, is_active, whole_numbers

           FROM products

          WHERE business_id = ? AND id IN (${placeholders})

          ORDER BY id FOR UPDATE`,

        [businessId, ...requestedProductIds],
      );

      for (const product of productRows) {
        if (Number(product.is_active) === 1)
          invoiceProducts.set(Number(product.id), product);
      }

      if (invoiceProducts.size !== requestedProductIds.length) {
        throw new Error("One or more products were not found or are inactive");
      }

      const [balanceRows] = await connection.execute(
        `SELECT product_id, quantity, average_cost

           FROM stock_balances

          WHERE business_id = ? AND product_id IN (${placeholders})

          ORDER BY product_id FOR UPDATE`,

        [businessId, ...requestedProductIds],
      );

      for (const balance of balanceRows) {
        lockedStockBalances.set(Number(balance.product_id), {
          quantity: Number(balance.quantity),

          averageCost: Number(balance.average_cost),
        });
      }

      if (lockedStockBalances.size !== requestedProductIds.length) {
        throw new Error("Stock balance is missing for one or more products");
      }
    }

    // Invoice calculation variables.

    let invoiceTotal;

    let subtotal = null;

    let invoiceDiscount = 0;

    let taxTotal = 0;

    let cgstTotal = 0;

    let sgstTotal = 0;

    let igstTotal = 0;

    let calculatedItems = [];

    let invoiceSupplyType = null;

    let invoiceServiceCategory = null;

    if (isMultiService) {
      // Validate and calculate each invoice item.

      for (const item of items) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          throw new Error("Each invoice item must be an object");
        }

        const quantity = Number(item.quantity);

        const unitPrice = Number(item.unit_price);

        const productId =
          item.product_id === null ||
          item.product_id === undefined ||
          item.product_id === ""
            ? null
            : Number(item.product_id);

        const serviceId =
          item.service_id === null ||
          item.service_id === undefined ||
          item.service_id === ""
            ? null
            : Number(item.service_id);

        if (
          productId !== null &&
          (!Number.isSafeInteger(productId) || productId <= 0)
        ) {
          throw new Error("Invalid product ID");
        }

        if (
          serviceId !== null &&
          (!Number.isSafeInteger(serviceId) || serviceId <= 0)
        ) {
          throw new Error("Invalid service ID");
        }

        if (productId !== null && serviceId !== null) {
          throw new Error(
            "An invoice item cannot reference both a product and a service",
          );
        }

        const productRecord =
          productId === null ? null : invoiceProducts.get(productId);

        if (productId !== null && !productRecord) {
          throw new Error(`Product ${productId} was not found or is inactive`);
        }

        const taxTreatment = item.tax_treatment;

        if (!Object.values(ITEM_TREATMENTS).includes(taxTreatment)) {
          throw new Error(
            "Every invoice item must have a valid tax treatment.",
          );
        }

        // For product lines, the database GST rate is authoritative.

        const taxRate = getTaxRate(
          item,
          productRecord,
          businessSettings.default_tax_rate,
        );

        if (
          !validMoney(item.unit_price) ||
          !Number.isFinite(quantity) ||
          quantity <= 0 ||
          // Invoice items save 3 decimal places, the same as stock, so any
          // more would not match the total or the stock change.
          !/^\d{1,8}(?:\.\d{1,3})?$/.test(String(item.quantity)) ||
          !Number.isFinite(taxRate) ||
          taxRate < 0 ||
          taxRate > 100
        ) {
          throw new Error(
            "Check each item's quantity, price and GST rate. Quantities can have up to 3 decimal places.",
          );
        }

        // Pieces, boxes and bottles can't be sold in parts.
        if (
          productRecord &&
          Number(productRecord.whole_numbers) &&
          !Number.isInteger(quantity)
        ) {
          throw new Error(
            `${productRecord.name} is sold in whole numbers only. Enter its quantity without decimals.`,
          );
        }

        const description =
          typeof item.description === "string" ? item.description.trim() : "";

        if (!description || description.length > 255) {
          throw new Error(
            "Each invoice item needs a description of at most 255 characters",
          );
        }

        // Verify service ownership.

        // Verify service ownership and fetch its HSN/SAC code.

        let hsnSacCode = null;

        let serviceSupplyType = null;

        let serviceCategory = null;

        if (productRecord) {
          hsnSacCode = productRecord.hsn_code || null;

          serviceSupplyType = productRecord.supply_type;

          serviceCategory = "GENERAL";
        } else if (serviceId !== null) {
          const [services] = await connection.execute(
            `

      SELECT

  id,

  hsn_sac_code,

  supply_type,

  service_category

FROM services

WHERE id = ?

  AND business_id = ?

  AND is_active = 1

  AND deleted_at IS NULL

    `,

            [serviceId, businessId],
          );

          if (!services.length) {
            throw new Error(
              `Service ${serviceId} was not found or is inactive`,
            );
          }

          // Use the database value for service-linked invoice items.

          hsnSacCode = services[0].hsn_sac_code || null;

          serviceSupplyType = services[0].supply_type;

          serviceCategory = services[0].service_category;
        } else {
          // Allow an optional HSN/SAC code for manually entered items.

          const suppliedCode = item.hsn_sac_code;

          if (
            suppliedCode !== undefined &&
            suppliedCode !== null &&
            suppliedCode !== ""
          ) {
            hsnSacCode = String(suppliedCode).trim();

            if (!/^(?:\d{4}|\d{6}|\d{8})$/.test(hsnSacCode)) {
              throw new Error("HSN/SAC code must contain 4, 6 or 8 digits");
            }
          }
        }

        if (taxTreatment !== "TAXABLE" && taxRate !== 0) {
          throw new Error("Only taxable items can have a GST rate.");
        }

        calculatedItems.push({
          serviceId,

          productId,

          description,

          hsnSacCode,

          quantity,

          unitPrice,

          lineDiscount: 0,

          taxRate,

          taxTreatment,

          lineDiscountType: "FIXED",

          lineDiscountValue: 0,

          supplyType: serviceSupplyType || null,

          serviceCategory: serviceCategory || null,
        });
      }

      // Validate aggregate quantity for repeated product lines.

      const requestedQuantities = new Map();

      for (const calculatedItem of calculatedItems) {
        if (calculatedItem.productId !== null) {
          requestedQuantities.set(
            calculatedItem.productId,

            roundQuantity(
              (requestedQuantities.get(calculatedItem.productId) || 0) +
                calculatedItem.quantity,
            ),
          );
        }
      }

      for (const [productId, requestedQuantity] of requestedQuantities) {
        const balance = lockedStockBalances.get(productId);

        if (!balance || requestedQuantity > balance.quantity) {
          const available = balance ? balance.quantity : 0;

          const stockError = new Error(
            `Insufficient stock for product ${productId}. Available quantity: ${available}`,
          );

          stockError.code = "INSUFFICIENT_STOCK";

          throw stockError;
        }
      }

      // Determine whether the invoice contains taxable items.

      // Validate invoice type and item tax treatments.

      const invoiceValidation = validateInvoiceType({
        invoiceType: invoice_type,

        registrationType: businessSettings.gst_registration_type,

        items: calculatedItems.map((item) => ({
          tax_treatment: item.taxTreatment,

          hsn_sac_code: item.hsnSacCode,

          tax_rate: item.taxRate,
        })),

        billOfSupplyReason: bill_of_supply_reason,
      });

      const requiresSupplyClassification = [
        INVOICE_TYPES.GST_TAX_INVOICE,

        INVOICE_TYPES.BILL_OF_SUPPLY,
      ].includes(invoice_type);

      if (requiresSupplyClassification) {
        const classification = classifyItems(calculatedItems);

        invoiceSupplyType = classification.supplyType;

        invoiceServiceCategory = classification.serviceCategory;
      }

      // Determine whether GST calculation is applicable.

      const hasTaxableGST = calculatedItems.some(
        (item) => item.taxTreatment === "TAXABLE",
      );

      taxType = "NONE";

      if (invoiceValidation.gstApplicable && hasTaxableGST) {
        placeOfSupply = getInvoicePlace({
          items: calculatedItems,

          serviceCategory: invoiceServiceCategory,

          supplierStateCode,

          customer,

          deliveryStateCode,
        });

        taxType = placeOfSupply.taxType;
      }

      // Individual item discounts are disabled. The discount is for the whole
      // invoice, and is shared between its items.

      const totals = calculateInvoiceTotals({
        lines: calculatedItems,

        discount: discount_value,

        taxType,
      });

      subtotal = totals.subtotal;

      invoiceDiscount = totals.discount;

      taxableValue = totals.taxableValue;

      taxTotal = totals.taxTotal;

      cgstTotal = totals.cgstTotal;

      sgstTotal = totals.sgstTotal;

      igstTotal = totals.igstTotal;

      invoiceTotal = totals.total;

      calculatedItems = calculatedItems.map((item, index) => ({
        ...item,

        ...totals.lines[index],
      }));

      if (
        !Number.isFinite(invoiceTotal) ||
        invoiceTotal <= 0 ||
        invoiceTotal > MAX_AMOUNT
      ) {
        throw new Error(
          "Calculated invoice total must be greater than zero and within the supported limit",
        );
      }

      // The form sends the total it showed. Don't save a different one, such as
      // when a product's GST rate has just changed. Older apps don't send it.

      if (
        expectedTotal !== null &&
        Math.round(Number(expectedTotal) * 100) !==
          Math.round(invoiceTotal * 100)
      ) {
        throw new Error(
          `The total has changed to ₹${invoiceTotal.toFixed(2)}. Check it, then try again.`,
        );
      }

      hasTaxableGoods = calculatedItems.some(
        (item) =>
          item.taxTreatment === "TAXABLE" && item.supplyType === "GOODS",
      );
    } else {
      // Backwards-compatible path for legacy single-amount invoices.

      invoiceTotal = roundMoney(Number(total_amount));

      if (
        !Number.isFinite(invoiceTotal) ||
        invoiceTotal <= 0 ||
        invoiceTotal > MAX_AMOUNT
      ) {
        throw new Error(
          "Invoice amount must be greater than zero and within the supported limit",
        );
      }

      // A single-amount invoice has no item-level tax details,

      // so its GST classification cannot be safely determined.

      if (invoice_type) {
        throw new Error(
          "GST invoice types require item-level invoice details.",
        );
      }

      invoiceTypeToSave = "LEGACY_UNCLASSIFIED";
    }

    // Check this before using an invoice number.
    const addresses = getInvoiceAddresses({
      invoiceType: invoiceTypeToSave,
      customer,
      customerStateCode,
      deliveryStateCode,
      deliveryAddress: enteredDeliveryAddress,
      hasTaxableGoods,
      taxableValue,
    });

    // Generate next sequential invoice number.
    // Lock the counter row until transaction completion.

    const [numberRows] = await connection.execute(
      `

      SELECT

        invoice_prefix,

        next_invoice_number

      FROM business_settings

      WHERE business_id = ?

      FOR UPDATE

      `,

      [businessId],
    );

    if (!numberRows.length) {
      throw new Error("Invoice numbering settings not found.");
    }

    const counter = numberRows[0];

    const sequenceNumber = Number(counter.next_invoice_number);

    if (!Number.isSafeInteger(sequenceNumber) || sequenceNumber < 1) {
      throw new Error("Invalid invoice sequence number.");
    }

    const invoiceNumber = `${counter.invoice_prefix}-${String(
      sequenceNumber,
    ).padStart(4, "0")}`;

    // Increment counter inside the same transaction.

    await connection.execute(
      `

      UPDATE business_settings

      SET next_invoice_number = next_invoice_number + 1

      WHERE business_id = ?

      `,

      [businessId],
    );

    // Create invoice with complete GST snapshots.

    const [result] = await connection.execute(
      `

  INSERT INTO invoices (

    business_id,

    customer_id,

    invoice_number,

    total_amount,

    invoice_date,

    due_date,

    status,

    invoice_type,

    supply_type,

    bill_of_supply_reason,

    subtotal_amount,

    discount_type,

    discount_value,

    discount_amount,

    tax_total,

    supplier_gstin,

    supplier_legal_name,

    supplier_trade_name,

    supplier_registered_address,

    recipient_gstin,

    recipient_legal_name,

    recipient_trade_name,

    recipient_registered_address,

    supplier_state_code,

    supplier_country_code,

    recipient_state_code,

    recipient_state_name,

    recipient_country_code,

    delivery_address,

    delivery_state_code,

    delivery_state_name,

    delivery_country_code,

    place_of_supply_state_code,

    place_of_supply_state_name,

    place_of_supply_country_code,

    place_of_supply_rule,

    place_of_supply_method,

    place_of_supply_review_status,

    place_of_supply_override_reason,

    tax_type,

    cgst_total,

    sgst_total,

    igst_total,

    gst_calculation_version,

    payment_details_enabled,
    payment_bank_name,
    payment_account_holder,
    payment_account_number,
    payment_ifsc,
    payment_branch,
    payment_upi_id,
    payment_upi_qr_url,

    issued_at

  )

  VALUES (

    ?, ?, ?, ?, ?, ?, 'UNPAID',

    ?, ?, ?,

    ?, ?, ?, ?, ?,

    ?, ?, ?, ?,

    ?, ?, ?, ?,

    ?, ?,

    ?, ?, ?,
    ?,
    ?, ?, ?,
    ?, ?, ?, ?, ?, ?, ?,
    ?, ?, ?, ?,

    ?, ?, ?, ?, ?, ?, ?, ?, ?,

    NOW()

  )

  `,

      [
        businessId,

        customerId,

        invoiceNumber,

        invoiceTotal.toFixed(2),

        billDate,

        effectiveDueDate,

        invoiceTypeToSave,

        invoiceSupplyType,

        bill_of_supply_reason,

        subtotal === null ? null : subtotal.toFixed(2),

        isMultiService ? "FIXED" : null,

        isMultiService ? invoiceDiscount.toFixed(2) : "0.00",

        isMultiService ? invoiceDiscount.toFixed(2) : "0.00",

        taxTotal.toFixed(2),

        businessSettings.gstin || null,

        businessSettings.gst_legal_name || null,

        businessSettings.gst_trade_name || null,

        businessSettings.gst_registered_address || null,

        customer.gstin || null,

        customer.gst_legal_name || null,

        customer.gst_trade_name || null,

        addresses.customerAddress,

        supplierStateCode || null,

        "IN",

        customerStateCode || null,

        stateName(customerStateCode),

        "IN",

        addresses.deliveryAddress,

        deliveryStateCode,

        stateName(deliveryStateCode),

        deliveryStateCode ? "IN" : null,

        placeOfSupply.placeOfSupplyStateCode,

        stateName(placeOfSupply.placeOfSupplyStateCode),

        placeOfSupply.placeOfSupplyStateCode ? "IN" : null,

        placeOfSupply.placeOfSupplyRule,

        placeOfSupply.placeOfSupplyMethod,

        placeOfSupply.reviewStatus,

        null,

        taxType,

        cgstTotal.toFixed(2),

        sgstTotal.toFixed(2),

        igstTotal.toFixed(2),

        "1.1",
        Number(businessSettings.show_payment_details) === 1 ? 1 : 0,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.bank_name || null
          : null,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.bank_account_holder || null
          : null,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.bank_account_number || null
          : null,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.bank_ifsc || null
          : null,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.bank_branch || null
          : null,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.upi_id || null
          : null,
        Number(businessSettings.show_payment_details) === 1
          ? businessSettings.upi_qr_url || null
          : null,
      ],
    );

    const invoiceId = result.insertId;

    // Insert invoice items with their GST component breakdown.

    for (const item of calculatedItems) {
      const [invoiceItemResult] = await connection.execute(
        `

    INSERT INTO invoice_items (

  invoice_id,

service_id,

    product_id,

description,

hsn_sac_code,

tax_treatment,

quantity,

unit_price,

discount_type,

discount_value,

discount_amount,

invoice_discount_amount,

tax_rate,

taxable_amount,

tax_amount,

line_total,

cgst_amount,

sgst_amount,

igst_amount

)

VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)

  `,

        [
          invoiceId,

          item.serviceId,

          item.productId,

          item.description,

          item.hsnSacCode,

          item.taxTreatment,

          item.quantity,

          item.unitPrice.toFixed(2),

          item.lineDiscountType,

          item.lineDiscountValue.toFixed(2),

          item.lineDiscount.toFixed(2),

          item.invoiceLineDiscount.toFixed(2),

          item.taxRate.toFixed(2),

          item.taxable.toFixed(2),

          item.tax.toFixed(2),

          item.lineTotal.toFixed(2),

          item.cgstAmount.toFixed(2),

          item.sgstAmount.toFixed(2),

          item.igstAmount.toFixed(2),
        ],
      );

      if (item.productId !== null) {
        const balance = lockedStockBalances.get(item.productId);

        const quantityBefore = balance.quantity;

        const quantityAfter = roundQuantity(quantityBefore - item.quantity);

        const unitCost = balance.averageCost;

        const invoiceItemId = invoiceItemResult.insertId;

        await connection.execute(
          `UPDATE stock_balances

              SET quantity = ?

            WHERE business_id = ? AND product_id = ?`,

          [quantityAfter, businessId, item.productId],
        );

        await connection.execute(
          `INSERT INTO stock_movements

            (business_id, product_id, movement_type, quantity, quantity_before,

             quantity_after, unit_cost, total_cost, source_type, source_document_id,

             source_item_id, reason, notes, created_by)

           VALUES (?, ?, 'SALE', ?, ?, ?, ?, ?, 'INVOICE', ?, ?, ?, ?, ?)`,

          [
            businessId,

            item.productId,

            item.quantity,

            quantityBefore,

            quantityAfter,

            unitCost,

            Number((item.quantity * unitCost).toFixed(4)),

            invoiceId,

            invoiceItemId,

            "Invoice sale",

            `Stock deducted for invoice ${invoiceNumber}`,

            req.user.userId,
          ],
        );

        balance.quantity = quantityAfter;
      }
    }

    // Take off what the customer already paid ahead, unless the shop said no.

    const invoicePaise = toPaise(invoiceTotal);

    const advancePaise =
      useAdvance === false
        ? 0
        : await applyAdvance(connection, {
            businessId,
            customerId,
            invoiceId,
            totalPaise: invoicePaise,
            day: getIndiaDay(),
            userId: req.user.userId,
          });

    const reply = {
      success: true,

      message: "Invoice created successfully",

      data: {
        id: invoiceId,

        customer_id: customerId,

        invoice_number: invoiceNumber,

        subtotal_amount: subtotal,

        discount_amount: isMultiService ? invoiceDiscount : 0,

        tax_total: taxTotal,

        tax_type: taxType,

        cgst_total: cgstTotal.toFixed(2),

        sgst_total: sgstTotal.toFixed(2),

        igst_total: igstTotal.toFixed(2),

        supplier_gstin: businessSettings.gstin || null,

        supplier_state_code: supplierStateCode || null,

        invoice_type: invoiceTypeToSave,

        supply_type: invoiceSupplyType,

        bill_of_supply_reason: bill_of_supply_reason,

        place_of_supply_state_code: placeOfSupply.placeOfSupplyStateCode,

        place_of_supply_rule: placeOfSupply.placeOfSupplyRule,

        place_of_supply_method: placeOfSupply.placeOfSupplyMethod,

        place_of_supply_review_status: placeOfSupply.reviewStatus,

        total_amount: invoiceTotal.toFixed(2),

        invoice_date: billDate,

        due_date: effectiveDueDate,

        total_paid: fromPaise(advancePaise).toFixed(2),

        outstanding_balance: fromPaise(invoicePaise - advancePaise).toFixed(2),

        payment_status:
          advancePaise <= 0
            ? "UNPAID"
            : advancePaise >= invoicePaise
              ? "PAID"
              : "PARTIAL",

        advance_used: fromPaise(advancePaise),
      },
    };

    // A quotation can only be invoiced once. Its row lock makes a second bill
    // wait, then fail.

    if (quotationId) {
      await markInvoiced(connection, {
        businessId,
        quotationId,
        customerId,
        invoiceId,
      });

      reply.data.quotation_id = quotationId;
    }

    // Commit the invoice, items, stock and saved reply together.

    await saveReply(connection, req, reply);

    await commitRequest(connection, req);

    return res.status(201).json(reply);
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    if (await replyIfSaved(error, req, res)) return;

    if (replyToLimit(error, res)) return;

    if (error.quoteInvoiced) {
      return res.status(409).json({
        success: false,

        code: "QUOTE_ALREADY_INVOICED",

        message: error.message,
      });
    }

    console.error("Create invoice error:", error);

    if (error.code === "INSUFFICIENT_STOCK") {
      return res.status(409).json({
        success: false,

        code: "INSUFFICIENT_STOCK",

        message: error.message,
      });
    }

    // Invoice rules throw plain errors. With any other error, such as a lost
    // database connection, the invoice may have been saved.

    const isRuleError =
      error.constructor === Error &&
      !error.code &&
      !error.fatal &&
      !error.commitFailed;

    if (!isRuleError) {
      return res.status(500).json({
        success: false,

        code: "INVOICE_NOT_CONFIRMED",

        message:
          "Balnex couldn't confirm this invoice. Check Invoices before you try again.",
      });
    }

    return res.status(400).json({
      success: false,

      message: error.message || "Failed to create invoice",
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
});

// POST /api/invoices/:id/cancel

// Only unpaid invoices can be cancelled. Stock restoration and status change

// are committed atomically; the invoice row lock prevents duplicate reversals.

router.post("/:id/cancel", async (req, res) => {
  let connection;

  let transactionStarted = false;

  try {
    const invoiceId = Number(req.params.id);

    const businessId = req.user.businessId;

    const userId = req.user.userId ?? req.user.id ?? null;

    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
      return res

        .status(400)

        .json({ success: false, message: "Invalid invoice ID" });
    }

    connection = await pool.getConnection();

    await connection.beginTransaction();

    transactionStarted = true;

    const [invoiceRows] = await connection.execute(
      `SELECT id, customer_id, invoice_number, status

         FROM invoices

        WHERE id = ? AND business_id = ?

        FOR UPDATE`,

      [invoiceId, businessId],
    );

    if (!invoiceRows.length) {
      await connection.rollback();

      transactionStarted = false;

      return res

        .status(404)

        .json({ success: false, message: "Invoice not found" });
    }

    const invoice = invoiceRows[0];

    if (invoice.status === "CANCELLED") {
      await connection.rollback();

      transactionStarted = false;

      return res.status(409).json({
        success: false,

        code: "INVOICE_ALREADY_CANCELLED",

        message: "Invoice is already cancelled. Stock was not restored again.",
      });
    }

    // Do not rely only on the status enum: payment rows are the source of truth.

    const [[paymentSummary]] = await connection.execute(
      `SELECT COUNT(*) AS payment_count, COALESCE(SUM(amount), 0) AS total_paid,

              COALESCE(SUM(payment_method = 'ADVANCE'), 0) AS advance_count

         FROM payments WHERE invoice_id = ?`,

      [invoiceId],
    );

    // An advance taken off this bill goes back to the customer, so it doesn't
    // stop the bill being cancelled. Money paid on the bill does.

    const paymentCount = Number(paymentSummary.payment_count);

    const onlyAdvance =
      paymentCount > 0 && Number(paymentSummary.advance_count) === paymentCount;

    if (
      !onlyAdvance &&
      (paymentCount > 0 ||
        Number(paymentSummary.total_paid) > 0 ||
        invoice.status !== "UNPAID")
    ) {
      await connection.rollback();

      transactionStarted = false;

      return res.status(409).json({
        success: false,

        code: "INVOICE_PAYMENT_EXISTS",

        message:
          "Only unpaid invoices with no recorded payments can be cancelled. Handle payment/refund separately first.",
      });
    }

    const [saleMovements] = await connection.execute(
      `SELECT id, product_id, quantity, unit_cost, total_cost, source_item_id

         FROM stock_movements

        WHERE business_id = ?

          AND movement_type = 'SALE'

          AND source_type = 'INVOICE'

          AND source_document_id = ?

        ORDER BY product_id ASC, id ASC

        FOR UPDATE`,

      [businessId, invoiceId],
    );

    // Lock balances in deterministic product order to reduce deadlock risk.

    const productIds = [
      ...new Set(saleMovements.map((row) => Number(row.product_id))),
    ].sort((a, b) => a - b);

    const balances = new Map();

    for (const productId of productIds) {
      const [balanceRows] = await connection.execute(
        `SELECT quantity, average_cost

           FROM stock_balances

          WHERE business_id = ? AND product_id = ?

          FOR UPDATE`,

        [businessId, productId],
      );

      if (!balanceRows.length) {
        throw new Error(
          `Missing stock balance for product ${productId}; cancellation aborted.`,
        );
      }

      balances.set(productId, {
        quantity: Number(balanceRows[0].quantity),
        cost: Number(balanceRows[0].average_cost),
      });
    }

    let restoredLines = 0;

    let restoredUnits = 0;

    for (const movement of saleMovements) {
      const productId = Number(movement.product_id);

      const quantity = Number(movement.quantity);

      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw new Error(
          `Invalid SALE movement quantity for movement ${movement.id}.`,
        );
      }

      // A prior reversal should not normally exist because invoice row locking

      // and status checking serialize cancellations. This extra guard protects

      // against historical/manual data inconsistencies.

      const [existingReversals] = await connection.execute(
        `SELECT id FROM stock_movements

          WHERE business_id = ? AND movement_type = 'SALE_REVERSAL'

            AND source_type = 'INVOICE_CANCELLATION'

            AND source_document_id = ? AND source_item_id <=> ?

          LIMIT 1 FOR UPDATE`,

        [businessId, invoiceId, movement.source_item_id],
      );

      if (existingReversals.length) {
        throw new Error(
          `A reversal already exists for invoice item ${movement.source_item_id}; manual review is required.`,
        );
      }

      const balance = balances.get(productId);

      const before = balance.quantity;

      const after = roundQuantity(before + quantity);

      // Put the stock back at the cost it was sold at. The average cost may
      // have changed since then.
      const unitCost = Number(movement.unit_cost || 0);

      const averageCost = getAverageCost(balance, { quantity, cost: unitCost });

      const totalCost = Number(
        movement.total_cost || quantity * unitCost,
      ).toFixed(4);

      await connection.execute(
        `UPDATE stock_balances

            SET quantity = ?, average_cost = ?

          WHERE business_id = ? AND product_id = ?`,

        [after, averageCost, businessId, productId],
      );

      await connection.execute(
        `INSERT INTO stock_movements

          (business_id, product_id, movement_type, quantity, quantity_before,

           quantity_after, unit_cost, total_cost, source_type, source_document_id,

           source_item_id, reason, notes, created_by)

         VALUES (?, ?, 'SALE_REVERSAL', ?, ?, ?, ?, ?, 'INVOICE_CANCELLATION', ?, ?, ?, ?, ?)`,

        [
          businessId,

          productId,

          quantity,

          before,

          after,

          unitCost,

          totalCost,

          invoiceId,

          movement.source_item_id,

          "Invoice cancellation",

          `Stock restored for cancelled invoice ${invoice.invoice_number}`,

          userId,
        ],
      );

      balances.set(productId, { quantity: after, cost: averageCost });

      restoredLines += 1;

      restoredUnits += quantity;
    }

    const advancePaise = onlyAdvance ? toPaise(paymentSummary.total_paid) : 0;

    if (advancePaise > 0) {
      await returnAdvance(connection, {
        businessId,
        customerId: invoice.customer_id,
        invoiceId,
        paise: advancePaise,
        userId,
      });
    }

    await connection.execute(
      `UPDATE invoices SET status = 'CANCELLED'

        WHERE id = ? AND business_id = ? AND status <> 'CANCELLED'`,

      [invoiceId, businessId],
    );

    await connection.commit();

    transactionStarted = false;

    return res.json({
      success: true,

      message: "Invoice cancelled and stock restored successfully.",

      data: {
        invoice_id: invoiceId,

        invoice_number: invoice.invoice_number,

        status: "CANCELLED",

        advance_returned: fromPaise(advancePaise),

        stock_lines_restored: restoredLines,

        stock_units_restored: Number(restoredUnits.toFixed(3)),
      },
    });
  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error(
          "Invoice cancellation rollback error:",

          rollbackError.message,
        );
      }
    }

    console.error("Cancel invoice error:", error.message);

    return res.status(500).json({
      success: false,

      message: "Failed to cancel invoice",

      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;
