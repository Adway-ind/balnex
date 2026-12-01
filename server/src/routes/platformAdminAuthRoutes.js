const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");
const { recordSecurityEvent } = require("../services/securityEventService");

const router = express.Router();

const FAILURE_THRESHOLD = 10;
const FAILURE_WINDOW_MINUTES = 15;
const LOCKOUT_MINUTES = 15;

const IP_HIGH_THRESHOLD = 10;
const IP_CRITICAL_THRESHOLD = 20;
const IP_FAILURE_WINDOW_MINUTES = 10;

// --------------------------------------------------
// JWT
// --------------------------------------------------

function getAdminJwtSecret() {
  const secret = process.env.ADMIN_JWT_SECRET;

  if (!secret) {
    throw new Error("ADMIN_JWT_SECRET is not configured");
  }

  return secret;
}

function createAdminToken(adminId, tokenVersion) {
  return jwt.sign(
    {
      platformAdminId: adminId,
      tokenVersion,
    },
    getAdminJwtSecret(),
    {
      expiresIn: "8h",
      audience: "balnex-platform-admin",
      issuer: "balnex-api",
    },
  );
}

// --------------------------------------------------
// IP ADDRESS
// --------------------------------------------------

function getRequestIp(req) {
  return req.ip ? String(req.ip).slice(0, 45) : null;
}

// --------------------------------------------------
// SECURITY EVENT HANDLING
// --------------------------------------------------

async function safelyRecordSecurityEvent(event) {
  try {
    await recordSecurityEvent(event);
  } catch (error) {
    console.error("[SECURITY EVENT RECORDING FAILED]", error.message);
  }
}

// --------------------------------------------------
// LOGIN ATTEMPT HISTORY
// --------------------------------------------------

async function recordLoginAttempt(
  connection,
  { adminId = null, email, ipAddress, success, failureReason = null },
) {
  await connection.execute(
    `INSERT INTO platform_admin_login_attempts
      (admin_id, email_normalized, ip_address, success, failure_reason)
     VALUES (?, ?, ?, ?, ?)`,
    [adminId, email, ipAddress, success ? 1 : 0, failureReason],
  );
}

// --------------------------------------------------
// IP-BASED BRUTE FORCE DETECTION
// --------------------------------------------------

async function trackIpLoginFailure(connection, ipAddress) {
  if (!ipAddress) return null;

  await connection.execute(
    `INSERT IGNORE INTO platform_admin_ip_security_windows
      (ip_address, failed_attempts, window_started_at)
     VALUES (?, 0, NOW())`,
    [ipAddress],
  );

  const [rows] = await connection.execute(
    `SELECT
        failed_attempts,
        window_started_at,
        high_alert_sent,
        critical_alert_sent,
        NOW() AS database_now
     FROM platform_admin_ip_security_windows
     WHERE ip_address = ?
     FOR UPDATE`,
    [ipAddress],
  );

  const current = rows[0];

  if (!current) {
    throw new Error("IP security window row was not found after insert.");
  }

  const now = new Date(current.database_now);
  const windowStart = new Date(current.window_started_at);

  const expired =
    now.getTime() - windowStart.getTime() >=
    IP_FAILURE_WINDOW_MINUTES * 60 * 1000;

  const failedAttempts = expired ? 1 : Number(current.failed_attempts) + 1;

  let highAlert = false;
  let criticalAlert = false;

  if (expired) {
    await connection.execute(
      `UPDATE platform_admin_ip_security_windows
       SET failed_attempts = 1,
           window_started_at = NOW(),
           high_alert_sent = 0,
           critical_alert_sent = 0
       WHERE ip_address = ?`,
      [ipAddress],
    );
  } else {
    highAlert =
      failedAttempts >= IP_HIGH_THRESHOLD && !Boolean(current.high_alert_sent);

    criticalAlert =
      failedAttempts >= IP_CRITICAL_THRESHOLD &&
      !Boolean(current.critical_alert_sent);

    await connection.execute(
      `UPDATE platform_admin_ip_security_windows
       SET failed_attempts = ?,
           high_alert_sent = CASE
             WHEN ? = 1 THEN 1
             ELSE high_alert_sent
           END,
           critical_alert_sent = CASE
             WHEN ? = 1 THEN 1
             ELSE critical_alert_sent
           END
       WHERE ip_address = ?`,
      [failedAttempts, highAlert ? 1 : 0, criticalAlert ? 1 : 0, ipAddress],
    );
  }

  return {
    ipAddress,
    failedAttempts,
    highAlert,
    criticalAlert,
    windowMinutes: IP_FAILURE_WINDOW_MINUTES,
  };
}

// --------------------------------------------------
// IP SECURITY ALERT GENERATION
// --------------------------------------------------

async function recordIpSecurityAlerts(ipDetection, req) {
  if (ipDetection?.highAlert) {
    await safelyRecordSecurityEvent({
      eventKey: "AUTH_IP_BRUTE_FORCE_HIGH",
      severity: "HIGH",
      actorType: "UNKNOWN",
      actorId: null,
      description:
        "Repeated failed platform administrator login attempts were detected from a single IP address.",
      req,
      targetType: "ip_address",
      targetId: ipDetection.ipAddress,
      metadata: {
        failedAttempts: ipDetection.failedAttempts,
        threshold: IP_HIGH_THRESHOLD,
        windowMinutes: ipDetection.windowMinutes,
      },
    });
  }

  if (ipDetection?.criticalAlert) {
    await safelyRecordSecurityEvent({
      eventKey: "AUTH_IP_BRUTE_FORCE_CRITICAL",
      severity: "CRITICAL",
      actorType: "UNKNOWN",
      actorId: null,
      description:
        "A high-volume platform administrator login attack was detected from a single IP address.",
      req,
      targetType: "ip_address",
      targetId: ipDetection.ipAddress,
      metadata: {
        failedAttempts: ipDetection.failedAttempts,
        threshold: IP_CRITICAL_THRESHOLD,
        windowMinutes: ipDetection.windowMinutes,
      },
    });
  }
}

// --------------------------------------------------
// ADMIN LOGIN
// POST /api/platform-admin-auth/login
// --------------------------------------------------

router.post("/login", async (req, res) => {
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";

  const password = req.body?.password;

  if (
    !email ||
    email.length > 255 ||
    typeof password !== "string" ||
    !password ||
    password.length > 72
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid email and password.",
    });
  }

  if (!getAdminJwtSecret()) {
    console.error("ADMIN_JWT_SECRET or JWT_SECRET is not configured.");

    return res.status(500).json({
      success: false,
      message: "Platform admin authentication is not configured.",
    });
  }

  const ipAddress = getRequestIp(req);

  let connection = null;
  let transactionStarted = false;

  let admin = null;
  let token = null;
  let roles = [];
  let permissions = [];
  let failedAttempts = 0;

  try {
    connection = await pool.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    // Create a protection row even for unknown emails.
    await connection.execute(
      `INSERT IGNORE INTO platform_admin_login_protection
        (email_normalized, failed_attempts)
       VALUES (?, 0)`,
      [email],
    );

    const [protectionRows] = await connection.execute(
      `SELECT
          email_normalized,
          failed_attempts,
          window_started_at,
          locked_until,
          NOW() AS database_now
       FROM platform_admin_login_protection
       WHERE email_normalized = ?
       FOR UPDATE`,
      [email],
    );

    const protection = protectionRows[0];

    if (!protection) {
      throw new Error("Login protection row was not found after insert.");
    }

    const databaseNow = new Date(protection.database_now);

    // --------------------------------------------------
    // CHECK ACTIVE ACCOUNT LOCKOUT
    // --------------------------------------------------

    if (
      protection.locked_until &&
      new Date(protection.locked_until) > databaseNow
    ) {
      const lockedUntil = protection.locked_until;

      await recordLoginAttempt(connection, {
        email,
        ipAddress,
        success: false,
        failureReason: "ACCOUNT_LOCKED",
      });

      // Also count attempts made during account lockout.
      const ipDetection = await trackIpLoginFailure(connection, ipAddress);

      await connection.commit();
      transactionStarted = false;

      // Process IP alerts after committing the transaction.
      await recordIpSecurityAlerts(ipDetection, req);

      return res.status(429).json({
        success: false,
        code: "ADMIN_ACCOUNT_TEMPORARILY_LOCKED",
        message: "Unable to sign in right now. Try again later.",
        retryAfterSeconds: Math.max(
          1,
          Math.ceil(
            (new Date(lockedUntil).getTime() - databaseNow.getTime()) / 1000,
          ),
        ),
      });
    }

    // --------------------------------------------------
    // CLEAR EXPIRED ACCOUNT LOCKOUT
    // --------------------------------------------------

    if (
      protection.locked_until &&
      new Date(protection.locked_until) <= databaseNow
    ) {
      await connection.execute(
        `UPDATE platform_admin_login_protection
         SET failed_attempts = 0,
             window_started_at = NULL,
             locked_until = NULL
         WHERE email_normalized = ?`,
        [email],
      );

      protection.failed_attempts = 0;
      protection.window_started_at = null;
      protection.locked_until = null;
    }

    // --------------------------------------------------
    // FIND ADMIN
    // --------------------------------------------------

    const [adminRows] = await connection.execute(
      `SELECT id, name, email, password_hash, status, token_version
        FROM platform_admins
        WHERE email = ?
        LIMIT 1`,
      [email],
    );

    admin = adminRows[0] || null;

    const passwordMatches = admin
      ? await bcrypt.compare(password, admin.password_hash)
      : false;

    // --------------------------------------------------
    // FAILED LOGIN
    // --------------------------------------------------

    if (!admin || !passwordMatches || admin.status !== "ACTIVE") {
      const failureReason = !admin
        ? "UNKNOWN_EMAIL"
        : admin.status !== "ACTIVE"
          ? "INACTIVE_ACCOUNT"
          : "INVALID_PASSWORD";

      const previousWindow = protection.window_started_at
        ? new Date(protection.window_started_at)
        : null;

      const windowExpired =
        !previousWindow ||
        databaseNow.getTime() - previousWindow.getTime() >=
          FAILURE_WINDOW_MINUTES * 60 * 1000;

      failedAttempts = windowExpired
        ? 1
        : Number(protection.failed_attempts) + 1;

      const newWindowStart = windowExpired ? databaseNow : previousWindow;

      const shouldLock = failedAttempts >= FAILURE_THRESHOLD;

      await connection.execute(
        `UPDATE platform_admin_login_protection
         SET failed_attempts = ?,
             window_started_at = ?,
             locked_until = ${
               shouldLock
                 ? `DATE_ADD(NOW(), INTERVAL ${LOCKOUT_MINUTES} MINUTE)`
                 : "NULL"
             }
         WHERE email_normalized = ?`,
        [failedAttempts, newWindowStart, email],
      );

      await recordLoginAttempt(connection, {
        adminId: admin?.id ?? null,
        email,
        ipAddress,
        success: false,
        failureReason,
      });

      const ipDetection = await trackIpLoginFailure(connection, ipAddress);

      await connection.commit();
      transactionStarted = false;

      // Account-based lockout alert.
      if (shouldLock) {
        await safelyRecordSecurityEvent({
          eventKey: "AUTH_BRUTE_FORCE_LOCKOUT",
          severity: "HIGH",
          actorType: "UNKNOWN",
          actorId: null,
          description:
            "A platform administrator login identity was temporarily locked after repeated failed login attempts.",
          req,
          targetType: "platform_admin_login",
          targetId: email,
          metadata: {
            failedAttempts,
            failureWindowMinutes: FAILURE_WINDOW_MINUTES,
            lockoutMinutes: LOCKOUT_MINUTES,
            ipAddress,
          },
        });
      }

      // IP-based HIGH and CRITICAL alerts.
      await recordIpSecurityAlerts(ipDetection, req);

      return res.status(shouldLock ? 429 : 401).json({
        success: false,
        code: shouldLock
          ? "ADMIN_ACCOUNT_TEMPORARILY_LOCKED"
          : "INVALID_ADMIN_CREDENTIALS",
        message: shouldLock
          ? "Unable to sign in right now. Try again later."
          : "Invalid credentials or inactive platform admin account.",
        ...(shouldLock
          ? {
              retryAfterSeconds: LOCKOUT_MINUTES * 60,
            }
          : {}),
      });
    }

    // --------------------------------------------------
    // LOAD ROLES AND PERMISSIONS
    // --------------------------------------------------

    const [roleRows] = await connection.execute(
      `SELECT r.role_key, p.permission_key
       FROM platform_admin_role_assignments a
       JOIN admin_roles r ON r.id = a.role_id
       LEFT JOIN admin_role_permissions rp ON rp.role_id = r.id
       LEFT JOIN admin_permissions p ON p.id = rp.permission_id
       WHERE a.platform_admin_id = ?`,
      [admin.id],
    );

    roles = [...new Set(roleRows.map((row) => row.role_key))];

    permissions = [
      ...new Set(roleRows.map((row) => row.permission_key).filter(Boolean)),
    ];

    if (!roles.length) {
      await connection.commit();
      transactionStarted = false;

      return res.status(403).json({
        success: false,
        message: "No platform admin role is assigned. Contact a Super Admin.",
      });
    }

    // --------------------------------------------------
    // SUCCESSFUL LOGIN
    // --------------------------------------------------

    // Reset account-based lockout state.
    await connection.execute(
      `UPDATE platform_admin_login_protection
       SET failed_attempts = 0,
           window_started_at = NULL,
           locked_until = NULL
       WHERE email_normalized = ?`,
      [email],
    );

    await recordLoginAttempt(connection, {
      adminId: admin.id,
      email,
      ipAddress,
      success: true,
    });

    await connection.execute(
      `UPDATE platform_admins
       SET last_login_at = NOW()
       WHERE id = ?`,
      [admin.id],
    );

    token = createAdminToken(Number(admin.id), Number(admin.token_version));

    await connection.commit();
    transactionStarted = false;
  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("[LOGIN ROLLBACK FAILED]", rollbackError.message);
      }
    }

    console.error("Platform admin login error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to sign in to the platform admin panel.",
    });
  } finally {
    connection?.release();
  }

  // --------------------------------------------------
  // SUCCESSFUL LOGIN AUDIT
  // --------------------------------------------------

  try {
    await writeAdminAuditLog({
      adminId: admin.id,
      actionKey: "auth.login.success",
      targetType: "platform_admin",
      targetId: admin.id,
      req,
    });
  } catch (error) {
    console.error("[ADMIN LOGIN AUDIT FAILED]", error.message);
  }

  // --------------------------------------------------
  // SUCCESSFUL LOGIN SECURITY EVENT
  // --------------------------------------------------

  await safelyRecordSecurityEvent({
    eventKey: "AUTH_LOGIN_SUCCESS",
    severity: "LOW",
    actorType: "PLATFORM_ADMIN",
    actorId: Number(admin.id),
    description: "A platform administrator successfully signed in.",
    req,
    targetType: "platform_admin",
    targetId: admin.id,
    metadata: {
      roles,
    },
  });

  return res.json({
    success: true,
    token,
    admin: {
      id: Number(admin.id),
      name: admin.name,
      email: admin.email,
      roles,
      permissions,
    },
  });
});

// --------------------------------------------------
// GET CURRENT PLATFORM ADMIN
// GET /api/platform-admin-auth/me
// --------------------------------------------------

router.get("/me", requirePlatformAdmin, (req, res) => {
  return res.json({
    success: true,
    admin: req.platformAdmin,
  });
});

module.exports = router;
