const { rateLimit } = require("express-rate-limit");
const pool = require("../config/db");
const { recordSecurityEvent } = require("../services/securityEventService");

// Create a consistent UTC aggregation window.
function getWindowStart(windowMs) {
  const timestamp = Math.floor(Date.now() / windowMs) * windowMs;

  return new Date(timestamp).toISOString().slice(0, 19).replace("T", " ");
}

// Persist blocked requests and create one security event per window.
async function recordRateLimitBlock({
  req,
  limiterKey,
  windowMs,
  severity,
  description,
}) {
  const ipAddress = req.ip ? String(req.ip).slice(0, 45) : "unknown";

  const windowStartedAt = getWindowStart(windowMs);

  const [result] = await pool.execute(
    `INSERT INTO security_rate_limit_windows
      (
        limiter_key,
        ip_address,
        window_started_at,
        last_seen_at,
        blocked_requests
      )
     VALUES (?, ?, ?, NOW(), 1)
     ON DUPLICATE KEY UPDATE
       blocked_requests = blocked_requests + 1,
       last_seen_at = NOW()`,
    [limiterKey, ipAddress, windowStartedAt],
  );
  console.log("[RATE LIMIT DB RESULT]", {
    limiterKey,
    affectedRows: result.affectedRows,
    ipAddress,
    windowStartedAt,
  });

  // MySQL affectedRows:
  // 1 = newly inserted row
  // 2 = existing row updated
  if (result.affectedRows !== 1) {
    return;
  }

  try {
    const event = await recordSecurityEvent({
      eventKey: limiterKey,
      severity,
      actorType: "UNKNOWN",
      actorId: null,
      description,
      req,
      targetType: "ip_address",
      targetId: ipAddress,
      metadata: {
        limiterKey,
        ipAddress,
        aggregationWindowMs: windowMs,
        blockedRequests: 1,
      },
    });

    await pool.execute(
      `UPDATE security_rate_limit_windows
       SET security_event_id = ?
       WHERE limiter_key = ?
         AND ip_address = ?
         AND window_started_at = ?`,
      [event.securityEventId, limiterKey, ipAddress, windowStartedAt],
    );
  } catch (error) {
    console.error(
      `[RATE LIMIT SECURITY EVENT FAILED] ${limiterKey}:`,
      error.message,
    );
  }
}

// Custom handler shared by all limiters.
function createRateLimitHandler({
  limiterKey,
  windowMs,
  severity,
  description,
  code,
  message,
}) {
  return async (req, res) => {
    const resetTime = req.rateLimit?.resetTime
      ? new Date(req.rateLimit.resetTime).getTime()
      : Date.now() + windowMs;

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((resetTime - Date.now()) / 1000),
    );
    console.log("[RATE LIMIT TRIGGERED]", {
      limiterKey,
      ip: req.ip,
      path: req.originalUrl,
    });
    // Monitoring failure must never bypass rate limiting.
    try {
      await recordRateLimitBlock({
        req,
        limiterKey,
        windowMs,
        severity,
        description,
      });
    } catch (error) {
      console.error(
        `[RATE LIMIT RECORDING ERROR] ${limiterKey}:`,
        error.message,
      );
    }

    res.setHeader("Retry-After", String(retryAfterSeconds));

    return res.status(429).json({
      success: false,
      code,
      message,
      retryAfterSeconds,
    });
  };
}

// General API protection
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  handler: createRateLimitHandler({
    limiterKey: "API_RATE_LIMIT_EXCEEDED",
    windowMs: 60 * 1000,
    severity: "MEDIUM",
    description:
      "Excessive API requests were blocked by the general API rate limiter.",
    code: "API_RATE_LIMIT_EXCEEDED",
    message: "Too many requests. Please try again shortly.",
  }),

  skip: (req) => req.path === "/health" || req.path.startsWith("/webhooks"),
});

// Public invoice links: enough for a customer, too few to guess codes.
const shareLinkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  handler: createRateLimitHandler({
    limiterKey: "SHARE_LINK_RATE_LIMIT_EXCEEDED",
    windowMs: 15 * 60 * 1000,
    severity: "MEDIUM",
    description: "Too many invoice link openings from one address were blocked.",
    code: "SHARE_LINK_RATE_LIMIT_EXCEEDED",
    message: "Too many requests. Please try again later.",
  }),
});

// Business login
const businessLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,

  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,

  handler: createRateLimitHandler({
    limiterKey: "BUSINESS_LOGIN_RATE_LIMIT_EXCEEDED",
    windowMs: 15 * 60 * 1000,
    severity: "MEDIUM",
    description: "Excessive business login attempts were blocked.",
    code: "LOGIN_RATE_LIMIT_EXCEEDED",
    message: "Too many login attempts. Please try again later.",
  }),
});

// Google authentication
const googleAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,

  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,

  handler: createRateLimitHandler({
    limiterKey: "GOOGLE_AUTH_RATE_LIMIT_EXCEEDED",
    windowMs: 15 * 60 * 1000,
    severity: "MEDIUM",
    description: "Excessive Google authentication attempts were blocked.",
    code: "GOOGLE_AUTH_RATE_LIMIT_EXCEEDED",
    message: "Too many Google sign-in attempts. Please try again later.",
  }),
});

// Business registration
const businessRegistrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  handler: createRateLimitHandler({
    limiterKey: "BUSINESS_REGISTRATION_RATE_LIMIT_EXCEEDED",
    windowMs: 60 * 60 * 1000,
    severity: "LOW",
    description: "Excessive business registration requests were blocked.",
    code: "REGISTRATION_RATE_LIMIT_EXCEEDED",
    message: "Too many registration attempts. Please try again later.",
  }),
});

// Platform Admin login
const platformAdminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,

  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,

  handler: createRateLimitHandler({
    limiterKey: "ADMIN_LOGIN_RATE_LIMIT_EXCEEDED",
    windowMs: 15 * 60 * 1000,
    severity: "HIGH",
    description:
      "Excessive platform administrator login requests were blocked by the rate limiter.",
    code: "ADMIN_LOGIN_RATE_LIMIT_EXCEEDED",
    message: "Too many login attempts. Please try again later.",
  }),
});

module.exports = {
  apiLimiter,
  shareLinkLimiter,
  businessLoginLimiter,
  googleAuthLimiter,
  businessRegistrationLimiter,
  platformAdminLoginLimiter,
};
