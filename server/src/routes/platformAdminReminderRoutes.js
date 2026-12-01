
const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
} = require("../middleware/platformAdminAuthMiddleware");
const {
  sendSubscriptionReminderEmail,
} = require("../services/emailService");

const router = express.Router();

router.use(requirePlatformAdmin);

function hasPermission(req, permission) {
  return (req.platformAdmin?.permissions || []).includes(permission);
}

function requireReminderRead(req, res, next) {
  if (
    !hasPermission(req, "subscriptions.read") &&
    !hasPermission(req, "subscriptions.manage")
  ) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to view reminders.",
    });
  }

  next();
}

function requireReminderManage(req, res, next) {
  if (!hasPermission(req, "subscriptions.manage")) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to manage reminders.",
    });
  }

  next();
}

router.use(requireReminderRead);

// GET /api/platform-admin/reminders/summary
router.get("/summary", async (req, res) => {
  try {
    const [[logRows], [upcomingRows]] = await Promise.all([
      pool.execute(`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(status = 'SENT'), 0) AS sent,
          COALESCE(SUM(status = 'FAILED'), 0) AS failed,
          COALESCE(SUM(status = 'PROCESSING'), 0) AS processing
        FROM subscription_reminder_logs
      `),

      pool.execute(`
        SELECT COUNT(*) AS total
        FROM business_subscriptions bs
        WHERE (
          bs.status = 'TRIALING'
          AND bs.trial_ends_at >= CURRENT_TIMESTAMP
          AND bs.trial_ends_at < DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 7 DAY)
        ) OR (
          bs.status = 'ACTIVE'
          AND bs.current_period_ends_at >= CURRENT_TIMESTAMP
          AND bs.current_period_ends_at < DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 7 DAY)
        )
      `),
    ]);

    const row = logRows[0];

    return res.json({
      success: true,
      summary: {
        total: Number(row.total || 0),
        sent: Number(row.sent || 0),
        failed: Number(row.failed || 0),
        processing: Number(row.processing || 0),
        upcomingSubscriptions: Number(upcomingRows[0].total || 0),
      },
    });
  } catch (error) {
    console.error("Platform admin reminder summary error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load reminder summary.",
    });
  }
});

// GET /api/platform-admin/reminders?page=1&limit=20&status=FAILED&search=
router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const requestedLimit = Number.parseInt(req.query.limit, 10) || 20;
    const limit = Math.min(100, Math.max(1, requestedLimit));
    const offset = (page - 1) * limit;

    const allowedStatuses = ["PROCESSING", "SENT", "FAILED"];
    const allowedTypes = ["TRIAL_EXPIRY", "RENEWAL"];

    const status =
      typeof req.query.status === "string"
        ? req.query.status.trim().toUpperCase()
        : "";

    const type =
      typeof req.query.type === "string"
        ? req.query.type.trim().toUpperCase()
        : "";

    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid reminder status.",
      });
    }

    if (type && !allowedTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Invalid reminder type.",
      });
    }

    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().slice(0, 100)
        : "";

    const conditions = [];
    const params = [];

    if (status) {
      conditions.push("r.status = ?");
      params.push(status);
    }

    if (type) {
      conditions.push("r.reminder_type = ?");
      params.push(type);
    }

    if (search) {
      const term = `%${search}%`;

      conditions.push(`(
        b.name LIKE ?
        OR r.email_to LIKE ?
        OR CAST(r.id AS CHAR) = ?
        OR CAST(r.subscription_id AS CHAR) = ?
      )`);

      params.push(term, term, search, search);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const joins = `
      FROM subscription_reminder_logs r
      LEFT JOIN business_subscriptions bs
        ON bs.id = r.subscription_id
      LEFT JOIN businesses b
        ON b.id = bs.business_id
      LEFT JOIN subscription_plans sp
        ON sp.id = bs.plan_id
    `;

    const [[countRows], [reminderRows]] = await Promise.all([
      pool.execute(
        `SELECT COUNT(*) AS total ${joins} ${whereClause}`,
        params
      ),

      pool.execute(
        `SELECT
          r.id,
          r.subscription_id AS subscriptionId,
          r.reminder_type AS reminderType,
          r.period_end_at AS periodEndAt,
          r.email_to AS emailTo,
          r.status,
          r.sent_at AS sentAt,
          r.error_message AS errorMessage,
          r.created_at AS createdAt,
          r.updated_at AS updatedAt,
          b.name AS businessName,
          sp.name AS planName
        ${joins}
        ${whereClause}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ${limit} OFFSET ${offset}`,
        params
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
      reminders: reminderRows,
    });
  } catch (error) {
    console.error("Platform admin reminder history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load reminder history.",
    });
  }
});

// POST /api/platform-admin/reminders/:id/retry
router.post("/:id/retry", requireReminderManage, async (req, res) => {
  const rawId = String(req.params.id || "");

  if (!/^[1-9]\d*$/.test(rawId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid reminder ID.",
    });
  }

  const reminderId = Number(rawId);

  try {
    // Claim the failed reminder atomically. Concurrent retries cannot
    // both claim the same FAILED record.
    const [claim] = await pool.execute(
      `UPDATE subscription_reminder_logs
       SET status = 'PROCESSING',
           error_message = NULL
       WHERE id = ?
         AND status = 'FAILED'`,
      [reminderId]
    );

    if (claim.affectedRows !== 1) {
      const [existing] = await pool.execute(
        `SELECT status
         FROM subscription_reminder_logs
         WHERE id = ?
         LIMIT 1`,
        [reminderId]
      );

      if (!existing.length) {
        return res.status(404).json({
          success: false,
          message: "Reminder not found.",
        });
      }

      return res.status(409).json({
        success: false,
        message:
          `This reminder cannot be retried. Current status: ${existing[0].status}.`,
      });
    }

    const [rows] = await pool.execute(
      `SELECT
        r.id,
        r.subscription_id,
        r.reminder_type,
        r.period_end_at,
        r.email_to,
        bs.status AS subscription_status,
        bs.trial_ends_at,
        bs.current_period_ends_at,
        b.name AS business_name,
        sp.name AS plan_name
      FROM subscription_reminder_logs r
      JOIN business_subscriptions bs
        ON bs.id = r.subscription_id
      JOIN businesses b
        ON b.id = bs.business_id
      JOIN subscription_plans sp
        ON sp.id = bs.plan_id
      WHERE r.id = ?
      LIMIT 1`,
      [reminderId]
    );

    if (!rows.length) {
      await pool.execute(
        `UPDATE subscription_reminder_logs
         SET status = 'FAILED',
             error_message = ?
         WHERE id = ? AND status = 'PROCESSING'`,
        ["Related subscription or business record not found.", reminderId]
      );

      return res.status(409).json({
        success: false,
        message: "Related subscription or business record not found.",
      });
    }

    const reminder = rows[0];
    const isTrial = reminder.reminder_type === "TRIAL_EXPIRY";

    // Ensure the original reminder still refers to the current
    // subscription period. Do not send an outdated reminder.
    const currentPeriodEnd = isTrial
      ? reminder.trial_ends_at
      : reminder.current_period_ends_at;

    const currentPeriodEndMs = currentPeriodEnd
      ? new Date(currentPeriodEnd).getTime()
      : NaN;

    const originalPeriodEndMs = new Date(
      reminder.period_end_at
    ).getTime();

    if (
      !reminder.email_to ||
      !Number.isFinite(currentPeriodEndMs) ||
      !Number.isFinite(originalPeriodEndMs) ||
      currentPeriodEndMs !== originalPeriodEndMs ||
      !["TRIALING", "ACTIVE"].includes(reminder.subscription_status) ||
      (isTrial && reminder.subscription_status !== "TRIALING") ||
      (!isTrial && reminder.subscription_status !== "ACTIVE")
    ) {
      await pool.execute(
        `UPDATE subscription_reminder_logs
         SET status = 'FAILED',
             error_message = ?
         WHERE id = ? AND status = 'PROCESSING'`,
        [
          "Reminder is no longer valid for the current subscription period.",
          reminderId,
        ]
      );

      return res.status(409).json({
        success: false,
        message:
          "The subscription period has changed or is no longer active. This reminder was not sent.",
      });
    }

    const formattedDate = new Date(
      reminder.period_end_at
    ).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    try {
      await sendSubscriptionReminderEmail({
        to: reminder.email_to,
        subject: isTrial
          ? "Your Balnex free trial ends soon"
          : "Your Balnex subscription period ends soon",
        text: [
          `Hello ${reminder.business_name},`,
          "",
          isTrial
            ? "Your Balnex free trial is approaching its expiry date."
            : "Your current Balnex subscription period is approaching its end date.",
          "",
          `Business: ${reminder.business_name}`,
          `Plan: ${reminder.plan_name}`,
          `End date: ${formattedDate}`,
          "",
          "Please sign in to Balnex to review your subscription and renewal options.",
          "",
          "Regards,",
          "Balnex",
        ].join("\n"),
      });

      await pool.execute(
        `UPDATE subscription_reminder_logs
         SET status = 'SENT',
             sent_at = CURRENT_TIMESTAMP,
             error_message = NULL
         WHERE id = ? AND status = 'PROCESSING'`,
        [reminderId]
      );

      return res.json({
        success: true,
        message: "Reminder email sent successfully.",
      });
    } catch (emailError) {
      await pool.execute(
        `UPDATE subscription_reminder_logs
         SET status = 'FAILED',
             error_message = ?
         WHERE id = ? AND status = 'PROCESSING'`,
        [String(emailError.message).slice(0, 1000), reminderId]
      );

      console.error("Platform admin reminder retry failed:", emailError);

      return res.status(502).json({
        success: false,
        message: "Email delivery failed. The reminder remains marked as failed.",
      });
    }
  } catch (error) {
    console.error("Platform admin reminder retry error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retry the reminder.",
    });
  }
});

module.exports = router;
