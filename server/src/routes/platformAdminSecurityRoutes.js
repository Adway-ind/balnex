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

// Event types for the event log filter, by event name.
const SIGN_IN_SQL =
  "(e.event_key LIKE '%LOGIN%' OR e.event_key LIKE '%AUTH%' OR e.event_key LIKE '%GOOGLE%')";
const RATE_SQL = "e.event_key LIKE '%RATE_LIMIT%'";
const ACCOUNT_SQL = "(e.event_key LIKE '%LOCK%' OR e.event_key LIKE '%ACCOUNT%' OR e.event_key LIKE '%PASSWORD%')";
const EVENT_CATEGORIES = {
  signin: `${SIGN_IN_SQL} AND NOT ${RATE_SQL}`,
  rate: RATE_SQL,
  accounts: `${ACCOUNT_SQL} AND NOT ${RATE_SQL}`,
  other: `NOT ${SIGN_IN_SQL} AND NOT ${RATE_SQL} AND NOT ${ACCOUNT_SQL}`,
};

// --------------------------------------------------
// CONSOLE SUMMARY
// GET /api/platform-admin/security/console
// Threat level, counts, events by hour and the busiest addresses for the
// security console. Everything covers the last 24 hours unless noted.
// --------------------------------------------------

function threatLevel(c) {
  if (c.criticalLastHour > 0 || c.openCritical > 0) return "critical";
  if (c.highLastHour > 0 || c.failedLastHour >= 10 || c.lockedAccounts > 0) return "high";
  if (c.high24h > 0 || c.medium24h > 0 || c.failedSignins24h >= 5 || c.blockedRequests24h > 0) return "elevated";
  return "normal";
}

router.get("/console", async (req, res) => {
  try {
    const [
      [[events]],
      [[alerts]],
      [[signins]],
      [[blocked]],
      [[locks]],
      [hourRows],
      [sourceRows],
      [[clock]],
    ] = await Promise.all([
      pool.query(
        `SELECT
           SUM(created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)) AS last24,
           SUM(created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)) AS prev24,
           SUM(severity = 'CRITICAL' AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)) AS critical_hour,
           SUM(severity = 'HIGH' AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)) AS high_hour,
           SUM(severity = 'CRITICAL' AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)) AS critical24,
           SUM(severity = 'HIGH' AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)) AS high24,
           SUM(severity = 'MEDIUM' AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)) AS medium24
         FROM security_events
         WHERE created_at >= DATE_SUB(NOW(), INTERVAL 48 HOUR)`,
      ),
      pool.query(
        `SELECT
           SUM(a.is_acknowledged = 0) AS open_alerts,
           SUM(a.is_acknowledged = 0 AND e.severity = 'CRITICAL') AS open_critical,
           SUM(a.is_read = 0) AS unread
         FROM platform_admin_security_alerts a
         JOIN security_events e ON e.id = a.security_event_id
         WHERE a.platform_admin_id = ?`,
        [req.platformAdmin.id],
      ),
      pool.query(
        `SELECT
           SUM(success = 0) AS failed24,
           COUNT(DISTINCT CASE WHEN success = 0 THEN ip_address END) AS failed_ips24,
           SUM(success = 0 AND attempted_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)) AS failed_hour,
           COUNT(DISTINCT CASE WHEN success = 0 AND attempted_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR) THEN ip_address END) AS failed_ips_hour,
           SUM(success = 1) AS ok24
         FROM platform_admin_login_attempts
         WHERE attempted_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`,
      ),
      pool.query(
        `SELECT COALESCE(SUM(blocked_requests), 0) AS requests,
                COUNT(DISTINCT CASE WHEN blocked_requests > 0 THEN ip_address END) AS ips
           FROM security_rate_limit_windows
          WHERE last_seen_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`,
      ),
      pool.query(
        `SELECT COUNT(*) AS locked,
                MIN(TIMESTAMPDIFF(SECOND, NOW(), locked_until)) AS next_unlock
           FROM platform_admin_login_protection
          WHERE locked_until > NOW()`,
      ),
      pool.query(
        `SELECT TIMESTAMPDIFF(HOUR, created_at, NOW()) AS hours_ago, severity, COUNT(*) AS total
           FROM security_events
          WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
          GROUP BY hours_ago, severity`,
      ),
      pool.query(
        `SELECT ip, SUM(failed) AS failed, SUM(blocked) AS blocked,
                TIMESTAMPDIFF(SECOND, MAX(seen), NOW()) AS seconds_ago
           FROM (
             SELECT CAST(ip_address AS CHAR) AS ip, COUNT(*) AS failed, 0 AS blocked, MAX(attempted_at) AS seen
               FROM platform_admin_login_attempts
              WHERE success = 0 AND ip_address IS NOT NULL
                AND attempted_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
              GROUP BY ip_address
             UNION ALL
             SELECT CAST(ip_address AS CHAR), 0, SUM(blocked_requests), MAX(last_seen_at)
               FROM security_rate_limit_windows
              WHERE blocked_requests > 0 AND ip_address IS NOT NULL
                AND last_seen_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
              GROUP BY ip_address
           ) s
          GROUP BY ip
          ORDER BY failed DESC, blocked DESC
          LIMIT 6`,
      ),
      pool.query("SELECT HOUR(NOW()) AS hour"),
    ]);

    // 24 hourly buckets, oldest first, labelled with the hour of day.
    const hours = Array.from({ length: 24 }, (_, i) => ({
      hour: (Number(clock.hour) - 23 + i + 24) % 24,
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
    }));
    for (const row of hourRows) {
      const index = 23 - Number(row.hours_ago);
      if (index >= 0 && index < 24 && row.severity in hours[index]) {
        hours[index][row.severity] = Number(row.total);
      }
    }

    const counts = {
      openAlerts: Number(alerts.open_alerts || 0),
      openCritical: Number(alerts.open_critical || 0),
      unreadAlerts: Number(alerts.unread || 0),
      events24h: Number(events.last24 || 0),
      eventsPrev24h: Number(events.prev24 || 0),
      critical24h: Number(events.critical24 || 0),
      high24h: Number(events.high24 || 0),
      medium24h: Number(events.medium24 || 0),
      criticalLastHour: Number(events.critical_hour || 0),
      highLastHour: Number(events.high_hour || 0),
      failedSignins24h: Number(signins.failed24 || 0),
      failedSigninIps24h: Number(signins.failed_ips24 || 0),
      failedLastHour: Number(signins.failed_hour || 0),
      failedIpsLastHour: Number(signins.failed_ips_hour || 0),
      successfulSignins24h: Number(signins.ok24 || 0),
      blockedRequests24h: Number(blocked.requests || 0),
      blockedIps24h: Number(blocked.ips || 0),
      lockedAccounts: Number(locks.locked || 0),
      nextUnlockSeconds: locks.next_unlock === null ? null : Number(locks.next_unlock),
    };

    return res.json({
      success: true,
      console: {
        threat: threatLevel(counts),
        counts,
        hours,
        sources: sourceRows.map((row) => ({
          ip: row.ip,
          failedSignins: Number(row.failed || 0),
          blockedRequests: Number(row.blocked || 0),
          secondsAgo: Math.max(0, Number(row.seconds_ago || 0)),
        })),
      },
    });
  } catch (error) {
    console.error("[SECURITY CONSOLE ERROR]", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to load the security console.",
    });
  }
});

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

    const ip = String(req.query.ip || "").trim().slice(0, 45);
    if (ip) {
      conditions.push("e.ip_address LIKE ?");
      params.push(`%${ip}%`);
    }

    const category = String(req.query.category || "");
    if (category) {
      if (!EVENT_CATEGORIES[category]) {
        return res.status(400).json({
          success: false,
          message: "Invalid event type filter.",
        });
      }
      conditions.push(EVENT_CATEGORIES[category]);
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
