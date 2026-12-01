const pool = require("../config/db");

const { retryDeadlock } = require("../utils/retryDeadlock");

// Fixed UTC-aligned one-minute window. Keep these values in sync with
// the operational limits documented in the package README.
const WINDOW_MS = 60 * 1000;
const USER_LIMIT = 10;
const BUSINESS_LIMIT = 30;

function isPositiveIntegerId(value) {
  return /^[1-9]\d*$/.test(String(value ?? ""));
}

// Count this question, then return the user's and shop's totals.
async function countQuestion({ businessId, userId, windowStart }) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // The unique key (scope_type, scope_id, window_start_epoch) makes
    // concurrent increments atomic for each business and user window.
    await connection.execute(
      `INSERT INTO analytics_ai_rate_limit_windows
        (scope_type, scope_id, window_start_epoch, request_count)
       VALUES
        ('BUSINESS', ?, ?, 1),
        ('USER', ?, ?, 1)
       ON DUPLICATE KEY UPDATE
        request_count = request_count + 1`,
      [businessId, windowStart, userId, windowStart],
    );

    // The insert has already locked these two rows. Another lock here would
    // also block other shops, which can cause deadlocks.
    const [rows] = await connection.execute(
      `SELECT scope_type, request_count
         FROM analytics_ai_rate_limit_windows
        WHERE window_start_epoch = ?
          AND (
            (scope_type = 'BUSINESS' AND scope_id = ?)
            OR
            (scope_type = 'USER' AND scope_id = ?)
          )`,
      [windowStart, businessId, userId],
    );

    await connection.commit();
    return rows;
  } catch (error) {
    await connection.rollback().catch((rollbackError) => {
      console.error(
        "Analytics AI rate-limit rollback failed:",
        rollbackError.message,
      );
    });
    throw error;
  } finally {
    connection.release();
  }
}

async function analyticsChatRateLimiter(req, res, next) {
  const businessId = req.user?.businessId;
  const userId = req.user?.userId;

  // This middleware must run after requireAuth.
  if (!isPositiveIntegerId(businessId) || !isPositiveIntegerId(userId)) {
    return res.status(401).json({
      success: false,
      code: "ANALYTICS_AI_IDENTITY_REQUIRED",
      message: "Unable to verify your account identity.",
    });
  }

  const now = Date.now();
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((windowStart + WINDOW_MS - now) / 1000),
  );

  try {
    const rows = await retryDeadlock(() =>
      countQuestion({ businessId, userId, windowStart }),
    );

    const userCounter = rows.find((row) => row.scope_type === "USER");
    const businessCounter = rows.find((row) => row.scope_type === "BUSINESS");

    if (!userCounter || !businessCounter) {
      throw new Error("AI rate-limit counters were not created.");
    }

    const userCount = Number(userCounter.request_count);
    const businessCount = Number(businessCounter.request_count);

    let exceededScope = null;
    if (userCount > USER_LIMIT) {
      exceededScope = "USER";
    } else if (businessCount > BUSINESS_LIMIT) {
      exceededScope = "BUSINESS";
    }

    if (exceededScope) {
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        code: "ANALYTICS_AI_RATE_LIMIT_EXCEEDED",
        message:
          exceededScope === "USER"
            ? "You have reached your AI request limit. Please try again shortly."
            : "Your business has reached its AI request limit. Please try again shortly.",
        scope: exceededScope,
        retryAfterSeconds,
      });
    }

    return next();
  } catch (error) {
    // Fail closed: do not call Gemini if request protection is unavailable.
    console.error("Analytics AI rate limiter failed:", error.message);
    return res.status(503).json({
      success: false,
      code: "ANALYTICS_AI_RATE_LIMIT_UNAVAILABLE",
      message:
        "AI request protection is temporarily unavailable. Please try again shortly.",
    });
  }
}

module.exports = { analyticsChatRateLimiter };
