
const pool = require("../config/db");
const { getIndiaDay } = require("../utils/indiaTime");

const DAILY_LIMIT = 100;
const MAX_RETRIES = 5;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableDatabaseError(error) {
  return (
    error?.code === "ER_LOCK_DEADLOCK" ||
    error?.errno === 1213 ||
    error?.code === "ER_LOCK_WAIT_TIMEOUT" ||
    error?.errno === 1205
  );
}

/** Count one AI request. The limit resets at midnight in India. */
async function consumeDailyGeminiQuota(businessId, limit = DAILY_LIMIT) {
  if (!/^[1-9]\d*$/.test(String(businessId ?? ""))) {
    throw new Error("Invalid business ID for daily AI quota.");
  }

  // Use the same day throughout, even if it changes during the request.
  const today = getIndiaDay();

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    let connection;

    try {
      connection = await pool.getConnection();

      await connection.beginTransaction();

      await connection.execute(
        `INSERT IGNORE INTO analytics_ai_daily_quotas
           (business_id, usage_date, request_count)
         VALUES (?, ?, 0)`,
        [businessId, today]
      );

      const [rows] = await connection.execute(
        `SELECT request_count
         FROM analytics_ai_daily_quotas
         WHERE business_id = ?
           AND usage_date = ?
         FOR UPDATE`,
        [businessId, today]
      );

      if (!rows.length) {
        throw new Error("Daily AI quota row could not be found.");
      }

      const used = Number(rows[0].request_count);

      if (!Number.isInteger(used) || used < 0) {
        throw new Error("Invalid daily AI quota counter.");
      }

      if (used >= limit) {
        await connection.commit();

        return {
          allowed: false,
          limit,
          used,
          remaining: 0,
        };
      }

      await connection.execute(
        `UPDATE analytics_ai_daily_quotas
         SET request_count = request_count + 1
         WHERE business_id = ?
           AND usage_date = ?`,
        [businessId, today]
      );

      await connection.commit();

      const newUsed = used + 1;

      return {
        allowed: true,
        limit,
        used: newUsed,
        remaining: limit - newUsed,
      };
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error(
            "Daily AI quota rollback failed:",
            rollbackError
          );
        }
      }

      if (
        isRetryableDatabaseError(error) &&
        attempt < MAX_RETRIES
      ) {
        const delay = 50 * attempt + Math.floor(Math.random() * 50);

        await sleep(delay);
        continue;
      }

      throw error;
    } finally {
      if (connection) {
        connection.release();
      }
    }
  }

  throw new Error("Daily AI quota retry limit exceeded.");
}

module.exports = {
  consumeDailyGeminiQuota,
  DAILY_LIMIT,
};
