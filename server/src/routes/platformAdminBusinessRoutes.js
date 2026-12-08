
const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

// GET /api/platform-admin/businesses?page=1&limit=10&search=
router.get(
  "/",
  requirePlatformAdmin,
  requireAdminPermission("businesses.read"),
  async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);

      const limit = Math.min(
        100,
        Math.max(1, parseInt(req.query.limit, 10) || 10)
      );

      const offset = (page - 1) * limit;

      const search =
        typeof req.query.search === "string"
          ? req.query.search.trim().slice(0, 100)
          : "";

      const searchTerm = `%${search}%`;

      // Search by business name, owner name or any user email.
      const whereSql = search
        ? `WHERE b.name LIKE ?
           OR EXISTS (
             SELECT 1
             FROM users su
             WHERE su.business_id = COALESCE(b.billing_business_id, b.id)
               AND (
                 su.name LIKE ?
                 OR su.email LIKE ?
               )
           )`
        : "";

      const searchParams = search
        ? [searchTerm, searchTerm, searchTerm]
        : [];

      // Total number of matching businesses.
      const [countRows] = await pool.execute(
        `SELECT COUNT(*) AS total
         FROM businesses b
         ${whereSql}`,
        searchParams
      );

      // Business list with primary owner, latest subscription and counts.
      const [businesses] = await pool.execute(
        `SELECT
           b.id,
           b.name,
           b.account_status,
           b.created_at,
           b.updated_at,
           -- Set for an extra business: the business on the same login that pays.
           b.billing_business_id,

           -- Primary owner
           owner.id AS owner_id,
           owner.name AS owner_name,
           owner.email AS owner_email,
           owner.created_at AS owner_registered_at,

           -- Latest subscription
           s.id AS subscription_id,
           s.status AS subscription_status,
           s.billing_cycle,
           s.trial_starts_at,
           s.trial_ends_at,
           s.current_period_starts_at,
           s.current_period_ends_at,
           s.cancel_at_period_end,
           s.cancelled_at,
           s.created_at AS subscription_created_at,

           -- Subscription plan
           p.id AS plan_id,
           p.plan_key,
           p.name AS plan_name,
           p.monthly_price,
           p.annual_price,
           p.currency,

           -- Business counts
           COALESCE(u.user_count, 0) AS user_count,
           COALESCE(u.owner_count, 0) AS owner_count,
           COALESCE(c.customer_count, 0) AS customer_count,
           COALESCE(i.invoice_count, 0) AS invoice_count

         FROM businesses b

         -- Get the first registered OWNER.
         LEFT JOIN users owner
           ON owner.id = (
             SELECT u2.id
             FROM users u2
             WHERE u2.business_id = COALESCE(b.billing_business_id, b.id)
               AND u2.role = 'OWNER'
             ORDER BY u2.id ASC
             LIMIT 1
           )

         -- Get the latest subscription.
         LEFT JOIN business_subscriptions s
           ON s.id = (
             SELECT bs.id
             FROM business_subscriptions bs
             WHERE bs.business_id = COALESCE(b.billing_business_id, b.id)
             ORDER BY bs.created_at DESC, bs.id DESC
             LIMIT 1
           )

         -- Get subscription plan.
         LEFT JOIN subscription_plans p
           ON p.id = s.plan_id

         -- Count business users.
         LEFT JOIN (
           SELECT
             business_id,
             COUNT(*) AS user_count,
             SUM(
               CASE WHEN role = 'OWNER' THEN 1 ELSE 0 END
             ) AS owner_count
           FROM users
           GROUP BY business_id
         ) u ON u.business_id = b.id

         -- Count business customers.
         LEFT JOIN (
           SELECT
             business_id,
             COUNT(*) AS customer_count
           FROM customers
           GROUP BY business_id
         ) c ON c.business_id = b.id

         -- Count business invoices.
         LEFT JOIN (
           SELECT
             business_id,
             COUNT(*) AS invoice_count
           FROM invoices
           GROUP BY business_id
         ) i ON i.business_id = b.id

         ${whereSql}

         ORDER BY b.created_at DESC, b.id DESC
         LIMIT ${limit} OFFSET ${offset}`,
        searchParams
      );

      const total = Number(countRows[0].total);

      return res.json({
        success: true,
        businesses,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      console.error(
        "Platform admin business list error:",
        error
      );

      return res.status(500).json({
        success: false,
        message: "Unable to load businesses.",
      });
    }
  }
);

module.exports = router;
