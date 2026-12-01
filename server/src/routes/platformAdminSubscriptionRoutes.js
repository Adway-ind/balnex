const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");

const router = express.Router();

router.use(requirePlatformAdmin);

const VALID_STATUSES = [
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "CANCELLED",
  "EXPIRED",
];

function requireAnyPermission(...permissionKeys) {
  return (req, res, next) => {
    const permissions = req.platformAdmin?.permissions || [];

    if (!permissionKeys.some((key) => permissions.includes(key))) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
      });
    }

    next();
  };
}

async function audit(req, actionKey, subscriptionId, metadata) {
  await writeAdminAuditLog({
    adminId: req.platformAdmin.id,
    actionKey,
    targetType: "business_subscription",
    targetId: subscriptionId,
    req,
    metadata,
  });
}

function serializeSubscription(row) {
  return {
    ...row,
    id: Number(row.id),
    business_id: Number(row.business_id),
    plan_id: Number(row.plan_id),
    monthly_price: row.monthly_price == null ? null : Number(row.monthly_price),
    annual_price: row.annual_price == null ? null : Number(row.annual_price),
    cancel_at_period_end: Boolean(Number(row.cancel_at_period_end)),
  };
}

// GET /api/platform-admin/subscriptions

// GET /api/platform-admin/subscriptions
router.get(
  "/",
  requireAdminPermission("subscriptions.read"),
  async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20),
    );
    const offset = (page - 1) * limit;

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    const status =
      typeof req.query.status === "string" ? req.query.status.trim() : "";

    if (status && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription status.",
      });
    }

    try {
      const conditions = [];
      const params = [];

      if (search) {
        conditions.push(
          "(b.name LIKE ? OR CAST(b.id AS CHAR) LIKE ? OR sp.name LIKE ?)",
        );

        const term = `%${search}%`;
        params.push(term, term, term);
      }

      if (status) {
        conditions.push("bs.status = ?");
        params.push(status);
      }

      const where = conditions.length
        ? `WHERE ${conditions.join(" AND ")}`
        : "";

      // 1. Count filtered subscriptions for pagination.
      const [countRows] = await pool.execute(
        `SELECT COUNT(*) AS total
         FROM business_subscriptions bs
         JOIN businesses b ON b.id = bs.business_id
         JOIN subscription_plans sp ON sp.id = bs.plan_id
         ${where}`,
        params,
      );

      // 2. Fetch the current page.
      const [rows] = await pool.execute(
        `SELECT bs.id, bs.business_id, b.name AS business_name,
                bs.plan_id, sp.plan_key, sp.name AS plan_name,
                sp.monthly_price, sp.annual_price, sp.currency,
                bs.status, bs.billing_cycle,
                bs.trial_starts_at, bs.trial_ends_at,
                bs.current_period_starts_at, bs.current_period_ends_at,
                bs.cancel_at_period_end, bs.cancelled_at,
                bs.created_at, bs.updated_at
         FROM business_subscriptions bs
         JOIN businesses b ON b.id = bs.business_id
         JOIN subscription_plans sp ON sp.id = bs.plan_id
         ${where}
         ORDER BY bs.created_at DESC, bs.id DESC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      );

      // 3. Global subscription statistics.
      // Independent of search, status filter and pagination.
      const [statsRows] = await pool.execute(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN status = 'TRIALING' THEN 1 ELSE 0 END), 0) AS trialing,
           COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS active,
           COALESCE(SUM(CASE WHEN status = 'PAST_DUE' THEN 1 ELSE 0 END), 0) AS past_due,
           COALESCE(SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END), 0) AS cancelled,
           COALESCE(SUM(CASE WHEN status = 'EXPIRED' THEN 1 ELSE 0 END), 0) AS expired
         FROM business_subscriptions`,
      );

      const stats = Object.fromEntries(
        Object.entries(statsRows[0]).map(([key, value]) => [
          key,
          Number(value),
        ]),
      );

      return res.json({
        success: true,
        subscriptions: rows.map(serializeSubscription),
        stats,
        pagination: {
          page,
          limit,
          total: Number(countRows[0].total),
          totalPages: Math.ceil(Number(countRows[0].total) / limit),
        },
      });
    } catch (error) {
      console.error("List subscriptions error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to load subscriptions.",
      });
    }
  },
);

// GET /api/platform-admin/subscriptions/:id
router.get(
  "/:id",
  requireAdminPermission("subscriptions.read"),
  async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription ID.",
      });
    }

    try {
      const [rows] = await pool.execute(
        `SELECT bs.*, b.name AS business_name,
                sp.plan_key, sp.name AS plan_name,
                sp.monthly_price, sp.annual_price, sp.currency,
                sp.monthly_invoice_limit, sp.features_json
         FROM business_subscriptions bs
         JOIN businesses b ON b.id = bs.business_id
         JOIN subscription_plans sp ON sp.id = bs.plan_id
         WHERE bs.id = ?
         LIMIT 1`,
        [id],
      );

      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message: "Subscription not found.",
        });
      }

      const subscription = serializeSubscription(rows[0]);

      try {
        subscription.features = subscription.features_json
          ? JSON.parse(subscription.features_json)
          : [];
      } catch {
        subscription.features = [];
      }

      delete subscription.features_json;

      return res.json({ success: true, subscription });
    } catch (error) {
      console.error("Get subscription error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Unable to load subscription details.",
      });
    }
  },
);

// PATCH /api/platform-admin/subscriptions/:id/plan
router.patch(
  "/:id/plan",
  requireAnyPermission("subscriptions.manage"),
  async (req, res) => {
    const id = Number(req.params.id);
    const planId = Number(req.body?.plan_id);
    const billingCycle = req.body?.billing_cycle;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !Number.isSafeInteger(planId) ||
      planId <= 0 ||
      !["MONTHLY", "ANNUAL"].includes(billingCycle)
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid subscription ID, plan_id, and billing_cycle.",
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [subscriptions] = await connection.execute(
        "SELECT id, plan_id, status FROM business_subscriptions WHERE id = ? FOR UPDATE",
        [id],
      );

      if (!subscriptions.length) {
        await connection.rollback();
        return res.status(404).json({
          success: false,
          message: "Subscription not found.",
        });
      }

      const [plans] = await connection.execute(
        "SELECT id, name FROM subscription_plans WHERE id = ? AND is_active = 1 LIMIT 1",
        [planId],
      );

      if (!plans.length) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: "The selected plan does not exist or is inactive.",
        });
      }

      const previousPlanId = Number(subscriptions[0].plan_id);

      await connection.execute(
        `UPDATE business_subscriptions
         SET plan_id = ?, billing_cycle = ?,
             -- A different plan uses its own limits.
             kept_limits_json = IF(?, kept_limits_json, NULL),
             updated_at = NOW()
         WHERE id = ?`,
        [
          planId,
          billingCycle,
          previousPlanId === planId ? 1 : 0,
          id,
        ],
      );

      await connection.commit();

      await audit(req, "subscriptions.plan_change", id, {
        previous_plan_id: previousPlanId,
        new_plan_id: planId,
        billing_cycle: billingCycle,
      });

      return res.json({
        success: true,
        message: "Subscription plan updated.",
      });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      console.error("Change subscription plan error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Unable to change the subscription plan.",
      });
    } finally {
      if (connection) connection.release();
    }
  },
);

// PATCH /api/platform-admin/subscriptions/:id/trial
router.patch(
  "/:id/trial",
  requireAnyPermission("subscriptions.manage"),
  async (req, res) => {
    const id = Number(req.params.id);
    const additionalDays = req.body?.additional_days;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !Number.isSafeInteger(additionalDays) ||
      additionalDays < 1 ||
      additionalDays > 365
    ) {
      return res.status(400).json({
        success: false,
        message: "additional_days must be an integer between 1 and 365.",
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      // 1. Lock and validate the subscription.
      const [rows] = await connection.execute(
        `SELECT id, business_id, status, trial_ends_at
         FROM business_subscriptions
         WHERE id = ?
         FOR UPDATE`,
        [id],
      );

      if (!rows.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,
          message: "Subscription not found.",
        });
      }

      const subscription = rows[0];

      if (subscription.status !== "TRIALING") {
        await connection.rollback();

        return res.status(409).json({
          success: false,
          message: "Only trialing subscriptions can have their trial extended.",
        });
      }

      // 2. Lock the business's single trial-usage record.
      const [usageRows] = await connection.execute(
        `SELECT id, trial_ends_at
         FROM business_trial_usage
         WHERE business_id = ?
         FOR UPDATE`,
        [subscription.business_id],
      );

      if (!usageRows.length) {
        await connection.rollback();

        return res.status(409).json({
          success: false,
          message:
            "Trial usage record not found. No subscription changes were made.",
        });
      }

      const previousEnd = subscription.trial_ends_at;

      // 3. Calculate the new end date exactly once.
      // If the current trial has already ended, extend from NOW().
      const [dateRows] = await connection.execute(
        `SELECT DATE_ADD(
           GREATEST(COALESCE(trial_ends_at, NOW()), NOW()),
           INTERVAL ? DAY
         ) AS new_trial_ends_at
         FROM business_subscriptions
         WHERE id = ?`,
        [additionalDays, id],
      );

      const newEnd = dateRows[0]?.new_trial_ends_at;

      if (!newEnd) {
        throw new Error("Unable to calculate the new trial end date.");
      }

      // 4. Update the subscription dates.
      await connection.execute(
        `UPDATE business_subscriptions
         SET trial_ends_at = ?,
             current_period_ends_at = ?,
             updated_at = NOW()
         WHERE id = ?`,
        [newEnd, newEnd, id],
      );

      // 5. Synchronize the trial-usage date.
      // Existing usage counters are intentionally preserved.
      const [usageUpdate] = await connection.execute(
        `UPDATE business_trial_usage
         SET trial_ends_at = ?,
             updated_at = NOW()
         WHERE business_id = ?`,
        [newEnd, subscription.business_id],
      );

      if (usageUpdate.affectedRows !== 1) {
        throw new Error("Unable to synchronize the trial-usage record.");
      }

      // 6. Commit both updates atomically.
      await connection.commit();

      // 7. Record the administrative action.
      await audit(req, "subscriptions.trial_extend", id, {
        business_id: subscription.business_id,
        additional_days: additionalDays,
        previous_trial_ends_at: previousEnd,
        new_trial_ends_at: newEnd,
      });

      return res.json({
        success: true,
        message: "Trial extended successfully.",
        additional_days: additionalDays,
        trial_ends_at: newEnd,
      });
    } catch (error) {
      if (connection) {
        await connection.rollback().catch(() => {});
      }

      console.error("Extend subscription trial error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to extend the trial.",
      });
    } finally {
      if (connection) connection.release();
    }
  },
);

// PATCH /api/platform-admin/subscriptions/:id/status
router.patch(
  "/:id/status",
  requireAnyPermission("subscriptions.manage"),
  async (req, res) => {
    const id = Number(req.params.id);
    const action = req.body?.action;

    const validActions = [
      "CANCEL_NOW",
      "SCHEDULE_CANCELLATION",
      "REACTIVATE",
      "MARK_PAST_DUE",
      "MARK_EXPIRED",
      "UNDO_SCHEDULED_CANCELLATION",
    ];

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !validActions.includes(action)
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid subscription ID and action.",
        allowed_actions: validActions,
      });
    }

    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [rows] = await connection.execute(
        `SELECT
           id,
           business_id,
           status,
           trial_ends_at,
           current_period_ends_at,
           cancel_at_period_end
         FROM business_subscriptions
         WHERE id = ?
         FOR UPDATE`,
        [id],
      );

      if (!rows.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,
          message: "Subscription not found.",
        });
      }

      const subscription = rows[0];
      const previousStatus = subscription.status;
      const previousScheduledCancellation = Boolean(
        Number(subscription.cancel_at_period_end),
      );

      let newStatus = previousStatus;
      let cancelAtPeriodEnd = previousScheduledCancellation;
      let cancelledAtSql = "cancelled_at";

      switch (action) {
        case "CANCEL_NOW": {
          if (["CANCELLED", "EXPIRED"].includes(previousStatus)) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message: "This subscription is already cancelled or expired.",
            });
          }

          newStatus = "CANCELLED";
          cancelAtPeriodEnd = false;
          cancelledAtSql = "NOW()";
          break;
        }

        case "SCHEDULE_CANCELLATION": {
          if (!["ACTIVE", "TRIALING"].includes(previousStatus)) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message:
                "Only active or trialing subscriptions can be scheduled for cancellation.",
            });
          }

          const endDate =
            previousStatus === "TRIALING"
              ? subscription.trial_ends_at
              : subscription.current_period_ends_at;

          if (!endDate || new Date(endDate).getTime() <= Date.now()) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message:
                "The subscription period has ended. It cannot be scheduled for future cancellation.",
            });
          }

          // Preserve status and access until the period ends.
          cancelAtPeriodEnd = true;
          cancelledAtSql = "NULL";
          break;
        }

        case "UNDO_SCHEDULED_CANCELLATION": {
          if (
            !["ACTIVE", "TRIALING"].includes(previousStatus) ||
            !previousScheduledCancellation
          ) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message:
                "No scheduled cancellation can be undone for this subscription.",
            });
          }

          cancelAtPeriodEnd = false;
          cancelledAtSql = "NULL";
          break;
        }

        case "REACTIVATE": {
          // Do not reactivate EXPIRED or PAST_DUE subscriptions
          // through this administrative action.
          if (previousStatus === "EXPIRED" || previousStatus === "PAST_DUE") {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message:
                "Expired or past-due subscriptions require a separate renewal or recovery workflow.",
            });
          }

          if (previousStatus === "CANCELLED") {
            const periodEnd = subscription.current_period_ends_at;
            const trialEnd = subscription.trial_ends_at;

            if (periodEnd && new Date(periodEnd).getTime() > Date.now()) {
              newStatus = "ACTIVE";
            } else if (trialEnd && new Date(trialEnd).getTime() > Date.now()) {
              newStatus = "TRIALING";
            } else {
              await connection.rollback();

              return res.status(409).json({
                success: false,
                message:
                  "The subscription has no valid remaining trial or billing period. Renewal is required.",
              });
            }
          } else if (!["ACTIVE", "TRIALING"].includes(previousStatus)) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message: "This subscription cannot be reactivated.",
            });
          }

          const eligibleEnd =
            newStatus === "TRIALING"
              ? subscription.trial_ends_at
              : subscription.current_period_ends_at;

          if (!eligibleEnd || new Date(eligibleEnd).getTime() <= Date.now()) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message: "The applicable trial or billing period has ended.",
            });
          }

          cancelAtPeriodEnd = false;
          cancelledAtSql = "NULL";
          break;
        }

        case "MARK_PAST_DUE": {
          if (!["ACTIVE", "TRIALING"].includes(previousStatus)) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message:
                "Only active or trialing subscriptions can be marked past due.",
            });
          }

          newStatus = "PAST_DUE";
          cancelAtPeriodEnd = false;
          break;
        }

        case "MARK_EXPIRED": {
          if (["CANCELLED", "EXPIRED"].includes(previousStatus)) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message: "This subscription is already cancelled or expired.",
            });
          }

          const endDate =
            previousStatus === "TRIALING"
              ? subscription.trial_ends_at
              : subscription.current_period_ends_at;

          if (!endDate || new Date(endDate).getTime() > Date.now()) {
            await connection.rollback();

            return res.status(409).json({
              success: false,
              message: "The applicable subscription period has not ended.",
            });
          }

          newStatus = "EXPIRED";
          cancelAtPeriodEnd = false;
          break;
        }
      }

      await connection.execute(
        `UPDATE business_subscriptions
         SET status = ?,
             cancel_at_period_end = ?,
             cancelled_at = ${cancelledAtSql},
             updated_at = NOW()
         WHERE id = ?`,
        [newStatus, cancelAtPeriodEnd ? 1 : 0, id],
      );

      await connection.commit();

      await audit(req, "subscriptions.status_change", id, {
        action,
        business_id: subscription.business_id,
        previous_status: previousStatus,
        new_status: newStatus,
        previous_cancel_at_period_end: previousScheduledCancellation,
        cancel_at_period_end: cancelAtPeriodEnd,
      });

      return res.json({
        success: true,
        message: "Subscription action completed successfully.",
        subscription: {
          id,
          status: newStatus,
          cancel_at_period_end: cancelAtPeriodEnd,
        },
      });
    } catch (error) {
      if (connection) {
        await connection.rollback().catch(() => {});
      }

      console.error("Change subscription status error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to update the subscription.",
      });
    } finally {
      if (connection) connection.release();
    }
  },
);

module.exports = router;
