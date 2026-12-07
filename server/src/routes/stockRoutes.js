const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { requireActiveSubscription } = require("../middleware/subscriptionMiddleware");
const {
  claimRequest,
  commitRequest,
  protectRequest,
  replyIfSaved,
  saveReply,
} = require("../middleware/requestKey");
const { getAverageCost } = require("../services/stockCost");
const {
  lockPlan,
  replyToLimit,
  requireRoom,
  withLockedPlan,
} = require("../services/planLimits");

router.use(requireAuth);

const MAX_PRICE = 9999999999.99;
const MAX_QTY = 999999999.999;

function positiveId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function decimal(value, { allowZero = true, max = MAX_QTY, places = 3 } = {}) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    String(value).trim() === "" ||
    !new RegExp(`^\\d+(?:\\.\\d{1,${places}})?$`).test(String(value))
  ) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n > max || (!allowZero && n <= 0) || (allowZero && n < 0)) return null;
  return n;
}

// Read a yes/no setting. Returns undefined when it isn't one.
function flag(value) {
  if ([true, 1, "1", "true"].includes(value)) return 1;
  if ([false, 0, "0", "false"].includes(value)) return 0;
  return undefined;
}

const WHOLE_ONLY = "This product is sold in whole numbers only. Enter a quantity without decimals.";

function textOrNull(value, maxLength) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maxLength) return undefined;
  return value.trim() || null;
}

function sendError(res, status, message, code) {
  return res.status(status).json({ success: false, ...(code ? { code } : {}), message });
}

async function getOwnedProduct(conn, businessId, productId, lock = false) {
  const [rows] = await conn.execute(
    `SELECT id, business_id, name, is_active, whole_numbers
       FROM products
      WHERE id = ? AND business_id = ?
      LIMIT 1 ${lock ? "FOR UPDATE" : ""}`,
    [productId, businessId]
  );
  return rows[0] || null;
}

async function ensureBalance(conn, businessId, productId) {
  await conn.execute(
    `INSERT INTO stock_balances (business_id, product_id, quantity, average_cost)
     VALUES (?, ?, 0, 0)
     ON DUPLICATE KEY UPDATE product_id = VALUES(product_id)`,
    [businessId, productId]
  );
  const [rows] = await conn.execute(
    `SELECT id, quantity, average_cost
       FROM stock_balances
      WHERE business_id = ? AND product_id = ?
      FOR UPDATE`,
    [businessId, productId]
  );
  return rows[0];
}

async function recordMovement(conn, data) {
  const {
    businessId, productId, movementType, quantity, before, after,
    unitCost = 0, totalCost, sourceType = null, sourceDocumentId = null,
    sourceItemId = null, adjustmentId = null, reason = null,
    notes = null, userId = null
  } = data;
  await conn.execute(
    `INSERT INTO stock_movements
      (business_id, product_id, movement_type, quantity, quantity_before,
       quantity_after, unit_cost, total_cost, source_type, source_document_id,
       source_item_id, adjustment_id, reason, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      businessId, productId, movementType, quantity, before, after,
      unitCost, totalCost ?? Number((quantity * unitCost).toFixed(4)), sourceType,
      sourceDocumentId, sourceItemId, adjustmentId, reason, notes, userId
    ]
  );
}

// Overview: counts, stock value and low-stock products.
router.get("/overview", async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const [[summary]] = await pool.execute(
      `SELECT
         COUNT(*) AS product_count,
         COALESCE(SUM(CASE WHEN sb.quantity <= p.minimum_stock THEN 1 ELSE 0 END), 0) AS low_stock_count,
         COALESCE(SUM(sb.quantity * sb.average_cost), 0) AS stock_value,
         -- Adding kg to pieces means nothing, so screens show how many
         -- products are in stock. total_units stays for older app versions.
         COALESCE(SUM(CASE WHEN sb.quantity > 0 THEN 1 ELSE 0 END), 0) AS in_stock_count,
         COALESCE(SUM(sb.quantity), 0) AS total_units
       FROM products p
       LEFT JOIN stock_balances sb
         ON sb.product_id = p.id AND sb.business_id = p.business_id
       WHERE p.business_id = ? AND p.is_active = 1`,
      [businessId]
    );
    const [lowStock] = await pool.execute(
      `SELECT p.id, p.name, p.sku, p.unit, p.minimum_stock,
              COALESCE(sb.quantity, 0) AS quantity
         FROM products p
         LEFT JOIN stock_balances sb
           ON sb.product_id = p.id AND sb.business_id = p.business_id
        WHERE p.business_id = ? AND p.is_active = 1
          AND COALESCE(sb.quantity, 0) <= p.minimum_stock
        ORDER BY (p.minimum_stock - COALESCE(sb.quantity, 0)) DESC, p.name
        LIMIT 10`,
      [businessId]
    );
    return res.json({ success: true, data: { ...summary, low_stock_products: lowStock } });
  } catch (error) {
    console.error("Stock overview error:", error);
    return sendError(res, 500, "Failed to load stock overview");
  }
});

// Product categories
router.get("/categories", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT c.id, c.name, c.description, c.is_active, c.created_at,
              COUNT(p.id) AS product_count
         FROM product_categories c
         LEFT JOIN products p
           ON p.category_id = c.id AND p.business_id = c.business_id
        WHERE c.business_id = ?
        GROUP BY c.id, c.name, c.description, c.is_active, c.created_at
        ORDER BY c.name`,
      [req.user.businessId]
    );
    return res.json({ success: true, data: rows });
  } catch (error) {
    console.error("Stock categories list error:", error);
    return sendError(res, 500, "Failed to fetch product categories");
  }
});

router.post("/categories", requireActiveSubscription, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const description = textOrNull(req.body?.description, 500);
    if (!name || name.length > 100 || description === undefined) {
      return sendError(res, 400, "Enter a category name (maximum 100 characters) and valid description");
    }
    const [result] = await pool.execute(
      `INSERT INTO product_categories (business_id, name, description)
       VALUES (?, ?, ?)`,
      [req.user.businessId, name, description]
    );
    const [rows] = await pool.execute(
      `SELECT id, name, description, is_active, created_at
         FROM product_categories WHERE id = ? AND business_id = ?`,
      [result.insertId, req.user.businessId]
    );
    return res.status(201).json({ success: true, message: "Product category created", data: rows[0] });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return sendError(res, 409, "This category already exists");
    console.error("Stock category create error:", error);
    return sendError(res, 500, "Failed to create product category");
  }
});

router.patch("/categories/:id", requireActiveSubscription, async (req, res) => {
  const id = positiveId(req.params.id);
  if (!id) return sendError(res, 400, "Invalid category ID");
  const updates = [];
  const values = [];
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "name")) {
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 100) return sendError(res, 400, "Category name is required (maximum 100 characters)");
    updates.push("name = ?");
    values.push(name);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "description")) {
    const description = textOrNull(req.body.description, 500);
    if (description === undefined) return sendError(res, 400, "Invalid category description");
    updates.push("description = ?");
    values.push(description);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "is_active")) {
    if (![true, false, 0, 1].includes(req.body.is_active)) return sendError(res, 400, "is_active must be boolean");
    updates.push("is_active = ?");
    values.push(req.body.is_active === true || req.body.is_active === 1 ? 1 : 0);
  }
  if (!updates.length) return sendError(res, 400, "Provide a category field to update");
  try {
    values.push(id, req.user.businessId);
    const [result] = await pool.execute(
      `UPDATE product_categories SET ${updates.join(", ")}
        WHERE id = ? AND business_id = ?`,
      values
    );
    if (!result.affectedRows) {
      const [found] = await pool.execute(
        "SELECT id FROM product_categories WHERE id = ? AND business_id = ?",
        [id, req.user.businessId]
      );
      if (!found.length) return sendError(res, 404, "Product category not found");
    }
    const [rows] = await pool.execute(
      `SELECT id, name, description, is_active, created_at, updated_at
         FROM product_categories WHERE id = ? AND business_id = ?`,
      [id, req.user.businessId]
    );
    return res.json({ success: true, data: rows[0] });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return sendError(res, 409, "This category name already exists");
    console.error("Stock category update error:", error);
    return sendError(res, 500, "Failed to update product category");
  }
});

const productSelect = `
  SELECT p.id, p.category_id, pc.name AS category_name, p.name, p.sku,
         p.description, p.unit, p.whole_numbers, p.purchase_price, p.selling_price,
         p.hsn_code, p.supply_type, p.gst_rate, p.minimum_stock, p.is_active,
         COALESCE(sb.quantity, 0) AS stock_quantity,
         COALESCE(sb.average_cost, 0) AS average_cost,
         p.created_at, p.updated_at
    FROM products p
    LEFT JOIN product_categories pc
      ON pc.id = p.category_id AND pc.business_id = p.business_id
    LEFT JOIN stock_balances sb
      ON sb.product_id = p.id AND sb.business_id = p.business_id`;

router.get("/products", async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const includeInactive = req.query.include_inactive === "true";
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;
    const where = ["p.business_id = ?"];
    const params = [businessId];
    if (!includeInactive) where.push("p.is_active = 1");
    if (q) {
      where.push("(p.name LIKE ? OR p.sku LIKE ?)");
      params.push(`%${q}%`, `%${q}%`);
    }
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM products p WHERE ${where.join(" AND ")}`,
      params
    );
    const [rows] = await pool.execute(
      `${productSelect} WHERE ${where.join(" AND ")}
        ORDER BY p.name LIMIT ${limit} OFFSET ${offset}`,
      params
    );
    return res.json({
      success: true,
      data: rows,
      pagination: { page, limit, total: countRows[0].total, pages: Math.ceil(countRows[0].total / limit) }
    });
  } catch (error) {
    console.error("Stock products list error:", error);
    return sendError(res, 500, "Failed to fetch products");
  }
});

router.post("/products", protectRequest("CREATE_PRODUCT"), requireActiveSubscription, async (req, res) => {
  const body = req.body || {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const sku = textOrNull(body.sku, 80);
  const description = textOrNull(body.description, 65535);
  const unit = typeof body.unit === "string" ? body.unit.trim() : "pcs";
  const wholeNumbers = body.whole_numbers === undefined ? 0 : flag(body.whole_numbers);
  const purchasePrice = decimal(body.purchase_price ?? 0, { max: MAX_PRICE, places: 2 });
  const sellingPrice = decimal(body.selling_price ?? 0, { max: MAX_PRICE, places: 2 });
  const gstRate = decimal(body.gst_rate ?? 0, { max: 100, places: 2 });
  const minimumStock = decimal(body.minimum_stock ?? 0, { max: MAX_QTY, places: 3 });
  const categoryId = body.category_id === null || body.category_id === undefined || body.category_id === ""
    ? null : positiveId(body.category_id);
  const hsnCode = textOrNull(body.hsn_code, 8);
  const supplyType = body.supply_type ?? "GOODS";
  const openingQty = decimal(body.opening_stock ?? 0, { max: MAX_QTY, places: 3 });
  const openingCost = decimal(body.opening_cost ?? body.purchase_price ?? 0, { max: MAX_PRICE, places: 2 });

  if (!name || name.length > 150 || sku === undefined || description === undefined ||
      !unit || unit.length > 30 || wholeNumbers === undefined || purchasePrice === null || sellingPrice === null ||
      gstRate === null || minimumStock === null || openingQty === null || openingCost === null ||
      (body.category_id && !categoryId) ||
      (hsnCode !== null && (hsnCode === undefined || !/^(?:\d{4}|\d{6}|\d{8})$/.test(hsnCode))) ||
      !["GOODS", "MIXED"].includes(supplyType)) {
    return sendError(res, 400, "Invalid product details. Check name, prices, GST, HSN, unit, category and opening stock.");
  }
  if (wholeNumbers && (!Number.isInteger(openingQty) || !Number.isInteger(minimumStock))) {
    return sendError(res, 400, "This product is sold in whole numbers only, so its opening stock and low stock level can't have decimals.");
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // This must come first, so a repeated request waits before any checks.
    await claimRequest(conn, req);
    const businessId = req.user.businessId;
    // Lock the plan before anything else is read, so the count includes other
    // requests.
    const plan = await lockPlan(conn, businessId);
    await requireRoom(conn, plan, "items");
    if (categoryId) {
      const [cats] = await conn.execute(
        "SELECT id FROM product_categories WHERE id = ? AND business_id = ? AND is_active = 1 FOR UPDATE",
        [categoryId, businessId]
      );
      if (!cats.length) {
        await conn.rollback();
        return sendError(res, 400, "Selected product category is invalid or inactive");
      }
    }
    const [insert] = await conn.execute(
      `INSERT INTO products
        (business_id, category_id, name, sku, description, unit, whole_numbers,
         purchase_price, selling_price, hsn_code, supply_type, gst_rate, minimum_stock)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, categoryId, name, sku, description, unit, wholeNumbers, purchasePrice,
       sellingPrice, hsnCode, supplyType, gstRate, minimumStock]
    );
    const productId = insert.insertId;
    await conn.execute(
      "INSERT INTO stock_balances (business_id, product_id, quantity, average_cost) VALUES (?, ?, 0, 0)",
      [businessId, productId]
    );
    if (openingQty > 0) {
      await conn.execute(
        `UPDATE stock_balances SET quantity = ?, average_cost = ?
          WHERE business_id = ? AND product_id = ?`,
        [openingQty, openingCost, businessId, productId]
      );
      await recordMovement(conn, {
        businessId, productId, movementType: "OPENING", quantity: openingQty,
        before: 0, after: openingQty, unitCost: openingCost,
        reason: "Opening stock", notes: "Opening balance entered during product creation",
        userId: req.user.userId
      });
    }
    const [rows] = await conn.execute(
      `${productSelect} WHERE p.id = ? AND p.business_id = ?`,
      [productId, businessId]
    );
    const reply = { success: true, message: "Product created successfully", data: rows[0] };
    await saveReply(conn, req, reply);
    await commitRequest(conn, req);
    return res.status(201).json(reply);
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (await replyIfSaved(error, req, res)) return;
    if (replyToLimit(error, res)) return;
    if (error.code === "ER_DUP_ENTRY") return sendError(res, 409, "A product with this SKU already exists");
    console.error("Stock product create error:", error);
    return sendError(res, 500, "Failed to create product");
  } finally {
    conn.release();
  }
});

router.patch("/products/:id", requireActiveSubscription, async (req, res) => {
  const id = positiveId(req.params.id);
  if (!id) return sendError(res, 400, "Invalid product ID");
  const allowed = ["category_id", "name", "sku", "description", "unit", "whole_numbers", "purchase_price",
    "selling_price", "hsn_code", "supply_type", "gst_rate", "minimum_stock", "is_active"];
  const fields = allowed.filter((f) => Object.prototype.hasOwnProperty.call(req.body || {}, f));
  if (!fields.length) return sendError(res, 400, "Provide at least one product field to update");

  const updates = [];
  const values = [];
  for (const field of fields) {
    const value = req.body[field];
    if (field === "name") {
      if (typeof value !== "string" || !value.trim() || value.trim().length > 150) return sendError(res, 400, "Invalid product name");
      updates.push("name = ?"); values.push(value.trim());
    } else if (field === "sku" || field === "description" || field === "hsn_code") {
      const max = field === "sku" ? 80 : field === "hsn_code" ? 8 : 65535;
      const clean = textOrNull(value, max);
      if (clean === undefined || (field === "hsn_code" && clean !== null && !/^(?:\d{4}|\d{6}|\d{8})$/.test(clean))) return sendError(res, 400, `Invalid ${field}`);
      updates.push(`${field} = ?`); values.push(clean);
    } else if (field === "unit") {
      if (typeof value !== "string" || !value.trim() || value.trim().length > 30) return sendError(res, 400, "Invalid unit");
      updates.push("unit = ?"); values.push(value.trim());
    } else if (["purchase_price", "selling_price", "gst_rate", "minimum_stock"].includes(field)) {
      const n = decimal(value, { max: field === "gst_rate" ? 100 : field === "minimum_stock" ? MAX_QTY : MAX_PRICE, places: field === "minimum_stock" ? 3 : 2 });
      if (n === null) return sendError(res, 400, `Invalid ${field}`);
      updates.push(`${field} = ?`); values.push(n);
    } else if (field === "category_id") {
      const categoryId = value === null || value === "" ? null : positiveId(value);
      if (value !== null && value !== "" && !categoryId) return sendError(res, 400, "Invalid category ID");
      if (categoryId) {
        const [cats] = await pool.execute(
          "SELECT id FROM product_categories WHERE id = ? AND business_id = ? AND is_active = 1",
          [categoryId, req.user.businessId]
        );
        if (!cats.length) return sendError(res, 400, "Selected category is invalid or inactive");
      }
      updates.push("category_id = ?"); values.push(categoryId);
    } else if (field === "whole_numbers") {
      const on = flag(value);
      if (on === undefined) return sendError(res, 400, "whole_numbers must be true or false");
      updates.push("whole_numbers = ?"); values.push(on);
    } else if (field === "supply_type") {
      if (!["GOODS", "MIXED"].includes(value)) return sendError(res, 400, "supply_type must be GOODS or MIXED");
      updates.push("supply_type = ?"); values.push(value);
    } else if (field === "is_active") {
      if (![true, false, 0, 1].includes(value)) return sendError(res, 400, "is_active must be boolean");
      updates.push("is_active = ?"); values.push(value === true || value === 1 ? 1 : 0);
    }
  }

  try {
    values.push(id, req.user.businessId);
    const [result] = await withLockedPlan(
      req.user.businessId,
      async (conn, checkRoom) => {
        if ([1, true].includes(req.body.is_active)) {
          const product = await getOwnedProduct(conn, req.user.businessId, id, true);
          // Turning it back on needs a free space.
          if (product && !Number(product.is_active)) await checkRoom("items");
        }
        return conn.execute(
          `UPDATE products SET ${updates.join(", ")} WHERE id = ? AND business_id = ?`,
          values
        );
      }
    );
    if (!result.affectedRows) {
      const [found] = await pool.execute("SELECT id FROM products WHERE id = ? AND business_id = ?", [id, req.user.businessId]);
      if (!found.length) return sendError(res, 404, "Product not found");
    }
    const [rows] = await pool.execute(`${productSelect} WHERE p.id = ? AND p.business_id = ?`, [id, req.user.businessId]);
    return res.json({ success: true, message: "Product updated successfully", data: rows[0] });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return sendError(res, 409, "A product with this SKU already exists");
    if (replyToLimit(error, res)) return;
    console.error("Stock product update error:", error);
    return sendError(res, 500, "Failed to update product");
  }
});

// Shared stock-in / stock-out transaction.
async function postStockMovement(req, res, movementType) {
  const businessId = req.user.businessId;
  const productId = positiveId(req.body?.product_id);
  const quantity = decimal(req.body?.quantity, { allowZero: false, max: MAX_QTY, places: 3 });
  const reason = textOrNull(req.body?.reason, 500);
  const notes = textOrNull(req.body?.notes, 1000);
  // Stock in takes the cost of one item, or the total paid. Shops that buy a
  // pack and sell loose items know the total, and the cost of one sheet or
  // gram can need more than 2 decimal places.
  const hasTotal = movementType === "STOCK_IN" &&
    req.body?.total_cost !== undefined && req.body?.total_cost !== null && req.body?.total_cost !== "";
  const totalPaid = hasTotal ? decimal(req.body.total_cost, { max: MAX_PRICE, places: 2 }) : null;
  let unitCost = null;
  if (movementType === "STOCK_IN") {
    unitCost = hasTotal
      ? (totalPaid === null || quantity === null ? null : Number((totalPaid / quantity).toFixed(4)))
      : decimal(req.body?.unit_cost, { max: MAX_PRICE, places: 2 });
  }
  if (!productId || quantity === null || reason === undefined || notes === undefined ||
      (movementType === "STOCK_IN" && unitCost === null) ||
      (movementType === "STOCK_OUT" && !reason)) {
    return sendError(res, 400, "Provide a valid product, positive quantity, reason and the cost of one item or the total paid");
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // This must come first, so a repeated request waits before any checks.
    await claimRequest(conn, req);
    const product = await getOwnedProduct(conn, businessId, productId, true);
    if (!product || !product.is_active) {
      await conn.rollback();
      return sendError(res, 404, "Active product not found");
    }
    if (Number(product.whole_numbers) && !Number.isInteger(quantity)) {
      await conn.rollback();
      return sendError(res, 400, WHOLE_ONLY, "WHOLE_NUMBERS_ONLY");
    }
    const balance = await ensureBalance(conn, businessId, productId);
    const before = Number(balance.quantity);
    const oldAverage = Number(balance.average_cost);
    if (movementType === "STOCK_OUT" && quantity > before) {
      await conn.rollback();
      return sendError(res, 409, `Insufficient stock. Available quantity: ${before}`, "INSUFFICIENT_STOCK");
    }
    const after = movementType === "STOCK_IN" ? before + quantity : before - quantity;
    let newAverage = oldAverage;
    let movementCost = oldAverage;
    if (movementType === "STOCK_IN") {
      newAverage = getAverageCost(
        { quantity: before, cost: oldAverage },
        { quantity, cost: unitCost }
      );
      movementCost = unitCost;
    }
    await conn.execute(
      `UPDATE stock_balances SET quantity = ?, average_cost = ?
        WHERE business_id = ? AND product_id = ?`,
      [after, newAverage, businessId, productId]
    );
    if (movementType === "STOCK_IN") {
      // Keep the product's purchase price at the latest cost, so new stock and
      // price checks don't start from an old or mistyped figure.
      await conn.execute(
        "UPDATE products SET purchase_price = ? WHERE id = ? AND business_id = ?",
        [Number(unitCost.toFixed(2)), productId, businessId]
      );
    }
    await recordMovement(conn, {
      businessId, productId, movementType, quantity, before, after,
      unitCost: movementCost, totalCost: hasTotal ? totalPaid : undefined,
      reason, notes, userId: req.user.userId
    });
    const reply = {
      success: true, message: movementType === "STOCK_IN" ? "Stock added successfully" : "Stock removed successfully",
      data: { product_id: productId, quantity_before: before, quantity_added_or_removed: quantity, quantity_after: after, average_cost: newAverage, ...(movementType === "STOCK_IN" ? { unit_cost: unitCost } : {}) }
    };
    await saveReply(conn, req, reply);
    await commitRequest(conn, req);
    return res.status(201).json(reply);
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (await replyIfSaved(error, req, res)) return;
    console.error(`${movementType} error:`, error);
    return sendError(res, 500, "Failed to save stock movement");
  } finally {
    conn.release();
  }
}

router.post("/stock-in", protectRequest("STOCK_IN"), requireActiveSubscription, (req, res) => postStockMovement(req, res, "STOCK_IN"));
router.post("/stock-out", protectRequest("STOCK_OUT"), requireActiveSubscription, (req, res) => postStockMovement(req, res, "STOCK_OUT"));

// Reconcile system quantity against a physical count. One adjustment document per request.
router.post("/adjustments", protectRequest("ADJUST_STOCK"), requireActiveSubscription, async (req, res) => {
  const items = req.body?.items;
  const reason = textOrNull(req.body?.reason, 500);
  const notes = textOrNull(req.body?.notes, 1000);
  if (!Array.isArray(items) || !items.length || items.length > 100 ||
      !reason || reason === undefined || notes === undefined) {
    return sendError(res, 400, "Provide a reason and between 1 and 100 adjustment items");
  }
  const normalized = [];
  const seen = new Set();
  for (const item of items) {
    const productId = positiveId(item?.product_id);
    const actual = decimal(item?.actual_quantity, { max: MAX_QTY, places: 3 });
    if (!productId || actual === null || seen.has(productId)) return sendError(res, 400, "Each item needs a unique product_id and valid actual_quantity");
    seen.add(productId);
    normalized.push({ productId, actual });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // This must come first, so a repeated request waits before any checks.
    await claimRequest(conn, req);
    const businessId = req.user.businessId;
    const adjustmentNumber = `ADJ-${Date.now()}-${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`;
    const [header] = await conn.execute(
      `INSERT INTO stock_adjustments (business_id, adjustment_number, reason, notes, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [businessId, adjustmentNumber, reason, notes, req.user.userId]
    );
    const adjustmentId = header.insertId;
    const changes = [];
    for (const item of normalized) {
      const product = await getOwnedProduct(conn, businessId, item.productId, true);
      if (!product || !product.is_active) throw Object.assign(new Error("One or more products are missing or inactive"), { statusCode: 404 });
      if (Number(product.whole_numbers) && !Number.isInteger(item.actual)) {
        throw Object.assign(new Error(`${product.name} is counted in whole numbers only. Enter the count without decimals.`), { statusCode: 400 });
      }
      const balance = await ensureBalance(conn, businessId, item.productId);
      const before = Number(balance.quantity);
      const averageCost = Number(balance.average_cost);
      const delta = item.actual - before;
      if (Math.abs(delta) < 0.0005) {
        changes.push({ product_id: item.productId, quantity_before: before, actual_quantity: item.actual, difference: 0 });
        continue;
      }
      const type = delta > 0 ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT";
      await conn.execute(
        `UPDATE stock_balances SET quantity = ? WHERE business_id = ? AND product_id = ?`,
        [item.actual, businessId, item.productId]
      );
      await recordMovement(conn, {
        businessId, productId: item.productId, movementType: type,
        quantity: Math.abs(delta), before, after: item.actual, unitCost: averageCost,
        adjustmentId, reason, notes, userId: req.user.userId
      });
      changes.push({ product_id: item.productId, quantity_before: before, actual_quantity: item.actual, difference: delta });
    }
    const reply = {
      success: true, message: "Stock adjustment saved",
      data: { adjustment_id: adjustmentId, adjustment_number: adjustmentNumber, items: changes }
    };
    await saveReply(conn, req, reply);
    await commitRequest(conn, req);
    return res.status(201).json(reply);
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (await replyIfSaved(error, req, res)) return;
    if (error.statusCode) return sendError(res, error.statusCode, error.message);
    console.error("Stock adjustment error:", error);
    return sendError(res, 500, "Failed to save stock adjustment");
  } finally {
    conn.release();
  }
});

// Paginated movement ledger. Never exposes another business's records.
router.get("/movements", async (req, res) => {
  try {
    const businessId = req.user.businessId;
    const productId = req.query.product_id ? positiveId(req.query.product_id) : null;
    if (req.query.product_id && !productId) return sendError(res, 400, "Invalid product ID");
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;
    const where = ["m.business_id = ?"];
    const params = [businessId];
    if (productId) { where.push("m.product_id = ?"); params.push(productId); }
    if (req.query.movement_type) {
      const types = ["OPENING", "STOCK_IN", "STOCK_OUT", "SALE", "SALE_REVERSAL", "SALE_RETURN", "ADJUSTMENT_IN", "ADJUSTMENT_OUT"];
      if (!types.includes(req.query.movement_type)) return sendError(res, 400, "Invalid movement type");
      where.push("m.movement_type = ?"); params.push(req.query.movement_type);
    }
    const [count] = await pool.execute(
      `SELECT COUNT(*) AS total FROM stock_movements m WHERE ${where.join(" AND ")}`, params
    );
    const [rows] = await pool.execute(
      `SELECT m.id, m.product_id, p.name AS product_name, p.sku, m.movement_type,
              m.quantity, m.quantity_before, m.quantity_after, m.unit_cost, m.total_cost,
              m.source_type, m.source_document_id, m.source_item_id, m.adjustment_id,
              m.reason, m.notes, m.created_at
         FROM stock_movements m
         INNER JOIN products p ON p.id = m.product_id AND p.business_id = m.business_id
        WHERE ${where.join(" AND ")}
        ORDER BY m.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params
    );
    return res.json({
      success: true, data: rows,
      pagination: { page, limit, total: count[0].total, pages: Math.ceil(count[0].total / limit) }
    });
  } catch (error) {
    console.error("Stock movement history error:", error);
    return sendError(res, 500, "Failed to fetch stock movement history");
  }
});

module.exports = router;
