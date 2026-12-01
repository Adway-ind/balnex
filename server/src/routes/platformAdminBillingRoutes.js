
const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

router.use(requirePlatformAdmin);
router.use(requireAdminPermission("billing.read"));

const VALID_STATUSES = ["PENDING", "PAID", "FAILED", "REFUNDED", "REVIEW"];

function parseDate(value, fieldName) {
  if (value === undefined || value === "") return null;

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error(`${fieldName} must use YYYY-MM-DD format.`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`${fieldName} is not a valid date.`);
  }

  return value;
}

function buildFilters(query) {
  const conditions = [];
  const params = [];

  if (query.status) {
    const status = String(query.status).toUpperCase();

    if (!VALID_STATUSES.includes(status)) {
      throw new Error(
        `status must be one of: ${VALID_STATUSES.join(", ")}.`
      );
    }

    conditions.push("sp.payment_status = ?");
    params.push(status);
  }

  if (query.business_id !== undefined && query.business_id !== "") {
    const businessId = Number(query.business_id);

    if (!Number.isSafeInteger(businessId) || businessId <= 0) {
      throw new Error("business_id must be a positive integer.");
    }

    conditions.push("sp.business_id = ?");
    params.push(businessId);
  }

  if (query.provider) {
    if (
      typeof query.provider !== "string" ||
      query.provider.trim().length > 50
    ) {
      throw new Error("provider must be at most 50 characters.");
    }

    conditions.push("sp.payment_provider = ?");
    params.push(query.provider.trim());
  }

  const from = parseDate(query.from, "from");
  const to = parseDate(query.to, "to");

  if (from && to && from > to) {
    throw new Error("'from' cannot be later than 'to'.");
  }

  if (from) {
    conditions.push("sp.created_at >= ?");
    params.push(`${from} 00:00:00`);
  }

  if (to) {
    conditions.push("sp.created_at < DATE_ADD(?, INTERVAL 1 DAY)");
    params.push(`${to} 00:00:00`);
  }

  return {
    where: conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "",
    params,
  };
}

// GET /api/platform-admin/billing/summary
router.get("/summary", async (req, res) => {
  try {
    const filters = buildFilters(req.query);

    const [rows] = await pool.execute(
      `SELECT
         sp.currency,
         COUNT(*) AS payment_count,
         SUM(CASE WHEN sp.payment_status = 'PAID'
                  THEN sp.amount ELSE 0 END) AS collected_amount,
         SUM(CASE WHEN sp.payment_status = 'PENDING'
                  THEN sp.amount ELSE 0 END) AS pending_amount,
         SUM(CASE WHEN sp.payment_status = 'FAILED'
                  THEN sp.amount ELSE 0 END) AS failed_amount,
         SUM(CASE WHEN sp.payment_status = 'REFUNDED'
                  THEN sp.amount ELSE 0 END) AS refunded_amount,
         SUM(CASE WHEN sp.payment_status = 'REVIEW'
                  THEN sp.amount ELSE 0 END) AS review_amount,
         SUM(sp.payment_status = 'PAID') AS paid_count,
         SUM(sp.payment_status = 'PENDING') AS pending_count,
         SUM(sp.payment_status = 'FAILED') AS failed_count,
         SUM(sp.payment_status = 'REFUNDED') AS refunded_count,
         SUM(sp.payment_status = 'REVIEW') AS review_count
       FROM subscription_payments sp
       ${filters.where}
       GROUP BY sp.currency
       ORDER BY sp.currency`,
      filters.params
    );

    return res.json({
      success: true,
      summary: rows.map((row) => ({
        currency: row.currency,
        payment_count: Number(row.payment_count),
        collected_amount: Number(row.collected_amount),
        pending_amount: Number(row.pending_amount),
        failed_amount: Number(row.failed_amount),
        refunded_amount: Number(row.refunded_amount),
        review_amount: Number(row.review_amount),
        paid_count: Number(row.paid_count),
        pending_count: Number(row.pending_count),
        failed_count: Number(row.failed_count),
        refunded_count: Number(row.refunded_count),
        review_count: Number(row.review_count),
      })),
      note:
        "Amounts are based on recorded subscription payment statuses, not independently verified gateway settlements.",
    });
  } catch (error) {
    if (
      error.message.includes("must ") ||
      error.message.includes("cannot be") ||
      error.message.includes("is not a valid date") ||
      error.message.includes("status must")
    ) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    console.error("Platform billing summary error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load billing summary.",
    });
  }
});

// GET /api/platform-admin/billing/transactions
router.get("/transactions", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    return res.status(400).json({
      success: false,
      message: "page must be positive; limit must be between 1 and 100.",
    });
  }

  try {
    const filters = buildFilters(req.query);
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    if (search.length > 100) {
      return res.status(400).json({
        success: false,
        message: "search must be at most 100 characters.",
      });
    }

    let where = filters.where;
    const params = [...filters.params];

    if (search) {
      const searchCondition = `(
        b.name LIKE ?
        OR CAST(sp.id AS CHAR) LIKE ?
        OR CAST(sp.subscription_id AS CHAR) LIKE ?
        OR sp.provider_order_id LIKE ?
        OR sp.provider_payment_id LIKE ?
        OR sp.provider_reference LIKE ?
      )`;

      where = where
        ? `${where} AND ${searchCondition}`
        : `WHERE ${searchCondition}`;

      const pattern = `%${search}%`;
      params.push(
        pattern,
        pattern,
        pattern,
        pattern,
        pattern,
        pattern
      );
    }

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM subscription_payments sp
       LEFT JOIN businesses b ON b.id = sp.business_id
       ${where}`,
      params
    );

    const offset = (page - 1) * limit;

    const [rows] = await pool.execute(
      `SELECT
         sp.id,
         sp.subscription_id,
         sp.business_id,
         b.name AS business_name,
         sp.amount,
         sp.currency,
         sp.payment_status,
         sp.payment_provider,
         sp.provider_order_id,
         sp.provider_payment_id,
         sp.provider_reference,
         sp.paid_at,
         sp.created_at,
         sp.updated_at
       FROM subscription_payments sp
       LEFT JOIN businesses b ON b.id = sp.business_id
       ${where}
       ORDER BY sp.created_at DESC, sp.id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    return res.json({
      success: true,
      transactions: rows.map((row) => ({
        ...row,
        amount: Number(row.amount),
      })),
      pagination: {
        page,
        limit,
        total: Number(countRows[0].total),
        totalPages: Math.ceil(Number(countRows[0].total) / limit),
      },
    });
  } catch (error) {
    if (
      error.message.includes("must ") ||
      error.message.includes("cannot be") ||
      error.message.includes("is not a valid date") ||
      error.message.includes("status must")
    ) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    console.error("Platform billing transactions error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load billing transactions.",
    });
  }
});

module.exports = router;
