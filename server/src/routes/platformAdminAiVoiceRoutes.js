const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

router.use(requirePlatformAdmin);

// Check whether the logged-in admin can view AI & Voice analytics.
function requireAiVoiceRead(req, res, next) {
  const permissions = req.platformAdmin?.permissions || [];

  if (!permissions.includes("ai_calls.read")) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to view AI call logs.",
    });
  }

  next();
}

router.use(requireAiVoiceRead);

// GET /api/platform-admin/ai-voice/overview
router.get("/overview", async (req, res) => {
  try {
    const [[summaryRows], [statusRows], [usageRows], [dailyRows]] =
      await Promise.all([
        pool.execute(`
      SELECT
        COUNT(*) AS total_calls,
        COALESCE(SUM(DATE(created_at) = CURDATE()), 0) AS calls_today,

        COALESCE(SUM(call_status = 'COMPLETED'), 0)
          AS completed_calls,

        COALESCE(SUM(call_status = 'FAILED'), 0)
          AS failed_calls,

        COALESCE(SUM(call_status IN ('NO_ANSWER', 'NO ANSWER')), 0)
          AS no_answer_calls,

        COALESCE(SUM(call_status = 'BUSY'), 0)
          AS busy_calls,

        COALESCE(
          SUM(call_status IN ('QUEUED', 'INITIATED', 'CONNECTED')),
          0
        ) AS in_progress_calls,

        COALESCE(SUM(call_duration_seconds), 0)
          AS total_duration_seconds,

        COALESCE(SUM(is_billable = 1), 0)
          AS billable_calls

      FROM ai_call_logs
    `),

        pool.execute(`
      SELECT
        call_status,
        COUNT(*) AS total
      FROM ai_call_logs
      GROUP BY call_status
      ORDER BY total DESC
    `),

        pool.execute(`
      SELECT
        usage_type,
        COUNT(*) AS total_calls,
        COALESCE(SUM(usage_price), 0) AS usage_amount,
        COALESCE(SUM(is_billable = 1), 0) AS billable_calls
      FROM ai_call_logs
      GROUP BY usage_type
    `),

        pool.execute(`
      SELECT
        DATE(created_at) AS call_date,
        COUNT(*) AS total_calls,

        COALESCE(SUM(call_status = 'COMPLETED'), 0)
          AS completed_calls,

        COALESCE(SUM(call_status = 'FAILED'), 0)
          AS failed_calls

      FROM ai_call_logs
      WHERE created_at >= CURDATE() - INTERVAL 6 DAY
      GROUP BY DATE(created_at)
      ORDER BY call_date ASC
    `),
      ]);

    const summary = summaryRows[0];

    return res.json({
      success: true,
      overview: {
        totalCalls: Number(summary.total_calls || 0),
        callsToday: Number(summary.calls_today || 0),
        completedCalls: Number(summary.completed_calls || 0),
        failedCalls: Number(summary.failed_calls || 0),
        noAnswerCalls: Number(summary.no_answer_calls || 0),
        busyCalls: Number(summary.busy_calls || 0),
        inProgressCalls: Number(summary.in_progress_calls || 0),
        totalDurationSeconds: Number(summary.total_duration_seconds || 0),
        billableCalls: Number(summary.billable_calls || 0),
        statuses: statusRows.map((row) => ({
          status: row.call_status,
          total: Number(row.total || 0),
        })),
        usage: usageRows.map((row) => ({
          type: row.usage_type,
          totalCalls: Number(row.total_calls || 0),
          usageAmount: Number(row.usage_amount || 0),
          billableCalls: Number(row.billable_calls || 0),
        })),
        dailyTrends: dailyRows.map((row) => ({
          date:
            row.call_date instanceof Date
              ? row.call_date.toISOString().slice(0, 10)
              : String(row.call_date).slice(0, 10),
          totalCalls: Number(row.total_calls || 0),
          completedCalls: Number(row.completed_calls || 0),
          failedCalls: Number(row.failed_calls || 0),
        })),
      },
    });
  } catch (error) {
    console.error("Platform admin AI & Voice overview error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load AI & Voice analytics.",
    });
  }
});

// GET /api/platform-admin/ai-voice/calls
// Supports: page, limit, status, businessId, search, dateFrom, dateTo
router.get("/calls", async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);

    const requestedLimit = Number.parseInt(req.query.limit, 10) || 20;

    const limit = Math.min(100, Math.max(1, requestedLimit));
    const offset = (page - 1) * limit;

    const allowedStatuses = [
      "QUEUED",
      "INITIATED",
      "CONNECTED",
      "NO_ANSWER",
      "BUSY",
      "FAILED",
      "COMPLETED",
    ];

    const conditions = [];
    const params = [];

    // Filter by call status.
    const status =
      typeof req.query.status === "string"
        ? req.query.status.trim().toUpperCase()
        : "";

    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid call status.",
      });
    }

    if (status) {
      conditions.push("a.call_status = ?");
      params.push(status);
    }

    // Filter by business ID.
    if (req.query.businessId !== undefined) {
      const businessId = String(req.query.businessId);

      if (!/^[1-9]\d*$/.test(businessId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid business ID.",
        });
      }

      conditions.push("a.business_id = ?");
      params.push(Number(businessId));
    }

    // Search business, customer, phone, invoice, or provider attempt ID.
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().slice(0, 100)
        : "";

    if (search) {
      const searchTerm = `%${search}%`;

      conditions.push(`(
        b.name LIKE ?
        OR c.name LIKE ?
        OR c.phone LIKE ?
        OR i.invoice_number LIKE ?
        OR a.sarvam_attempt_id LIKE ?
        OR CAST(a.id AS CHAR) = ?
      )`);

      params.push(
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm,
        searchTerm,
        search,
      );
    }

    // Validate optional date filters (YYYY-MM-DD).
    const dateFrom =
      typeof req.query.dateFrom === "string" ? req.query.dateFrom : "";

    const dateTo = typeof req.query.dateTo === "string" ? req.query.dateTo : "";

    const validDate = (value) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
      }

      const parsed = new Date(`${value}T00:00:00.000Z`);

      return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === value
      );
    };

    if (dateFrom && !validDate(dateFrom)) {
      return res.status(400).json({
        success: false,
        message: "Invalid dateFrom. Use YYYY-MM-DD.",
      });
    }

    if (dateTo && !validDate(dateTo)) {
      return res.status(400).json({
        success: false,
        message: "Invalid dateTo. Use YYYY-MM-DD.",
      });
    }

    if (dateFrom && dateTo && dateFrom > dateTo) {
      return res.status(400).json({
        success: false,
        message: "dateFrom cannot be after dateTo.",
      });
    }

    if (dateFrom) {
      conditions.push("a.created_at >= ?");
      params.push(`${dateFrom} 00:00:00`);
    }

    if (dateTo) {
      conditions.push("a.created_at < DATE_ADD(?, INTERVAL 1 DAY)");
      params.push(dateTo);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const joins = `
      FROM ai_call_logs a
      LEFT JOIN businesses b ON b.id = a.business_id
      LEFT JOIN customers c ON c.id = a.customer_id
      LEFT JOIN invoices i ON i.id = a.invoice_id
    `;

    const [[countRows], [callRows]] = await Promise.all([
      pool.execute(
        `SELECT COUNT(*) AS total
         ${joins}
         ${whereClause}`,
        params,
      ),

      pool.execute(
        `SELECT
          a.id,
          a.business_id AS businessId,
          b.name AS businessName,
          a.invoice_id AS invoiceId,
          i.invoice_number AS invoiceNumber,
          a.customer_id AS customerId,
          c.name AS customerName,
          c.phone AS customerPhone,
          a.sarvam_attempt_id AS sarvamAttemptId,
          a.call_status AS callStatus,
          a.call_duration_seconds AS callDurationSeconds,
          a.error_message AS errorMessage,
          a.is_billable AS isBillable,
          a.usage_price AS usagePrice,
          a.usage_type AS usageType,
          a.usage_recorded_at AS usageRecordedAt,
          a.started_at AS startedAt,
          a.completed_at AS completedAt,
          a.created_at AS createdAt
         ${joins}
         ${whereClause}
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
    ]);

    const total = Number(countRows[0].total || 0);

    return res.json({
      success: true,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      calls: callRows,
    });
  } catch (error) {
    console.error("Platform admin AI & Voice calls error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load AI call history.",
    });
  }
});

module.exports = router;
