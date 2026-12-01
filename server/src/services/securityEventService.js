
const pool = require("../config/db");
const { sendNotificationEmail } = require("./emailService");

const VALID_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const VALID_ACTOR_TYPES = [
  "PLATFORM_ADMIN",
  "BUSINESS_USER",
  "SYSTEM",
  "UNKNOWN",
];

async function recordSecurityEvent({
  eventKey,
  severity = "MEDIUM",
  actorType = "UNKNOWN",
  actorId = null,
  description,
  req = null,
  targetType = null,
  targetId = null,
  metadata = null,
}) {
  if (!eventKey || !description) {
    throw new Error("eventKey and description are required.");
  }

  if (!VALID_SEVERITIES.includes(severity)) {
    throw new Error("Invalid security event severity.");
  }

  if (!VALID_ACTOR_TYPES.includes(actorType)) {
    throw new Error("Invalid security event actor type.");
  }

  const ipAddress = req?.ip
    ? String(req.ip).slice(0, 45)
    : null;

  const userAgent = req?.headers?.["user-agent"]
    ? String(req.headers["user-agent"]).slice(0, 500)
    : null;

  // Do not include passwords, JWTs, cookies, or credentials in metadata.
  const metadataJson =
    metadata == null ? null : JSON.stringify(metadata);

  // Persist the event first. Email failure must not erase the event.
  const [eventResult] = await pool.execute(
    `INSERT INTO security_events
      (event_key, severity, actor_type, actor_id, description,
       ip_address, user_agent, target_type, target_id, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      eventKey,
      severity,
      actorType,
      actorId,
      String(description).slice(0, 500),
      ipAddress,
      userAgent,
      targetType,
      targetId == null ? null : String(targetId),
      metadataJson,
    ],
  );

  const securityEventId = eventResult.insertId;

  // Find active Super Admins using the verified Balnex schema.
  const [admins] = await pool.execute(
    `SELECT DISTINCT pa.id, pa.name, pa.email
     FROM platform_admins pa
     INNER JOIN platform_admin_role_assignments para
       ON para.platform_admin_id = pa.id
     INNER JOIN admin_roles ar
       ON ar.id = para.role_id
     WHERE ar.role_key = 'SUPER_ADMIN'
       AND pa.status = 'ACTIVE'`,
  );

  if (!admins.length) {
    console.warn(
      `[SECURITY] Event ${securityEventId} recorded, but no active Super Admin was found.`,
    );

    return {
      success: true,
      securityEventId,
      alertsCreated: 0,
      emailsSent: 0,
      emailsFailed: 0,
    };
  }

  const shouldEmail = ["HIGH", "CRITICAL"].includes(severity);

  let alertsCreated = 0;
  let emailsSent = 0;
  let emailsFailed = 0;

  for (const admin of admins) {
    // Create the dashboard alert first.
    const [alertResult] = await pool.execute(
      `INSERT INTO platform_admin_security_alerts
        (security_event_id, platform_admin_id, email_status)
       VALUES (?, ?, ?)`,
      [
        securityEventId,
        admin.id,
        shouldEmail ? "PENDING" : "SKIPPED",
      ],
    );

    const alertId = alertResult.insertId;
    alertsCreated++;

    if (!shouldEmail) continue;

    try {
      const emailResult = await sendNotificationEmail({
        to: admin.email,
        subject: `[Balnex Security] ${severity}: ${eventKey}`,
        text: [
          "A security event has been detected in Balnex.",
          "",
          `Severity: ${severity}`,
          `Event: ${eventKey}`,
          `Description: ${description}`,
          `Event ID: ${securityEventId}`,
          `Time: ${new Date().toISOString()}`,
        ].join("\n"),
      });

      if (emailResult?.rejected?.length) {
        throw new Error("Email recipient was rejected.");
      }

      await pool.execute(
        `UPDATE platform_admin_security_alerts
         SET email_status = 'SENT',
             email_sent_at = NOW(),
             email_error = NULL
         WHERE id = ?`,
        [alertId],
      );

      emailsSent++;
    } catch (error) {
      console.error(
        `[SECURITY EMAIL FAILED] Admin ${admin.id}:`,
        error.message,
      );

      try {
        await pool.execute(
          `UPDATE platform_admin_security_alerts
           SET email_status = 'FAILED',
               email_error = ?
           WHERE id = ?`,
          [String(error.message).slice(0, 500), alertId],
        );
      } catch (dbError) {
        console.error(
          "[SECURITY ALERT STATUS UPDATE FAILED]",
          dbError.message,
        );
      }

      emailsFailed++;
    }
  }

  return {
    success: true,
    securityEventId,
    alertsCreated,
    emailsSent,
    emailsFailed,
  };
}

module.exports = {
  recordSecurityEvent,
};
