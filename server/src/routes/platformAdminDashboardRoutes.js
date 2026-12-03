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

// GET /api/platform-admin/dashboard/live?range=today|30d|12m
// Numbers, charts and recent activity for the live overview. The admin panel
// asks again every 15 seconds. Money is only included with billing.read.
const LIVE_RANGES = {
  today: { unit: "hour", count: 24 },
  "30d": { unit: "day", count: 30 },
  "12m": { unit: "month", count: 12 },
};

function pad(n) {
  return String(n).padStart(2, "0");
}

// Bucket keys in the database's own clock, oldest first.
function liveBuckets(range, now) {
  const { unit, count } = LIVE_RANGES[range];
  const keys = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now);
    if (unit === "hour") {
      d.setHours(23 - i, 0, 0, 0);
      keys.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}`);
    } else if (unit === "day") {
      d.setDate(d.getDate() - i);
      keys.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    } else {
      d.setDate(1);
      d.setMonth(d.getMonth() - i);
      keys.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
    }
  }
  return keys;
}

const LIVE_FORMAT = { hour: "%Y-%m-%d %H", day: "%Y-%m-%d", month: "%Y-%m" };
const LIVE_START = {
  hour: "CURDATE()",
  day: "DATE_SUB(CURDATE(), INTERVAL 29 DAY)",
  month: "DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 11 MONTH)",
};

router.get("/live", async (req, res) => {
  const permissions = req.platformAdmin?.permissions || [];
  const can = (key) => permissions.includes(key);

  if (!can("dashboard.read")) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to view dashboard analytics.",
    });
  }

  const range = LIVE_RANGES[req.query.range] ? req.query.range : "30d";
  const { unit } = LIVE_RANGES[range];
  const format = LIVE_FORMAT[unit];
  const start = LIVE_START[unit];
  const money = can("billing.read");

  try {
    const [[clock]] = await pool.query(
      "SELECT DATE_FORMAT(NOW(), '%Y-%m-%dT%H:%i:%s') AS now",
    );
    const now = new Date(clock.now);

    const [
      [[shops]],
      [[invoices]],
      [[trials]],
      [revenueRows],
      [shopRows],
      [planRows],
      [hourRows],
      activity,
      [[monthRevenue]],
    ] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total,
                SUM(created_at >= CURDATE()) AS today,
                (SELECT COUNT(DISTINCT business_id) FROM invoices
                  WHERE created_at >= CURDATE()) AS active_today
           FROM businesses`,
      ),
      pool.query(
        `SELECT COUNT(*) AS today,
                SUM(created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)) AS last_hour,
                (SELECT COUNT(*) FROM invoices
                  WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 1 DAY)
                    AND created_at < DATE_SUB(NOW(), INTERVAL 1 DAY)) AS yesterday_so_far
           FROM invoices
          WHERE created_at >= CURDATE()`,
      ),
      pool.query(
        `SELECT SUM(trial_ends_at >= NOW() AND trial_ends_at < DATE_ADD(NOW(), INTERVAL 7 DAY)) AS week,
                SUM(trial_ends_at >= NOW() AND trial_ends_at < DATE_ADD(CURDATE(), INTERVAL 2 DAY)) AS tomorrow
           FROM business_subscriptions
          WHERE status = 'TRIALING'`,
      ),
      money
        ? pool.query(
            `SELECT DATE_FORMAT(paid_at, ?) AS bucket, SUM(amount) AS total
               FROM subscription_payments
              WHERE payment_status = 'PAID' AND currency = 'INR'
                AND paid_at >= ${start}
              GROUP BY bucket`,
            [format],
          )
        : [[]],
      pool.query(
        `SELECT DATE_FORMAT(created_at, ?) AS bucket, COUNT(*) AS total
           FROM businesses
          WHERE created_at >= ${start}
          GROUP BY bucket`,
        [format],
      ),
      pool.query(
        `SELECT p.name, p.display_order,
                SUM(s.status = 'TRIALING') AS trialing,
                SUM(s.status = 'ACTIVE') AS active
           FROM subscription_plans p
           LEFT JOIN business_subscriptions s
             ON s.plan_id = p.id AND s.status IN ('TRIALING', 'ACTIVE')
          GROUP BY p.id, p.name, p.display_order
          ORDER BY p.display_order, p.id`,
      ),
      pool.query(
        `SELECT HOUR(created_at) AS hour, COUNT(*) AS total
           FROM invoices
          WHERE created_at >= CURDATE()
          GROUP BY hour`,
      ),
      liveActivity(money),
      money
        ? pool.query(
            `SELECT
               SUM(CASE WHEN paid_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN amount ELSE 0 END) AS this_month,
               SUM(CASE WHEN paid_at >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 1 MONTH)
                         AND paid_at < DATE_SUB(NOW(), INTERVAL 1 MONTH) THEN amount ELSE 0 END) AS last_month_so_far
               FROM subscription_payments
              WHERE payment_status = 'PAID' AND currency = 'INR'
                AND paid_at >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 1 MONTH)`,
          )
        : [[{}]],
    ]);

    const revenueBy = new Map(revenueRows.map((r) => [r.bucket, Number(r.total || 0)]));
    const shopsBy = new Map(shopRows.map((r) => [r.bucket, Number(r.total || 0)]));
    const series = liveBuckets(range, now).map((key) => ({
      key,
      revenue: money ? revenueBy.get(key) || 0 : null,
      newShops: shopsBy.get(key) || 0,
    }));

    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, invoices: 0 }));
    for (const row of hourRows) hours[Number(row.hour)].invoices = Number(row.total || 0);

    return res.json({
      success: true,
      live: {
        generatedAt: clock.now,
        range,
        unit,
        kpis: {
          revenueThisMonth: money ? Number(monthRevenue.this_month || 0) : null,
          revenueLastMonthSoFar: money ? Number(monthRevenue.last_month_so_far || 0) : null,
          shopsTotal: Number(shops.total || 0),
          shopsToday: Number(shops.today || 0),
          activeShopsToday: Number(shops.active_today || 0),
          invoicesToday: Number(invoices.today || 0),
          invoicesLastHour: Number(invoices.last_hour || 0),
          invoicesYesterdaySoFar: Number(invoices.yesterday_so_far || 0),
          trialsEndingWeek: can("subscriptions.read") ? Number(trials.week || 0) : null,
          trialsEndingTomorrow: can("subscriptions.read") ? Number(trials.tomorrow || 0) : null,
        },
        series,
        planMix: planRows.map((r) => ({
          name: r.name,
          trialing: Number(r.trialing || 0),
          active: Number(r.active || 0),
        })),
        invoicesByHour: hours,
        activity,
      },
    });
  } catch (error) {
    console.error("Dashboard live error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to load live dashboard data.",
    });
  }
});

// The newest events across the platform, newest first.
async function liveActivity(money) {
  const [rows] = await pool.query(
    `SELECT x.*, TIMESTAMPDIFF(SECOND, x.at, NOW()) AS seconds_ago FROM (
     (SELECT 'shop' AS kind, b.id AS business_id, CAST(b.name AS CHAR) AS business_name,
             CAST(NULL AS CHAR) AS detail, NULL AS amount, b.created_at AS at
        FROM businesses b
       ORDER BY b.created_at DESC LIMIT 8)
     UNION ALL
     (SELECT 'payment', sp.business_id, CAST(b.name AS CHAR), CAST(p.name AS CHAR), sp.amount, sp.paid_at
        FROM subscription_payments sp
        JOIN businesses b ON b.id = sp.business_id
        LEFT JOIN subscription_plans p ON p.id = sp.plan_id
       WHERE sp.payment_status IN ('PAID', 'REVIEW') AND sp.paid_at IS NOT NULL
       ORDER BY sp.paid_at DESC LIMIT 8)
     UNION ALL
     (SELECT 'reminder_failed', pr.business_id, CAST(b.name AS CHAR), CAST(pr.channel AS CHAR), NULL,
             COALESCE(pr.failed_at, pr.created_at)
        FROM payment_reminders pr
        JOIN businesses b ON b.id = pr.business_id
       WHERE pr.status = 'FAILED'
       ORDER BY COALESCE(pr.failed_at, pr.created_at) DESC LIMIT 8)
     UNION ALL
     (SELECT 'ai_call', a.business_id, CAST(b.name AS CHAR), CAST(a.call_status AS CHAR), NULL, a.created_at
        FROM ai_call_logs a
        JOIN businesses b ON b.id = a.business_id
       ORDER BY a.created_at DESC LIMIT 8)
     ) x
     ORDER BY x.at DESC
     LIMIT 12`,
  );

  return rows.map((row) => ({
    kind: row.kind,
    businessId: Number(row.business_id),
    businessName: row.business_name,
    detail: row.detail,
    amount: money && row.amount !== null ? Number(row.amount) : null,
    secondsAgo: Math.max(0, Number(row.seconds_ago || 0)),
  }));
}

// GET /api/platform-admin/dashboard/trends?metric=...&range=today|30d|12m
// One small chart per admin page. Each metric needs the permission of the page
// it's shown on, and returns at most three series.
const TREND_METRICS = {
  payments: {
    permission: "billing.read",
    series: ["Paid", "Failed", "Refunded"],
    sql: (start) => `
      SELECT DATE_FORMAT(COALESCE(paid_at, created_at), ?) AS bucket,
             SUM(payment_status = 'PAID') AS s0,
             SUM(payment_status = 'FAILED') AS s1,
             SUM(payment_status = 'REFUNDED') AS s2
        FROM subscription_payments
       WHERE COALESCE(paid_at, created_at) >= ${start}
       GROUP BY bucket`,
  },
  subscriptions: {
    permission: "subscriptions.read",
    series: ["Trials started", "Paid plans bought"],
    sql: (start) => `
      SELECT bucket, SUM(s0) AS s0, SUM(s1) AS s1 FROM (
        SELECT DATE_FORMAT(trial_starts_at, ?) AS bucket, COUNT(*) AS s0, 0 AS s1
          FROM business_subscriptions
         WHERE trial_starts_at >= ${start}
         GROUP BY bucket
        UNION ALL
        SELECT DATE_FORMAT(paid_at, ?) AS bucket, 0, COUNT(*)
          FROM subscription_payments
         WHERE payment_status = 'PAID' AND paid_at >= ${start}
         GROUP BY bucket
      ) t GROUP BY bucket`,
    formats: 2,
  },
  reminders: {
    permission: ["subscriptions.read", "subscriptions.manage"],
    series: ["Sent", "Failed"],
    sql: (start) => `
      SELECT DATE_FORMAT(created_at, ?) AS bucket,
             SUM(status = 'SENT') AS s0,
             SUM(status = 'FAILED') AS s1
        FROM subscription_reminder_logs
       WHERE created_at >= ${start}
       GROUP BY bucket`,
  },
  ai_calls: {
    permission: "ai_calls.read",
    series: ["Completed", "Not answered", "Failed"],
    sql: (start) => `
      SELECT DATE_FORMAT(created_at, ?) AS bucket,
             SUM(call_status = 'COMPLETED') AS s0,
             SUM(call_status IN ('NO_ANSWER', 'BUSY')) AS s1,
             SUM(call_status = 'FAILED') AS s2
        FROM ai_call_logs
       WHERE created_at >= ${start}
       GROUP BY bucket`,
  },
};

router.get("/trends", async (req, res) => {
  const metric = TREND_METRICS[req.query.metric];
  if (!metric) {
    return res.status(400).json({ success: false, message: "Unknown chart." });
  }

  const permissions = req.platformAdmin?.permissions || [];
  const needed = [].concat(metric.permission);
  if (!needed.some((key) => permissions.includes(key))) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to view this chart.",
    });
  }

  const range = LIVE_RANGES[req.query.range] ? req.query.range : "30d";
  const { unit } = LIVE_RANGES[range];
  const format = LIVE_FORMAT[unit];

  try {
    const [[clock]] = await pool.query(
      "SELECT DATE_FORMAT(NOW(), '%Y-%m-%dT%H:%i:%s') AS now",
    );
    const [rows] = await pool.query(
      metric.sql(LIVE_START[unit]),
      Array(metric.formats || 1).fill(format),
    );
    const byBucket = new Map(rows.map((row) => [row.bucket, row]));
    const points = liveBuckets(range, new Date(clock.now)).map((key) => {
      const row = byBucket.get(key) || {};
      return {
        key,
        values: metric.series.map((_, i) => Number(row[`s${i}`] || 0)),
      };
    });

    return res.json({
      success: true,
      trend: { metric: req.query.metric, range, unit, series: metric.series, points },
    });
  } catch (error) {
    console.error("Dashboard trend error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to load this chart.",
    });
  }
});

module.exports = router;
