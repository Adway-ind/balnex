
const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

// GET /api/platform-admin/businesses?page=1&limit=10&search=
// One login can hold several businesses on one plan. Pages count accounts (the
// business that pays), and each account's extra businesses come right after it.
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

      // Finds the account by any of its business names, or by a user's name or
      // email. "main" is the business that pays.
      const accountSql = `main.billing_business_id IS NULL${
        search
          ? ` AND (
               main.name LIKE ?
               OR EXISTS (
                 SELECT 1
                 FROM businesses extra
                 WHERE extra.billing_business_id = main.id
                   AND extra.name LIKE ?
               )
               OR EXISTS (
                 SELECT 1
                 FROM users su
                 WHERE su.business_id = main.id
                   AND (su.name LIKE ? OR su.email LIKE ?)
               )
             )`
          : ""
      }`;

      const searchParams = search
        ? [searchTerm, searchTerm, searchTerm, searchTerm]
        : [];

      // Matching accounts, and all the businesses in them.
      const [countRows] = await pool.execute(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(1 + (
             SELECT COUNT(*)
             FROM businesses extra
             WHERE extra.billing_business_id = main.id
           )), 0) AS total_businesses
         FROM businesses main
         WHERE ${accountSql}`,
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
           main.name AS main_business_name,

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

         FROM (
           SELECT main.id, main.name, main.created_at
           FROM businesses main
           WHERE ${accountSql}
           ORDER BY main.created_at DESC, main.id DESC
           LIMIT ${limit} OFFSET ${offset}
         ) main

         INNER JOIN businesses b
           ON b.id = main.id OR b.billing_business_id = main.id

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

         ORDER BY main.created_at DESC, main.id DESC,
                  b.billing_business_id IS NOT NULL, b.id`,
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
          totalBusinesses: Number(countRows[0].total_businesses),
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
