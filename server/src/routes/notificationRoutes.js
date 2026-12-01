const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(requireAuth);

// GET /api/notifications
router.get("/", async (req, res) => {
  try {
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 30;

    const [notifications] = await pool.execute(
      `SELECT
          id,
          category,
          notification_type,
          priority,
          title,
          message,
          action_url,
          is_read,
          read_at,
          created_at
       FROM notifications
       WHERE user_id = ?
         AND business_id = ?
         AND is_cleared = 0
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [req.user.userId, req.user.businessId, limit],
    );

    return res.json({
      success: true,
      data: notifications,
    });
  } catch (error) {
    console.error("[Notifications] List error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load notifications.",
    });
  }
});

// GET /api/notifications/unread-count
router.get("/unread-count", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT COUNT(*) AS unread_count
       FROM notifications
       WHERE user_id = ?
         AND business_id = ?
         AND is_read = 0
         AND is_cleared = 0`,
      [req.user.userId, req.user.businessId],
    );

    return res.json({
      success: true,
      unreadCount: Number(rows[0].unread_count),
    });
  } catch (error) {
    console.error("[Notifications] Unread count error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load unread notification count.",
    });
  }
});

// PATCH /api/notifications/:id/read
router.patch("/:id/read", async (req, res) => {
  try {
    const notificationId = req.params.id;

    if (!/^[1-9]\d*$/.test(notificationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID.",
      });
    }

    const [result] = await pool.execute(
      `UPDATE notifications
       SET is_read = 1,
           read_at = COALESCE(read_at, NOW())
       WHERE id = ?
         AND user_id = ?
         AND business_id = ?
         AND is_cleared = 0`,
      [notificationId, req.user.userId, req.user.businessId],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Notification not found.",
      });
    }

    return res.json({
      success: true,
      message: "Notification marked as read.",
    });
  } catch (error) {
    console.error("[Notifications] Mark read error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to update notification.",
    });
  }
});

// PATCH /api/notifications/read-all
router.patch("/read-all", async (req, res) => {
  try {
    const [result] = await pool.execute(
      `UPDATE notifications
       SET is_read = 1,
           read_at = NOW()
       WHERE user_id = ?
         AND business_id = ?
         AND is_read = 0
         AND is_cleared = 0`,
      [req.user.userId, req.user.businessId],
    );

    return res.json({
      success: true,
      message: "All notifications marked as read.",
      updatedCount: result.affectedRows,
    });
  } catch (error) {
    console.error("[Notifications] Mark all read error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to update notifications.",
    });
  }
});

// DELETE /api/notifications/:id
// Clear one notification belonging to the authenticated user.
router.delete("/:id", async (req, res) => {
  try {
    const notificationId = req.params.id;

    if (!/^[1-9]\d*$/.test(notificationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notification ID.",
      });
    }

    const [result] = await pool.execute(
      `UPDATE notifications
       SET is_cleared = 1
       WHERE id = ?
         AND user_id = ?
         AND business_id = ?
         AND is_cleared = 0`,
      [notificationId, req.user.userId, req.user.businessId],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Notification not found or already cleared.",
      });
    }

    return res.json({
      success: true,
      message: "Notification cleared successfully.",
    });
  } catch (error) {
    console.error("[Notifications] Clear notification error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to clear notification.",
    });
  }
});

// DELETE /api/notifications
// Clear all notifications belonging to the authenticated user.
router.delete("/", async (req, res) => {
  try {
    const [result] = await pool.execute(
      `UPDATE notifications
       SET is_cleared = 1
       WHERE user_id = ?
         AND business_id = ?
         AND is_cleared = 0`,
      [req.user.userId, req.user.businessId],
    );

    return res.json({
      success: true,
      message: "All notifications cleared successfully.",
      clearedCount: result.affectedRows,
    });
  } catch (error) {
    console.error("[Notifications] Clear all error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to clear notifications.",
    });
  }
});

router.get("/history", async (req, res) => {
  try {
    const userId = req.user.userId;
    const businessId = req.user.businessId;

    const { status = "all", search = "", page = "1", limit = "10" } = req.query;

    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const offset = (currentPage - 1) * pageSize;

    const conditions = ["user_id = ?", "business_id = ?"];
    const params = [userId, businessId];

    if (status === "cleared") {
      conditions.push("is_cleared = 1");
    } else {
      conditions.push("is_cleared = 0");

      if (status === "unread") {
        conditions.push("is_read = 0");
      } else if (status === "read") {
        conditions.push("is_read = 1");
      } else if (status !== "all") {
        return res.status(400).json({
          success: false,
          message: "Invalid notification status",
        });
      }
    }

    if (search.trim()) {
      conditions.push(
        "(title LIKE ? OR message LIKE ? OR category LIKE ? OR notification_type LIKE ?)",
      );

      const term = `%${search.trim()}%`;
      params.push(term, term, term, term);
    }

    const whereClause = conditions.join(" AND ");

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM notifications
       WHERE ${whereClause}`,
      params,
    );

    const [rows] = await pool.execute(
      `SELECT *
       FROM notifications
       WHERE ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset],
    );

    const total = Number(countRows[0].total);

    return res.json({
      success: true,
      data: rows,
      pagination: {
        page: currentPage,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  } catch (error) {
    console.error("[Notifications] History error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load notification history",
    });
  }
});

module.exports = router;
