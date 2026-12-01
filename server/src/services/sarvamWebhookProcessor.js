const pool = require("../config/db");

const STATUS_MAP = {
  connected: "COMPLETED",
  no_answer: "NO_ANSWER",
  busy: "BUSY",
  failed: "FAILED",
};

const FINAL_STATUSES = ["COMPLETED", "NO_ANSWER", "BUSY", "FAILED"];

const MAX_UNSIGNED_BIGINT = 18446744073709551615n;

const MAX_RETRIES = 5;
const RETRY_DELAYS_SECONDS = [30, 60, 120, 240];
const UNMATCHED_RETRY_SECONDS = 60;
const PROCESSING_LEASE_MINUTES = 2;
const EVENT_BATCH_SIZE = 100;

function parseWebhookPayload(payload, eventId) {
  let body;

  try {
    body = typeof payload === "string" ? JSON.parse(payload) : payload;
  } catch {
    throw new Error(`Invalid JSON in Sarvam webhook event ${eventId}`);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error(`Invalid webhook body in event ${eventId}`);
  }

  return body;
}

function getValidMetadataCallLogId(body) {
  const metadata = body?.webhook_config?.metadata;

  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    metadata.source !== "balnex" ||
    typeof metadata.call_log_id !== "string" ||
    !/^[1-9]\d{0,19}$/.test(metadata.call_log_id)
  ) {
    return null;
  }

  try {
    if (BigInt(metadata.call_log_id) > MAX_UNSIGNED_BIGINT) {
      return null;
    }
  } catch {
    return null;
  }

  return metadata.call_log_id;
}

// Claim an eligible event atomically.
// A stale PROCESSING event can be reclaimed after a backend crash.
async function claimSarvamEvent(eventId) {
  const [result] = await pool.execute(
    `UPDATE sarvam_webhook_events
     SET processing_status = 'PROCESSING',
         processing_started_at = CURRENT_TIMESTAMP
     WHERE id = ?
       AND processed_at IS NULL
       AND (
         (
           processing_status = 'PENDING'
           AND (
             next_retry_at IS NULL
             OR next_retry_at <= CURRENT_TIMESTAMP
           )
         )
         OR (
           processing_status = 'PROCESSING'
           AND (
             processing_started_at IS NULL
             OR processing_started_at <=
               DATE_SUB(
                 CURRENT_TIMESTAMP,
                 INTERVAL ${PROCESSING_LEASE_MINUTES} MINUTE
               )
           )
         )
       )`,
    [eventId],
  );

  return result.affectedRows === 1;
}

// An unmatched event is not a processing failure.
// Keep it pending without consuming a retry attempt.
async function releaseUnmatchedEvent(connection, eventId) {
  await connection.execute(
    `UPDATE sarvam_webhook_events
     SET processing_status = 'PENDING',
         processing_started_at = NULL,
         next_retry_at = DATE_ADD(
           CURRENT_TIMESTAMP,
           INTERVAL ${UNMATCHED_RETRY_SECONDS} SECOND
         ),
         last_error = 'Awaiting matching call log'
     WHERE id = ?
       AND processing_status = 'PROCESSING'
       AND processed_at IS NULL`,
    [eventId],
  );
}

// Record a genuine processing failure.
// The fifth failure moves the event to DEAD_LETTER.
async function scheduleSarvamEventRetry(eventId, error) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `SELECT retry_count
       FROM sarvam_webhook_events
       WHERE id = ?
         AND processing_status = 'PROCESSING'
         AND processed_at IS NULL
       FOR UPDATE`,
      [eventId],
    );

    if (rows.length === 0) {
      await connection.commit();
      return;
    }

    const nextRetryCount = Number(rows[0].retry_count) + 1;
    const isDeadLetter = nextRetryCount >= MAX_RETRIES;

    const delaySeconds =
      RETRY_DELAYS_SECONDS[
        Math.min(nextRetryCount - 1, RETRY_DELAYS_SECONDS.length - 1)
      ];

    const safeError = String(
      error?.message || "Unknown processing error",
    ).slice(0, 4000);

    await connection.execute(
      `UPDATE sarvam_webhook_events
       SET retry_count = ?,
           processing_status = ?,
           processing_started_at = NULL,
           next_retry_at = CASE
             WHEN ? = 1 THEN NULL
             ELSE DATE_ADD(
               CURRENT_TIMESTAMP,
               INTERVAL ${delaySeconds} SECOND
             )
           END,
           last_error = ?
       WHERE id = ?
         AND processing_status = 'PROCESSING'`,
      [
        nextRetryCount,
        isDeadLetter ? "DEAD_LETTER" : "PENDING",
        isDeadLetter ? 1 : 0,
        safeError,
        eventId,
      ],
    );

    await connection.commit();

    if (isDeadLetter) {
      console.error(
        `[SARVAM WEBHOOK] Event ${eventId} moved to DEAD_LETTER after ${nextRetryCount} failures.`,
      );
    } else {
      console.warn(
        `[SARVAM WEBHOOK] Event ${eventId} scheduled for retry ${nextRetryCount}/${MAX_RETRIES}.`,
      );
    }
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// Process exactly one claimed event in its own transaction.
async function processClaimedSarvamEvent(eventId, attemptId) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. Lock the claimed event.
    const [eventRows] = await connection.execute(
      `SELECT id, attempt_id, payload, processing_status
       FROM sarvam_webhook_events
       WHERE id = ?
         AND processing_status = 'PROCESSING'
         AND processed_at IS NULL
       FOR UPDATE`,
      [eventId],
    );

    if (eventRows.length === 0) {
      await connection.commit();
      return { matched: false, processed: 0 };
    }

    const event = eventRows[0];

    if (event.attempt_id !== attemptId) {
      throw new Error(`Attempt ID mismatch in event ${eventId}`);
    }

    const body = parseWebhookPayload(event.payload, eventId);

    if (
      typeof body.attempt_id !== "string" ||
      body.attempt_id.trim() !== attemptId
    ) {
      throw new Error(`Payload attempt ID mismatch in event ${eventId}`);
    }

    const newStatus = STATUS_MAP[body.status];

    if (!newStatus) {
      throw new Error(`Invalid Sarvam webhook status in event ${eventId}`);
    }

    // 2. Try primary provider attempt-ID matching.
    const [logs] = await connection.execute(
      `SELECT
         CAST(id AS CHAR) AS id,
         call_status,
         usage_state,
         sarvam_attempt_id
       FROM ai_call_logs
       WHERE sarvam_attempt_id = ?
       LIMIT 1
       FOR UPDATE`,
      [attemptId],
    );

    let log = logs[0] || null;
    const needsMetadataFallback = !log;

    // 3. Metadata fallback for an event whose attempt ID
    // has not yet been associated with a call log.
    if (needsMetadataFallback) {
      const metadata = body?.webhook_config?.metadata;

      if (metadata === undefined) {
        await releaseUnmatchedEvent(connection, eventId);
        await connection.commit();

        return { matched: false, processed: 0 };
      }

      const callLogId = getValidMetadataCallLogId(body);

      if (!callLogId) {
        throw new Error(`Invalid Balnex metadata in event ${eventId}`);
      }

      const [fallbackLogs] = await connection.execute(
        `SELECT
           CAST(id AS CHAR) AS id,
           call_status,
           usage_state,
           sarvam_attempt_id
         FROM ai_call_logs
         WHERE id = ?
         LIMIT 1
         FOR UPDATE`,
        [callLogId],
      );

      if (fallbackLogs.length === 0) {
        await releaseUnmatchedEvent(connection, eventId);
        await connection.commit();

        return { matched: false, processed: 0 };
      }

      log = fallbackLogs[0];

      if (
        !["QUEUED", "INITIATED", "CONNECTED"].includes(log.call_status) ||
        !["RESERVED", "ACCEPTED", "UNCERTAIN"].includes(log.usage_state) ||
        log.sarvam_attempt_id !== null
      ) {
        throw new Error(
          `Call log ${log.id} is not eligible for metadata reconciliation`,
        );
      }
    }

    // 4. If metadata exists, it must identify this exact call log.
    const metadata = body?.webhook_config?.metadata;

    if (metadata !== undefined) {
      const metadataCallLogId = getValidMetadataCallLogId(body);

      if (!metadataCallLogId || metadataCallLogId !== String(log.id)) {
        throw new Error(`Call log metadata mismatch in event ${eventId}`);
      }
    }

    // 5. Associate the provider attempt ID when using fallback.
    if (needsMetadataFallback) {
      const [associationResult] = await connection.execute(
        `UPDATE ai_call_logs
         SET sarvam_attempt_id = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?
           AND sarvam_attempt_id IS NULL
           AND call_status IN ('QUEUED', 'INITIATED', 'CONNECTED')
           AND usage_state IN ('RESERVED', 'ACCEPTED', 'UNCERTAIN')`,
        [attemptId, log.id],
      );

      if (associationResult.affectedRows !== 1) {
        throw new Error(
          `Could not associate attempt ID with call log ${log.id}`,
        );
      }
    }

    // 6. Finalize usage atomically with webhook reconciliation.
    if (["RESERVED", "UNCERTAIN"].includes(log.usage_state)) {
      const [usageResult] = await connection.execute(
        `UPDATE ai_call_logs
         SET usage_state = 'ACCEPTED',
             is_billable = CASE
               WHEN usage_type = 'PAYG' THEN 1
               ELSE 0
             END,
             usage_recorded_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?
            AND call_status IN ('QUEUED', 'INITIATED', 'CONNECTED')`,
        [log.id],
      );

      if (usageResult.affectedRows !== 1) {
        throw new Error(`Could not finalize usage for call log ${log.id}`);
      }

      log.usage_state = "ACCEPTED";
    } else if (log.usage_state !== "ACCEPTED") {
      throw new Error(
        `Call log ${log.id} has invalid usage state ${log.usage_state}`,
      );
    }

    // 7. Extract provider result fields.
    const variables =
      body.final_agent_variables &&
      typeof body.final_agent_variables === "object" &&
      !Array.isArray(body.final_agent_variables)
        ? body.final_agent_variables
        : {};

    const duration =
      typeof body.duration === "number" &&
      Number.isFinite(body.duration) &&
      body.duration >= 0
        ? Math.ceil(body.duration)
        : null;

    const transcript = Array.isArray(body.interaction_transcript)
      ? JSON.stringify(body.interaction_transcript)
      : null;

    const rawPromisedDate = variables.promised_payment_date;
    let promisedDate = null;

    if (
      typeof rawPromisedDate === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(rawPromisedDate)
    ) {
      const parsedDate = new Date(`${rawPromisedDate}T00:00:00.000Z`);

      if (
        !Number.isNaN(parsedDate.getTime()) &&
        parsedDate.toISOString().slice(0, 10) === rawPromisedDate
      ) {
        promisedDate = rawPromisedDate;
      }
    }

    // 8. Preserve first-final-event-wins.
    if (!FINAL_STATUSES.includes(log.call_status)) {
      const [updateResult] = await connection.execute(
        `UPDATE ai_call_logs
         SET call_status = ?,
             call_duration_seconds = COALESCE(?, call_duration_seconds),
             transcript = COALESCE(?, transcript),
             customer_response = COALESCE(?, customer_response),
             promised_payment_date = COALESCE(?, promised_payment_date),
             error_message = COALESCE(?, error_message),
             completed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?
           AND call_status IN ('QUEUED', 'INITIATED', 'CONNECTED')`,
        [
          newStatus,
          duration,
          transcript,
          variables.call_outcome
            ? String(variables.call_outcome).slice(0, 100)
            : null,
          promisedDate,
          body.failure_reason
            ? String(body.failure_reason).slice(0, 5000)
            : null,
          log.id,
        ],
      );

      if (updateResult.affectedRows !== 1) {
        throw new Error(`Call log ${log.id} was not updated`);
      }
    }

    // 9. Mark this individual event processed.
    await connection.execute(
      `UPDATE sarvam_webhook_events
       SET processing_status = 'PROCESSED',
           processed_at = CURRENT_TIMESTAMP,
           processing_started_at = NULL,
           next_retry_at = NULL,
           last_error = NULL
       WHERE id = ?
         AND processing_status = 'PROCESSING'
         AND processed_at IS NULL`,
      [eventId],
    );

    await connection.commit();

    return { matched: true, processed: 1 };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// Public processor entry point.
// It can be called by the webhook receiver or recovery job.
async function processPendingSarvamEvents(attemptId) {
  if (typeof attemptId !== "string" || !attemptId.trim()) {
    throw new Error("A valid Sarvam attempt ID is required");
  }

  const normalizedAttemptId = attemptId.trim();

  const [events] = await pool.execute(
    `SELECT id
     FROM sarvam_webhook_events
     WHERE attempt_id = ?
       AND processed_at IS NULL
       AND processing_status IN ('PENDING', 'PROCESSING')
     ORDER BY id ASC
     LIMIT ${EVENT_BATCH_SIZE}`,
    [normalizedAttemptId],
  );

  let matched = false;
  let processed = 0;

  for (const event of events) {
    try {
      const claimed = await claimSarvamEvent(event.id);

      if (!claimed) {
        continue;
      }

      const result = await processClaimedSarvamEvent(
        event.id,
        normalizedAttemptId,
      );

      if (result.matched) {
        matched = true;
        processed += result.processed;
      }
    } catch (error) {
      console.error(
        `[SARVAM WEBHOOK] Event ${event.id} processing failed:`,
        error.message,
      );

      try {
        await scheduleSarvamEventRetry(event.id, error);
      } catch (retryError) {
        console.error(
          `[SARVAM WEBHOOK] Could not schedule retry for event ${event.id}:`,
          retryError.message,
        );

        throw retryError;
      }
    }
  }

  return { matched, processed };
}

module.exports = {
  processPendingSarvamEvents,
};
