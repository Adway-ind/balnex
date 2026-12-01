
const express = require("express");
const pool = require("../config/db");

const {
  requirePlatformAdmin,
  requireSuperAdmin,
} = require("../middleware/platformAdminAuthMiddleware");

const {
  createPlatformAnnouncement,
} = require("../services/platformAnnouncementService");

const router = express.Router();

router.use(requirePlatformAdmin);
router.use(requireSuperAdmin);

// GET /api/platform-admin/announcements
// Paginated history + lifetime analytics.
router.get("/", async (req, res) => {
  try {
    const requestedPage = Number.parseInt(req.query.page, 10);
    const requestedLimit = Number.parseInt(req.query.limit, 10);

    const page = Number.isInteger(requestedPage)
      ? Math.max(1, requestedPage)
      : 1;

    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(1, requestedLimit), 100)
      : 20;

    const offset = (page - 1) * limit;

    const [rows] = await pool.execute(
      `SELECT
        a.id,
        a.title,
        a.message,
        a.audience_type,
        a.target_plan_id,
        sp.name AS target_plan_name,
        a.priority,
        a.send_email,
        a.recipient_count,
        a.email_sent_count,
        a.email_failed_count,
        a.email_skipped_count,
        a.status,
        a.created_at,
        a.completed_at,
        pa.name AS created_by_name
       FROM platform_announcements a
       LEFT JOIN subscription_plans sp
         ON sp.id = a.target_plan_id
       LEFT JOIN platform_admins pa
         ON pa.id = a.created_by_platform_admin_id
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ? OFFSET ?`,
      [limit, offset],
    );

    // Lifetime analytics across ALL campaigns.
    const [analyticsRows] = await pool.execute(
      `SELECT
        COUNT(*) AS total_campaigns,
        COALESCE(SUM(recipient_count), 0) AS total_recipients,
        COALESCE(SUM(email_sent_count), 0) AS total_emails_sent,
        COALESCE(SUM(email_failed_count), 0) AS total_email_failures,
        COALESCE(SUM(email_skipped_count), 0) AS total_emails_skipped
       FROM platform_announcements`,
    );

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM platform_announcements`,
    );

    const total = Number(countRows[0].total);
    const analytics = analyticsRows[0];

    return res.json({
      success: true,
      data: rows,
      analytics: {
        totalCampaigns: Number(analytics.total_campaigns),
        totalRecipients: Number(analytics.total_recipients),
        totalEmailsSent: Number(analytics.total_emails_sent),
        totalEmailFailures: Number(analytics.total_email_failures),
        totalEmailsSkipped: Number(analytics.total_emails_skipped),
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("[ANNOUNCEMENTS] History fetch failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load announcement history.",
    });
  }
});

// POST /api/platform-admin/announcements
// Create and send an announcement.
router.post("/", async (req, res) => {
  try {
    const {
      title,
      message,
      audienceType,
      targetBusinessIds,
      targetPlanId,
      priority,
      sendEmail,
      actionUrl,
    } = req.body || {};

    const result = await createPlatformAnnouncement({
      platformAdmin: req.platformAdmin,
      title,
      message,
      audienceType,
      targetBusinessIds,
      targetPlanId,
      priority,
      sendEmail,
      actionUrl,
      ipAddress: req.ip || null,
      userAgent: req.headers["user-agent"] || null,
    });

    return res.status(201).json({
      success: true,
      message: "Announcement created successfully.",
      data: result,
    });
  } catch (error) {
    console.error("[ANNOUNCEMENTS] Creation failed:", error);

    const validationMessages = [
      "Authenticated platform administrator is required.",
      "Title must contain 1 to 180 characters.",
      "Message must contain 1 to 10000 characters.",
      "Invalid announcement audience.",
      "Invalid announcement priority.",
      "sendEmail must be a boolean.",
      "Action URL must be a valid internal path.",
      "Business IDs must be an array.",
      "Invalid business ID.",
      "Duplicate business IDs are not allowed.",
      "At least one business must be selected.",
      "Individual targeting requires exactly one business.",
      "A valid subscription plan is required.",
      "No eligible business owners were found.",
    ];

    if (validationMessages.includes(error.message)) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create announcement.",
    });
  }
});

module.exports = router;
