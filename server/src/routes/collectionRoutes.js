const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { moneyReceived } = require("../services/customerAdvances");

const router = express.Router();
const MAX_LIMIT = 500;

router.use(requireAuth);

function isValidDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

// Build the shared filter. Every query is limited to the signed-in business.
function getFilter(req) {
  const { from, to } = req.query;

  if (
    (from !== undefined && !isValidDay(from)) ||
    (to !== undefined && !isValidDay(to)) ||
    (from && to && from > to)
  ) {
    return null;
  }

  const where = ["i.business_id = ?"];
  const params = [req.user.businessId];

  if (from) {
    where.push("p.payment_date >= ?");
    params.push(from);
  }

  if (to) {
    where.push("p.payment_date < DATE_ADD(?, INTERVAL 1 DAY)");
    params.push(to);
  }

  return { where: where.join(" AND "), params };
}

const invalidDates = (res) =>
  res.status(400).json({
    success: false,
    message: "Choose valid dates, with the start date first.",
  });

// GET /api/payments?from=YYYY-MM-DD&to=YYYY-MM-DD&page=1&limit=100
// `amount` is what went on the bill and `received` is the money that came in,
// with any part kept as an advance. received=1 leaves out bills paid from an
// advance, because no money came in for those.
// Payments stay listed even if their customer has been deleted.
router.get("/", async (req, res) => {
  const filter = getFilter(req);
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 100);

  if (!filter) return invalidDates(res);

  // page and limit are checked here because they are placed in the SQL.
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_LIMIT
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid page or limit.",
    });
  }

  try {
    const money = await moneyReceived(pool);
    if (req.query.received === "1") filter.where += ` AND ${money.where}`;

    const [[count]] = await pool.execute(
      `SELECT COUNT(*) AS total
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
        WHERE ${filter.where}`,
      filter.params,
    );

    const [payments] = await pool.execute(
      `SELECT p.id, p.invoice_id, p.amount, p.payment_method,
              DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS payment_date,
              p.notes, p.created_at,
              ${money.kept} AS advance_kept,
              CASE WHEN ${money.where} THEN ${money.amount} ELSE 0 END
                AS received,
              -- Parts of one payment split across invoices share this.
              CASE
                WHEN p.idempotency_key REGEXP ':[0-9]+$'
                THEN SUBSTRING_INDEX(p.idempotency_key, ':', 1)
              END AS split_group,
              i.customer_id, i.invoice_number,
              i.total_amount AS invoice_total,
              c.name AS customer_name, c.phone AS customer_phone,
              GREATEST(
                0,
                i.total_amount - (
                  SELECT COALESCE(SUM(paid.amount), 0)
                    FROM payments paid
                   WHERE paid.invoice_id = i.id
                )
              ) AS current_outstanding
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN customers c
           ON c.id = i.customer_id
          AND c.business_id = i.business_id
         ${money.join}
        WHERE ${filter.where}
        ORDER BY p.payment_date DESC, p.id DESC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      filter.params,
    );

    const total = Number(count.total);

    return res.json({
      success: true,
      data: payments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("List payments error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load payments.",
    });
  }
});

// GET /api/payments/summary?from=YYYY-MM-DD&to=YYYY-MM-DD
// Totals use the date each payment was received, not the invoice date.
router.get("/summary", async (req, res) => {
  const filter = getFilter(req);

  if (!filter) return invalidDates(res);

  try {
    const money = await moneyReceived(pool);
    const [rows] = await pool.execute(
      `SELECT DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS day,
              p.payment_method AS method,
              COUNT(*) AS payment_count,
              SUM(${money.amount}) AS amount
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         ${money.join}
        WHERE ${filter.where} AND ${money.where}
        GROUP BY day, method
        ORDER BY day`,
      filter.params,
    );

    const days = new Map();
    const methods = new Map();
    let count = 0;
    let paise = 0;

    // Add in paise so that decimals cannot change the totals.
    for (const row of rows) {
      const rowPaise = Math.round(Number(row.amount) * 100);
      const rowCount = Number(row.payment_count);

      count += rowCount;
      paise += rowPaise;
      days.set(row.day, (days.get(row.day) || 0) + rowPaise);

      const method = methods.get(row.method) || { count: 0, paise: 0 };
      method.count += rowCount;
      method.paise += rowPaise;
      methods.set(row.method, method);
    }

    return res.json({
      success: true,
      data: {
        total: paise / 100,
        count,
        days: [...days].map(([day, value]) => ({ day, amount: value / 100 })),
        methods: [...methods]
          .map(([method, value]) => ({
            method,
            count: value.count,
            amount: value.paise / 100,
          }))
          .sort((a, b) => b.amount - a.amount),
      },
    });
  } catch (error) {
    console.error("Payment summary error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load payment totals.",
    });
  }
});

module.exports = router;
