const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

router.use(requirePlatformAdmin);

router.get("/overview", async (req, res) => {
  try {
    const permissions = req.platformAdmin?.permissions || [];

    if (!permissions.includes("dashboard.read")) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to view dashboard analytics.",
      });
    }

    const [
      [businessRows],
      [subscriptionRows],
      [paymentRows],
      [monthlyBusinessRows],
      [monthlySubscriptionRows],
      [monthlyRevenueRows],
    ] = await Promise.all([
      pool.execute(`
        SELECT
          COUNT(*) AS total_businesses,
          SUM(
            CASE
              WHEN created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
              THEN 1 ELSE 0
            END
          ) AS businesses_this_month
        FROM businesses
      `),

      pool.execute(`
        SELECT
          COUNT(*) AS total_subscriptions,
          SUM(status = 'ACTIVE') AS active_subscriptions,
          SUM(status = 'TRIALING') AS trialing_subscriptions,
          SUM(status = 'PAST_DUE') AS past_due_subscriptions,
          SUM(status = 'CANCELLED') AS cancelled_subscriptions,
          SUM(status = 'EXPIRED') AS expired_subscriptions
        FROM business_subscriptions
      `),

      pool.execute(`
        SELECT
          currency,
          SUM(
            CASE WHEN payment_status = 'PAID'
              THEN amount ELSE 0 END
          ) AS paid_total,
          SUM(
            CASE WHEN payment_status = 'REFUNDED'
              THEN amount ELSE 0 END
          ) AS refunded_total,
          SUM(payment_status = 'PAID') AS paid_count,
          SUM(payment_status = 'PENDING') AS pending_count,
          SUM(payment_status = 'FAILED') AS failed_count,
          SUM(payment_status = 'REFUNDED') AS refunded_count
        FROM subscription_payments
        GROUP BY currency
      `),

      pool.execute(`
        SELECT
          DATE_FORMAT(created_at, '%Y-%m') AS month,
          COUNT(*) AS total
        FROM businesses
        WHERE created_at >= DATE_FORMAT(
          DATE_SUB(CURDATE(), INTERVAL 6 MONTH), '%Y-%m-01'
        )
        GROUP BY DATE_FORMAT(created_at, '%Y-%m')
        ORDER BY month
      `),

      pool.execute(`
        SELECT
          DATE_FORMAT(created_at, '%Y-%m') AS month,
          COUNT(*) AS total,
          SUM(status = 'ACTIVE') AS active,
          SUM(status = 'TRIALING') AS trialing
        FROM business_subscriptions
        WHERE created_at >= DATE_FORMAT(
          DATE_SUB(CURDATE(), INTERVAL 6 MONTH), '%Y-%m-01'
        )
        GROUP BY DATE_FORMAT(created_at, '%Y-%m')
        ORDER BY month
      `),

      pool.execute(`
        SELECT
          DATE_FORMAT(paid_at, '%Y-%m') AS month,
          currency,
          SUM(amount) AS total
        FROM subscription_payments
        WHERE payment_status = 'PAID'
          AND paid_at IS NOT NULL
          AND paid_at >= DATE_FORMAT(
            DATE_SUB(CURDATE(), INTERVAL 6 MONTH), '%Y-%m-01'
          )
        GROUP BY DATE_FORMAT(paid_at, '%Y-%m'), currency
        ORDER BY month
      `),
    ]);

    const monthKeys = [];
    const now = new Date();

    for (let offset = 6; offset >= 0; offset--) {
      const date = new Date(
        Date.UTC(now.getFullYear(), now.getMonth() - offset, 1),
      );

      monthKeys.push(
        `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(
          2,
          "0",
        )}`,
      );
    }

    const businessesByMonth = new Map(
      monthlyBusinessRows.map((row) => [row.month, Number(row.total)]),
    );

    const subscriptionsByMonth = new Map(
      monthlySubscriptionRows.map((row) => [
        row.month,
        {
          total: Number(row.total),
          active: Number(row.active),
          trialing: Number(row.trialing),
        },
      ]),
    );

    const revenueByMonth = new Map();

    for (const row of monthlyRevenueRows) {
      if (!revenueByMonth.has(row.month)) {
        revenueByMonth.set(row.month, []);
      }

      revenueByMonth.get(row.month).push({
        currency: row.currency,
        amount: Number(row.total),
      });
    }

    const monthlyTrends = monthKeys.map((month) => ({
      month,
      businesses: businessesByMonth.get(month) || 0,
      subscriptions: subscriptionsByMonth.get(month) || {
        total: 0,
        active: 0,
        trialing: 0,
      },
      revenue: revenueByMonth.get(month) || [],
    }));

    return res.json({
      success: true,
      overview: {
        businesses: {
          total: Number(businessRows[0].total_businesses || 0),
          thisMonth: Number(businessRows[0].businesses_this_month || 0),
        },
        subscriptions: {
          total: Number(subscriptionRows[0].total_subscriptions || 0),
          active: Number(subscriptionRows[0].active_subscriptions || 0),
          trialing: Number(subscriptionRows[0].trialing_subscriptions || 0),
          pastDue: Number(subscriptionRows[0].past_due_subscriptions || 0),
          cancelled: Number(subscriptionRows[0].cancelled_subscriptions || 0),
          expired: Number(subscriptionRows[0].expired_subscriptions || 0),
        },
        payments: paymentRows.map((row) => ({
          currency: row.currency,
          paidTotal: Number(row.paid_total || 0),
          refundedTotal: Number(row.refunded_total || 0),
          paidCount: Number(row.paid_count || 0),
          pendingCount: Number(row.pending_count || 0),
          failedCount: Number(row.failed_count || 0),
          refundedCount: Number(row.refunded_count || 0),
        })),
        monthlyTrends,
      },
    });
  } catch (error) {
    console.error("Platform dashboard analytics error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load dashboard analytics.",
    });
  }
});

// GET /api/platform-admin/dashboard/attention
// Counts of things an admin should look at. Each is only counted for admins
// who may open its page; the rest are null.
router.get("/attention", async (req, res) => {
  const permissions = req.platformAdmin?.permissions || [];
  const can = (key) => permissions.includes(key);
  const count = async (sql, params = []) => {
    const [rows] = await pool.execute(sql, params);
    return Number(rows[0]?.total || 0);
  };

  try {
    const [heldPayments, unreadAlerts, failedReminders, trialsEnding] =
      await Promise.all([
        can("billing.read")
          ? count(
              `SELECT COUNT(*) AS total FROM subscription_payments
               WHERE payment_status = 'REVIEW'`,
            )
          : null,
        // Only Super Admins can open the security center.
        req.platformAdmin.roles?.includes("SUPER_ADMIN")
          ? count(
              `SELECT COUNT(*) AS total FROM platform_admin_security_alerts
               WHERE platform_admin_id = ? AND is_read = 0`,
              [req.platformAdmin.id],
            )
          : null,
        can("reminders.read")
          ? count(
              `SELECT COUNT(*) AS total FROM subscription_reminder_logs
               WHERE status = 'FAILED'
                 AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)`,
            )
          : null,
        can("subscriptions.read")
          ? count(
              `SELECT COUNT(*) AS total FROM business_subscriptions
               WHERE status = 'TRIALING'
                 AND trial_ends_at >= NOW()
                 AND trial_ends_at < DATE_ADD(NOW(), INTERVAL 7 DAY)`,
            )
          : null,
      ]);

    return res.json({
      success: true,
      attention: { heldPayments, unreadAlerts, failedReminders, trialsEnding },
    });
  } catch (error) {
    console.error("Dashboard attention error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to load items that need attention.",
    });
  }
});

module.exports = router;
