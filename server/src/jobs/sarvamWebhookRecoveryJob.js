const pool = require("../config/db");

const {
  processPendingSarvamEvents,
} = require("../services/sarvamWebhookProcessor");

const RECOVERY_INTERVAL_MS = 30 * 1000;
const BATCH_SIZE = 50;
const PROCESSING_LEASE_MINUTES = 2;

let recoveryTimer = null;
let isRunning = false;

async function recoverPendingSarvamEvents() {
  if (isRunning) {
    return;
  }

  isRunning = true;

  try {
    // Select eligible events without depending on payload metadata.
    //
    // PENDING:
    //   Retry time has arrived, or no retry time is set.
    //
    // PROCESSING:
    //   Previous worker's processing lease has expired.
    //
    // PROCESSED and DEAD_LETTER are excluded.
    const [rows] = await pool.execute(
      `SELECT
         w.attempt_id,
         MIN(w.id) AS first_event_id
       FROM sarvam_webhook_events w
       WHERE w.processed_at IS NULL
         AND w.attempt_id IS NOT NULL
         AND w.attempt_id <> ''
         AND (
           (
             w.processing_status = 'PENDING'
             AND (
               w.next_retry_at IS NULL
               OR w.next_retry_at <= CURRENT_TIMESTAMP
             )
           )
           OR
           (
             w.processing_status = 'PROCESSING'
             AND (
  w.processing_started_at IS NULL
  OR w.processing_started_at <=
    DATE_SUB(
      CURRENT_TIMESTAMP,
      INTERVAL ${PROCESSING_LEASE_MINUTES} MINUTE
    )
)
           )
         )
       GROUP BY w.attempt_id
       ORDER BY first_event_id ASC
       LIMIT ${BATCH_SIZE}`,
    );

    if (rows.length === 0) {
      console.log("[SARVAM RECOVERY] No eligible events.");
      return;
    }

    console.log(`[SARVAM RECOVERY] Found ${rows.length} eligible attempt(s).`);

    let processedEvents = 0;
    let matchedAttempts = 0;

    for (const row of rows) {
      try {
        const result = await processPendingSarvamEvents(row.attempt_id);

        processedEvents += result.processed || 0;

        if (result.matched) {
          matchedAttempts += 1;
        }

        console.log("[SARVAM RECOVERY] Attempt result:", {
          attemptId: row.attempt_id,
          matched: result.matched,
          processed: result.processed,
        });
      } catch (error) {
        console.error(
          `[SARVAM RECOVERY] Failed for ${row.attempt_id}:`,
          error.message,
        );
      }
    }

    console.log("[SARVAM RECOVERY] Cycle completed:", {
      attemptsChecked: rows.length,
      matchedAttempts,
      processedEvents,
    });
  } catch (error) {
    console.error("[SARVAM RECOVERY] Job failed:", error.message);
  } finally {
    isRunning = false;
  }
}

function startSarvamWebhookRecoveryJob() {
  if (recoveryTimer) {
    console.log("[SARVAM RECOVERY] Job already running.");
    return;
  }

  console.log(
    "[SARVAM RECOVERY] Background recovery started. Interval: 30 seconds.",
  );

  // Recover eligible events immediately on startup.
  recoverPendingSarvamEvents();

  recoveryTimer = setInterval(recoverPendingSarvamEvents, RECOVERY_INTERVAL_MS);
}

module.exports = {
  startSarvamWebhookRecoveryJob,
  recoverPendingSarvamEvents,
};
