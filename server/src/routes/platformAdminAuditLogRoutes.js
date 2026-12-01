
const express = require("express");
const pool = require("../config/db");

const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

router.use(requirePlatformAdmin);

// GET /api/platform-admin/audit-logs
router.get(
  "/",
  requireAdminPermission("audit_logs.read"),
  async (req, res) => {
    const page = Math.max(
      1,
      Number.parseInt(req.query.page, 10) || 1,
    );

    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20),
    );

    const offset = (page - 1) * limit;

    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    const action = req.query.action || "";
    const targetType = req.query.target_type || "";
    const adminId = req.query.admin_id || "";
    const from = req.query.from || "";
    const to = req.query.to || "";

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    if (
      (from && !datePattern.test(from)) ||
      (to && !datePattern.test(to))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid date format. Use YYYY-MM-DD.",
      });
    }

    if (from && to && from > to) {
      return res.status(400).json({
        success: false,
        message: "Start date cannot be after end date.",
      });
    }

    if (
      adminId &&
      (!Number.isSafeInteger(Number(adminId)) || Number(adminId) <= 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid administrator ID.",
      });
    }

    if (
      typeof action !== "string" ||
      typeof targetType !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid audit log filters.",
      });
    }

    try {
      const conditions = [];
      const params = [];

      if (search) {
        conditions.push(`(
          pal.name LIKE ?
          OR pal.email LIKE ?
          OR al.action_key LIKE ?
          OR al.target_type LIKE ?
          OR al.target_id LIKE ?
          OR al.ip_address LIKE ?
        )`);

        const term = `%${search}%`;

        params.push(
          term,
          term,
          term,
          term,
          term,
          term,
        );
      }

      if (action) {
        conditions.push("al.action_key = ?");
        params.push(action);
      }

      if (targetType) {
        conditions.push("al.target_type = ?");
        params.push(targetType);
      }

      if (adminId) {
        conditions.push("al.platform_admin_id = ?");
        params.push(Number(adminId));
      }

      if (from) {
        conditions.push("al.created_at >= ?");
        params.push(`${from} 00:00:00`);
      }

      if (to) {
        conditions.push(
          "al.created_at < DATE_ADD(?, INTERVAL 1 DAY)",
        );
        params.push(`${to} 00:00:00`);
      }

      const where = conditions.length
        ? `WHERE ${conditions.join(" AND ")}`
        : "";

      // Filtered record count.
      const [countRows] = await pool.execute(
        `SELECT COUNT(*) AS total
         FROM admin_audit_logs al
         LEFT JOIN platform_admins pal
           ON pal.id = al.platform_admin_id
         ${where}`,
        params,
      );

      // Paginated audit records.
      const [rows] = await pool.execute(
        `SELECT
           al.id,
           al.platform_admin_id,
           pal.name AS admin_name,
           pal.email AS admin_email,
           al.action_key,
           al.target_type,
           al.target_id,
           al.ip_address,
           al.user_agent,
           al.metadata_text,
           al.created_at
         FROM admin_audit_logs al
         LEFT JOIN platform_admins pal
           ON pal.id = al.platform_admin_id
         ${where}
         ORDER BY al.created_at DESC, al.id DESC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      );

      // Global summary statistics.
      const [statsRows] = await pool.execute(
        `SELECT
           COUNT(*) AS total,
           SUM(
             CASE
               WHEN created_at >= CURDATE()
                AND created_at < CURDATE() + INTERVAL 1 DAY
               THEN 1 ELSE 0
             END
           ) AS today
         FROM admin_audit_logs`,
      );

      return res.json({
        success: true,
        logs: rows,
        stats: {
          total: Number(statsRows[0].total || 0),
          today: Number(statsRows[0].today || 0),
        },
        pagination: {
          page,
          limit,
          total: Number(countRows[0].total),
          totalPages: Math.ceil(
            Number(countRows[0].total) / limit,
          ),
        },
      });
    } catch (error) {
      console.error("Audit logs error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to load audit logs.",
      });
    }
  },
);

module.exports = router;
