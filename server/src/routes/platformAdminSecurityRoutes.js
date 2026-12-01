const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireSuperAdmin,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

router.use(requirePlatformAdmin, requireSuperAdmin);

// --------------------------------------------------
// GET SECURITY OVERVIEW
// --------------------------------------------------

router.get("/overview", async (req, res) => {
  try {
    const [[overview]] = await pool.execute(`
      SELECT
        COUNT(*) AS totalEvents,
        COALESCE(SUM(severity = 'CRITICAL'), 0) AS criticalEvents,
        COALESCE(SUM(severity = 'HIGH'), 0) AS highEvents,
        COALESCE(SUM(severity = 'MEDIUM'), 0) AS mediumEvents,
        COALESCE(SUM(severity = 'LOW'), 0) AS lowEvents,

        COALESCE(SUM(
          created_at >= NOW() - INTERVAL 24 HOUR
        ), 0) AS eventsLast24Hours,

        COALESCE(SUM(
          event_key = 'AUTH_BRUTE_FORCE_LOCKOUT'
        ), 0) AS accountLockouts,

        COALESCE(SUM(
          event_key = 'AUTH_IP_BRUTE_FORCE_HIGH'
        ), 0) AS ipHighAlerts,

        COALESCE(SUM(
          event_key = 'AUTH_IP_BRUTE_FORCE_CRITICAL'
        ), 0) AS ipCriticalAlerts,

        COALESCE(SUM(
          event_key IN (
            'AUTH_BRUTE_FORCE_LOCKOUT',
            'AUTH_IP_BRUTE_FORCE_HIGH',
            'AUTH_IP_BRUTE_FORCE_CRITICAL',
            'API_RATE_LIMIT_EXCEEDED',
            'BUSINESS_LOGIN_RATE_LIMIT_EXCEEDED',
            'BUSINESS_REGISTRATION_RATE_LIMIT_EXCEEDED',
            'ADMIN_LOGIN_RATE_LIMIT_EXCEEDED'
            )
            AND created_at >= NOW() - INTERVAL 24 HOUR
        ), 0) AS securityIncidentsLast24Hours

      FROM security_events
    `);

    const [[alerts]] = await pool.execute(
      `SELECT
         COUNT(*) AS totalAlerts,
         COALESCE(SUM(is_read = 0), 0) AS unreadAlerts,
         COALESCE(SUM(is_acknowledged = 0), 0) AS unacknowledgedAlerts,
         COALESCE(SUM(email_status = 'FAILED'), 0) AS failedEmails,
         COALESCE(SUM(email_status = 'PENDING'), 0) AS pendingEmails
       FROM platform_admin_security_alerts
       WHERE platform_admin_id = ?`,
      [req.platformAdmin.id],
    );

    const [[rateLimits]] = await pool.execute(`
  SELECT
    COALESCE(SUM(blocked_requests), 0) AS totalRateLimitedRequests,

    COUNT(DISTINCT ip_address) AS rateLimitedIps,

    COUNT(DISTINCT security_event_id) AS rateLimitEvents,

    COALESCE(SUM(
      CASE
        WHEN window_started_at >= NOW() - INTERVAL 24 HOUR
        THEN blocked_requests
        ELSE 0
      END
    ), 0) AS rateLimitedRequestsLast24Hours,

    COUNT(DISTINCT CASE
      WHEN window_started_at >= NOW() - INTERVAL 24 HOUR
      THEN ip_address
      ELSE NULL
    END) AS rateLimitedIpsLast24Hours,

    COUNT(DISTINCT CASE
      WHEN window_started_at >= NOW() - INTERVAL 24 HOUR
      THEN security_event_id
      ELSE NULL
    END) AS rateLimitEventsLast24Hours

  FROM security_rate_limit_windows
`);

    return res.json({
      success: true,
      overview: {
        totalEvents: Number(overview.totalEvents),
        criticalEvents: Number(overview.criticalEvents),
        highEvents: Number(overview.highEvents),
        mediumEvents: Number(overview.mediumEvents),
        lowEvents: Number(overview.lowEvents),
        eventsLast24Hours: Number(overview.eventsLast24Hours),

        accountLockouts: Number(overview.accountLockouts),
        ipHighAlerts: Number(overview.ipHighAlerts),
        ipCriticalAlerts: Number(overview.ipCriticalAlerts),
        securityIncidentsLast24Hours: Number(
          overview.securityIncidentsLast24Hours,
        ),

        // Rate limit monitoring
        totalRateLimitedRequests: Number(rateLimits.totalRateLimitedRequests),
        rateLimitedIps: Number(rateLimits.rateLimitedIps),
        rateLimitEvents: Number(rateLimits.rateLimitEvents),

        rateLimitedRequestsLast24Hours: Number(
          rateLimits.rateLimitedRequestsLast24Hours,
        ),
        rateLimitedIpsLast24Hours: Number(rateLimits.rateLimitedIpsLast24Hours),
        rateLimitEventsLast24Hours: Number(
          rateLimits.rateLimitEventsLast24Hours,
        ),

        totalAlerts: Number(alerts.totalAlerts),
        unreadAlerts: Number(alerts.unreadAlerts),
        unacknowledgedAlerts: Number(alerts.unacknowledgedAlerts),
        failedEmails: Number(alerts.failedEmails),
        pendingEmails: Number(alerts.pendingEmails),
      },
    });
  } catch (error) {
    console.error("[SECURITY OVERVIEW ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load security overview.",
    });
  }
});

// --------------------------------------------------
// GET SECURITY EVENTS
// --------------------------------------------------

router.get("/events", async (req, res) => {
  try {
    const requestedPage = Number.parseInt(req.query.page, 10);
    const requestedLimit = Number.parseInt(req.query.limit, 10);

    const page =
      Number.isSafeInteger(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const limit =
      Number.isSafeInteger(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 100)
        : 20;

    const offset = (page - 1) * limit;

    const severity = String(req.query.severity || "").toUpperCase();
    const eventKey = String(req.query.eventKey || "")
      .trim()
      .slice(0, 100);

    const validSeverities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

    if (severity && !validSeverities.includes(severity)) {
      return res.status(400).json({
        success: false,
        message: "Invalid severity filter.",
      });
    }

    const conditions = [];
    const params = [];

    if (severity) {
      conditions.push("e.severity = ?");
      params.push(severity);
    }

    if (eventKey) {
      conditions.push("e.event_key LIKE ?");
      params.push(`%${eventKey}%`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM security_events e
       ${whereClause}`,
      params,
    );

    const [events] = await pool.execute(
      `SELECT
         e.id,
         e.event_key,
         e.severity,
         e.actor_type,
         e.actor_id,
         e.description,
         e.ip_address,
         e.user_agent,
         e.target_type,
         e.target_id,
         e.metadata,
         e.created_at,
         pa.name AS admin_name,
         pa.email AS admin_email
       FROM security_events e
       LEFT JOIN platform_admins pa
         ON e.actor_type = 'PLATFORM_ADMIN'
        AND e.actor_id = pa.id
       ${whereClause}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    const total = Number(countRows[0].total || 0);

    return res.json({
      success: true,
      events,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("[SECURITY EVENTS ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load security events.",
    });
  }
});

// --------------------------------------------------
// GET MY SECURITY ALERTS
// --------------------------------------------------

router.get("/alerts", async (req, res) => {
  try {
    const [alerts] = await pool.execute(
      `SELECT
         a.id AS alert_id,
         a.security_event_id,
         a.is_read,
         a.read_at,
         a.is_acknowledged,
         a.acknowledged_at,
         a.email_status,
         a.email_sent_at,
         a.email_error,
         a.created_at AS alert_created_at,
         e.event_key,
         e.severity,
         e.description,
         e.actor_type,
         e.actor_id,
         e.ip_address,
         e.created_at AS event_created_at
       FROM platform_admin_security_alerts a
       INNER JOIN security_events e
         ON e.id = a.security_event_id
       WHERE a.platform_admin_id = ?
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 100`,
      [req.platformAdmin.id],
    );

    return res.json({
      success: true,
      alerts,
    });
  } catch (error) {
    console.error("[SECURITY ALERTS ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load security alerts.",
    });
  }
});

// --------------------------------------------------
// MARK ALERT AS READ
// --------------------------------------------------

router.patch("/alerts/:id/read", async (req, res) => {
  try {
    const alertId = Number(req.params.id);

    if (!Number.isSafeInteger(alertId) || alertId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid alert ID.",
      });
    }

    const [result] = await pool.execute(
      `UPDATE platform_admin_security_alerts
       SET is_read = 1,
           read_at = COALESCE(read_at, NOW())
       WHERE id = ?
         AND platform_admin_id = ?`,
      [alertId, req.platformAdmin.id],
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        success: false,
        message: "Alert not found.",
      });
    }

    return res.json({
      success: true,
      message: "Alert marked as read.",
    });
  } catch (error) {
    console.error("[SECURITY ALERT READ ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update alert.",
    });
  }
});

// --------------------------------------------------
// ACKNOWLEDGE ALERT
// --------------------------------------------------

router.patch("/alerts/:id/acknowledge", async (req, res) => {
  try {
    const alertId = Number(req.params.id);

    if (!Number.isSafeInteger(alertId) || alertId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid alert ID.",
      });
    }

    const [result] = await pool.execute(
      `UPDATE platform_admin_security_alerts
       SET is_acknowledged = 1,
           acknowledged_at = COALESCE(acknowledged_at, NOW()),
           is_read = 1,
           read_at = COALESCE(read_at, NOW())
       WHERE id = ?
         AND platform_admin_id = ?`,
      [alertId, req.platformAdmin.id],
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        success: false,
        message: "Alert not found.",
      });
    }

    return res.json({
      success: true,
      message: "Alert acknowledged successfully.",
    });
  } catch (error) {
    console.error("[SECURITY ALERT ACKNOWLEDGE ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to acknowledge alert.",
    });
  }
});

module.exports = router;
