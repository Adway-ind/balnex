const express = require("express");
const crypto = require("crypto");
const pool = require("../config/db");

const {
  processPendingSarvamEvents,
} = require("../services/sarvamWebhookProcessor");

const router = express.Router();

const VALID_STATUSES = ["connected", "no_answer", "busy", "failed"];

const MAX_UNSIGNED_BIGINT = 18446744073709551615n;

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  const first = Buffer.from(a);
  const second = Buffer.from(b);

  return (
    first.length === second.length && crypto.timingSafeEqual(first, second)
  );
}

function isValidMetadata(metadata) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return false;
  }

  const callLogId = metadata.call_log_id;

  if (
    metadata.source !== "balnex" ||
    typeof callLogId !== "string" ||
    !/^[1-9]\d{0,19}$/.test(callLogId)
  ) {
    return false;
  }

  try {
    return BigInt(callLogId) <= MAX_UNSIGNED_BIGINT;
  } catch {
    return false;
  }
}

// Remove the authentication token before storing the webhook payload.

function sanitizeWebhookPayload(body) {
  const sanitized = JSON.parse(JSON.stringify(body));

  const webhookConfig = sanitized.webhook_config;

  if (
    webhookConfig &&
    typeof webhookConfig === "object" &&
    !Array.isArray(webhookConfig) &&
    typeof webhookConfig.url === "string"
  ) {
    const originalUrl = webhookConfig.url;

    try {
      const parsedUrl = new URL(originalUrl);
      parsedUrl.searchParams.delete("token");

      webhookConfig.url = parsedUrl.toString();
    } catch {
      if (/[?&]token=/i.test(originalUrl)) {
        webhookConfig.url = "[REDACTED]";
      }
    }
  }

  return sanitized;
}

router.post("/sarvam", async (req, res) => {
  try {
    // 1. Authenticate the webhook.
    const expectedSecret = process.env.SARVAM_WEBHOOK_SECRET;
    const receivedSecret = req.query.token;

    if (
      !expectedSecret ||
      !receivedSecret ||
      !safeEqual(expectedSecret, receivedSecret)
    ) {
      return res.status(401).json({
        success: false,
        message: "Webhook authentication failed.",
      });
    }

    // 2. Validate the incoming payload.
    const body = req.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Sarvam webhook payload.",
      });
    }

    const { attempt_id, status } = body;

    if (
      typeof attempt_id !== "string" ||
      !attempt_id.trim() ||
      !VALID_STATUSES.includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid Sarvam webhook payload.",
      });
    }

    const metadata = body.webhook_config?.metadata;

    if (metadata !== undefined && !isValidMetadata(metadata)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Sarvam webhook metadata.",
      });
    }

    const normalizedAttemptId = attempt_id.trim();

    // 3. Sanitize and store the webhook before reconciliation.
    const sanitizedPayload = sanitizeWebhookPayload(body);

    await pool.execute(
      `INSERT INTO sarvam_webhook_events
        (attempt_id, payload)
       VALUES (?, ?)`,
      [normalizedAttemptId, JSON.stringify(sanitizedPayload)],
    );

    // 4. Reconcile immediately when the matching call log exists.
    const reconciliation =
      await processPendingSarvamEvents(normalizedAttemptId);

    return res.status(200).json({
      success: true,
      message: reconciliation.matched
        ? "Webhook received and reconciled successfully."
        : "Webhook received and queued for reconciliation.",
    });
  } catch (error) {
    console.error("Sarvam webhook error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to process Sarvam webhook.",
    });
  }
});

module.exports = router;
