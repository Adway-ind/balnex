const express = require("express");
const axios = require("axios");
const pool = require("../config/db");

const { requireAuth } = require("../middleware/authMiddleware");
const { normalizePhoneNumber } = require("../utils/phoneUtils");
const requirePlatformFeature = require("../middleware/requirePlatformFeature");
const acquirePlatformFeatureDispatch = require("../middleware/platformFeatureDispatch");

const {
  reserveAiCall,
  finalizeAiCallUsage,
  markAiCallUncertain,
  releaseAiCallUsage,
} = require("../services/aiUsageService");
const { getCallDates } = require("../services/aiCallDates");
const {
  PLAN_FEATURES,
  planHasFeature,
  getAiCallAllowance,
} = require("../config/plans");

const {
  processPendingSarvamEvents,
} = require("../services/sarvamWebhookProcessor");

const router = express.Router();

router.use(requireAuth);

// POST /api/ai-calls/invoice/:id
router.post(
  "/invoice/:id",
  requirePlatformFeature("AI_CALLS"),
  async (req, res) => {
    let callLogId = null;
    let sarvamAccepted = false;
    let sarvamRequestStarted = false;
    let usageReservation = null;

    try {
      // 1. Validate invoice ID.
      const invoiceId = Number(req.params.id);

      if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid invoice ID.",
        });
      }

      // 2. Initial invoice and customer validation.
      // The reservation transaction repeats the critical checks
      // while holding the invoice and customer locks.
      const [rows] = await pool.execute(
        `SELECT
         i.id,
         i.customer_id,
         i.business_id,
         i.invoice_number,
         i.invoice_date,
         i.due_date,
         c.name AS customer_name,
         c.phone AS customer_phone,
         c.voice_call_consent,
         COALESCE(p.total_paid, 0) AS total_paid,
         GREATEST(
           0,
           i.total_amount - COALESCE(p.total_paid, 0)
         ) AS outstanding_balance
       FROM invoices i
       JOIN customers c
         ON c.id = i.customer_id
        AND c.business_id = i.business_id
        AND c.deleted_at IS NULL
       LEFT JOIN (
         SELECT invoice_id, SUM(amount) AS total_paid
         FROM payments
         GROUP BY invoice_id
       ) p ON p.invoice_id = i.id
       WHERE i.id = ?
         AND i.business_id = ?
       LIMIT 1`,
        [invoiceId, req.user.businessId],
      );

      let invoice = rows[0];

      if (!invoice) {
        return res.status(404).json({
          success: false,
          message: "Invoice or active customer not found.",
        });
      }

      if (Number(invoice.voice_call_consent) !== 1) {
        return res.status(403).json({
          success: false,
          message:
            "Recorded voice-call consent is required before calling this customer.",
        });
      }

      if (!invoice.customer_phone) {
        return res.status(400).json({
          success: false,
          message: "Customer phone number is missing.",
        });
      }

      let phoneNumber;

      try {
        phoneNumber = normalizePhoneNumber(invoice.customer_phone);
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      const initialBalance = Number(invoice.outstanding_balance);

      if (!Number.isFinite(initialBalance) || initialBalance <= 0) {
        return res.status(400).json({
          success: false,
          message: "This invoice has no outstanding balance.",
        });
      }

      // 3. Validate Sarvam configuration before reserving usage.
      const {
        SARVAM_API_KEY,
        SARVAM_ORG_ID,
        SARVAM_WORKSPACE_ID,
        SARVAM_APP_ID,
        SARVAM_APP_VERSION,
        SARVAM_CONNECTION_ID,
        SARVAM_AGENT_PHONE,
        SARVAM_WEBHOOK_URL,
        SARVAM_WEBHOOK_SECRET,
      } = process.env;

      if (
        !SARVAM_API_KEY ||
        !SARVAM_ORG_ID ||
        !SARVAM_WORKSPACE_ID ||
        !SARVAM_APP_ID ||
        !SARVAM_APP_VERSION ||
        !SARVAM_CONNECTION_ID ||
        !SARVAM_AGENT_PHONE
      ) {
        return res.status(500).json({
          success: false,
          message: "Sarvam configuration is incomplete.",
        });
      }

      if (!SARVAM_WEBHOOK_URL || !SARVAM_WEBHOOK_SECRET) {
        return res.status(500).json({
          success: false,
          message: "Sarvam webhook configuration is incomplete.",
        });
      }

      let webhookBaseUrl;

      try {
        webhookBaseUrl = new URL(SARVAM_WEBHOOK_URL);

        if (
          webhookBaseUrl.protocol !== "https:" ||
          webhookBaseUrl.username ||
          webhookBaseUrl.password ||
          webhookBaseUrl.search ||
          webhookBaseUrl.hash
        ) {
          throw new Error("Invalid webhook URL.");
        }
      } catch {
        return res.status(500).json({
          success: false,
          message:
            "SARVAM_WEBHOOK_URL must be a valid HTTPS base URL without query parameters.",
        });
      }

      const appVersion = Number(SARVAM_APP_VERSION);

      if (!Number.isInteger(appVersion) || appVersion < 1) {
        return res.status(500).json({
          success: false,
          message: "Invalid SARVAM_APP_VERSION configuration.",
        });
      }

      // 4. Atomically reserve the invoice call and allowance.
      usageReservation = await reserveAiCall({
        businessId: req.user.businessId,
        invoiceId: invoice.id,
      });

      callLogId = usageReservation.callLogId;

      // Use the invoice and customer values revalidated inside
      // the reservation transaction.
      invoice = {
        ...invoice,
        ...usageReservation.invoice,
      };

      // 5. Normalize the phone number again using locked data.
      try {
        phoneNumber = normalizePhoneNumber(invoice.customer_phone);
      } catch (error) {
        const phoneError = new Error(error.message);
        phoneError.status = 400;
        phoneError.code = "INVALID_CUSTOMER_PHONE";
        throw phoneError;
      }

      const balance = Number(invoice.outstanding_balance);

      if (!Number.isFinite(balance) || balance <= 0) {
        const balanceError = new Error(
          "This invoice has no outstanding balance.",
        );
        balanceError.status = 400;
        balanceError.code = "NO_OUTSTANDING_BALANCE";
        throw balanceError;
      }

      // 6. Get the invoice dates and how many days it is overdue.
      const { invoiceDate, dueDate, daysPastDue } = getCallDates(invoice);

      // 7. Build Sarvam API URL.
      const url =
        `https://apps.sarvam.ai/api/outbounds/v1/orgs/` +
        `${encodeURIComponent(SARVAM_ORG_ID)}/workspaces/` +
        `${encodeURIComponent(SARVAM_WORKSPACE_ID)}/outbounds`;

      // 8. Build webhook URL.
      const webhookUrl = new URL("/api/webhooks/sarvam", webhookBaseUrl.origin);

      webhookUrl.searchParams.set("token", SARVAM_WEBHOOK_SECRET);

      // 9. Build Sarvam payload.
      const payload = {
        app_config: {
          app_id: SARVAM_APP_ID,
          app_version: appVersion,
          app_type: "agent",

          connection_config: {
            connection_id: SARVAM_CONNECTION_ID,
            agent_phone_number: SARVAM_AGENT_PHONE,
          },

          agent_variables: {
            company_name: "Balnex",
            customer_name: String(invoice.customer_name || ""),
            invoice_number: String(invoice.invoice_number || ""),
            invoice_date: invoiceDate,
            due_date: dueDate,
            days_past_due: String(daysPastDue),
            outstanding_balance: String(balance),
            user_name: "Balnex Payment Assistant",
            call_outcome: "",
            call_summary: "",
            promised_amount: "",
            promised_payment_date: "",
          },
        },

        user_config: {
          user_phone_number: phoneNumber,
        },

        webhook_config: {
          url: webhookUrl.toString(),
          metadata: {
            source: "balnex",
            call_log_id: String(callLogId),
          },
        },
      };

      const releaseDispatch = await acquirePlatformFeatureDispatch("AI_CALLS");

      // Set this only after dispatch permission is acquired.
      sarvamRequestStarted = true;

      let response;

      try {
        response = await axios.post(url, payload, {
          headers: {
            "Content-Type": "application/json",
            "X-API-Key": SARVAM_API_KEY,
          },
          timeout: 30000,
        });

        // Sarvam accepted the request.
        sarvamAccepted = true;
      } finally {
        await releaseDispatch();
      }

      // 11. Finalize usage after confirmed Sarvam acceptance.
      // Applies to both trial and paid calls.
      try {
        const finalized = await finalizeAiCallUsage(callLogId);

        if (!finalized) {
          await markAiCallUncertain(
            callLogId,
            "Sarvam accepted the call, but usage finalization needs reconciliation.",
          );

          console.error("AI usage finalization needs reconciliation:", {
            callLogId,
          });
        }
      } catch (usageError) {
        try {
          await markAiCallUncertain(
            callLogId,
            "Sarvam accepted the call, but usage finalization failed.",
          );
        } catch (uncertainError) {
          console.error("Unable to mark AI usage uncertain:", {
            callLogId,
            message: uncertainError.message,
          });
        }

        console.error("AI usage finalization failed:", {
          callLogId,
          message: usageError.message,
        });
      }

      // 12. Read Sarvam attempt ID.
      const attemptId = response.data?.attempt_id;

      if (typeof attemptId !== "string" || !attemptId.trim()) {
        console.error("Sarvam accepted request without a usable attempt_id.", {
          callLogId,
        });

        await pool.execute(
          `UPDATE ai_call_logs
         SET error_message = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
          [
            "Sarvam accepted the request, but its attempt ID was missing.",
            callLogId,
          ],
        );

        return res.status(502).json({
          success: false,
          message:
            "Sarvam accepted the request, but its attempt ID was missing. Check the call log before retrying.",
          call_log_id: callLogId,
        });
      }

      // 13. Save the real attempt ID.
      const [attemptUpdate] = await pool.execute(
        `UPDATE ai_call_logs
       SET sarvam_attempt_id = ?,
           call_status = 'INITIATED',
           started_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?
         AND sarvam_attempt_id IS NULL`,
        [attemptId.trim(), callLogId],
      );

      if (attemptUpdate.affectedRows !== 1) {
        throw new Error(
          "Unable to associate Sarvam attempt ID with the call log.",
        );
      }

      // 14. Process webhook events that arrived before attempt ID save.
      try {
        const reconciliation = await processPendingSarvamEvents(attemptId);

        console.log("Sarvam webhook reconciliation:", {
          callLogId,
          attemptId,
          matched: reconciliation.matched,
          processed: reconciliation.processed,
        });
      } catch (reconciliationError) {
        console.error("Sarvam webhook reconciliation failed:", {
          callLogId,
          attemptId,
          message: reconciliationError.message,
        });
      }

      return res.status(200).json({
        success: true,
        message: "Sarvam accepted the outbound call request.",
        attempt_id: attemptId,
        invoice_id: invoice.id,
        call_log_id: callLogId,
      });
    } catch (error) {
      console.error("Sarvam invoice call error:", {
        status: error.response?.status,
        data: error.response?.data || null,
        message: error.message,
        code: error.code,
        callLogId,
        sarvamRequestStarted,
        sarvamAccepted,
      });

      const errorMessage = String(
        error.response?.data?.error?.data?.details ||
          error.response?.data?.error?.message ||
          error.response?.data?.message ||
          error.message ||
          "Unable to start the AI call.",
      ).slice(0, 5000);

      const providerStatus = Number(error.response?.status);

      // For this test, only an explicit HTTP 400 is classified
      // as a definite provider rejection.
      const definitiveProviderRejection =
        sarvamRequestStarted && !sarvamAccepted && providerStatus === 400;

      if (!sarvamRequestStarted || definitiveProviderRejection) {
        // The request was never started, or the provider explicitly
        // rejected it with HTTP 400. Release the reservation.
        if (callLogId) {
          try {
            await releaseAiCallUsage(callLogId);
          } catch (usageError) {
            console.error("Unable to release AI usage reservation:", {
              callLogId,
              message: usageError.message,
            });
          }

          try {
            await pool.execute(
              `UPDATE ai_call_logs
             SET call_status = 'FAILED',
                 error_message = ?,
                 completed_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
              [errorMessage, callLogId],
            );
          } catch (logError) {
            console.error("Unable to update AI call log:", {
              callLogId,
              message: logError.message,
            });
          }
        }
      } else if (!sarvamAccepted) {
        // Request started, but provider acceptance is unknown.
        // Do not automatically release usage.
        if (callLogId) {
          try {
            await markAiCallUncertain(
              callLogId,
              `Sarvam request outcome is uncertain: ${errorMessage}`,
            );
          } catch (usageError) {
            console.error("Unable to mark AI usage uncertain:", {
              callLogId,
              message: usageError.message,
            });
          }

          try {
            await pool.execute(
              `UPDATE ai_call_logs
             SET error_message = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
              [
                `Sarvam request outcome is uncertain: ${errorMessage}`,
                callLogId,
              ],
            );
          } catch (logError) {
            console.error("Unable to update uncertain AI call log:", {
              callLogId,
              message: logError.message,
            });
          }
        }
      }

      const responseStatus = sarvamAccepted
        ? 502
        : definitiveProviderRejection
          ? 502
          : sarvamRequestStarted
            ? 500
            : error.status || 500;

      return res.status(responseStatus).json({
        success: false,
        code: definitiveProviderRejection
          ? "SARVAM_REQUEST_REJECTED"
          : error.code || undefined,
        message: sarvamAccepted
          ? "Sarvam accepted the call, but Balnex could not finish recording its attempt. Check the call log before retrying."
          : definitiveProviderRejection
            ? "Sarvam rejected the call request. The reserved usage has been released."
            : sarvamRequestStarted
              ? "The call request was sent, but its outcome is uncertain. Do not retry until the call log has been reconciled."
              : error.message || "Unable to start the AI call.",
        ...(callLogId ? { call_log_id: callLogId } : {}),
      });
    }
  },
);

// GET /api/ai-calls/trial-usage
// Returns trial allowance or the current calendar-month paid-plan allowance.
router.get("/trial-usage", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
         COALESCE(t.ai_calls_used, 0) AS trial_ai_calls_used,
         COALESCE(t.email_reminders_used, 0) AS email_reminders_used,
         COALESCE(t.whatsapp_reminders_used, 0) AS whatsapp_reminders_used,
         bs.status AS subscription_status,
         bs.trial_ends_at,
         bs.current_period_ends_at,
         sp.plan_key,
         sp.features_json,
         sp.feature_codes_json,
         CASE
           WHEN bs.status = 'TRIALING'
             AND bs.trial_ends_at > NOW()
           THEN 1
           WHEN bs.status = 'ACTIVE'
             AND bs.current_period_ends_at > NOW()
           THEN 1
           ELSE 0
         END AS subscription_valid,
         CASE
           WHEN bs.status = 'TRIALING'
             AND bs.trial_ends_at > NOW()
           THEN 1
           ELSE 0
         END AS trial_active
       FROM business_subscriptions bs
       JOIN subscription_plans sp
         ON sp.id = bs.plan_id
       LEFT JOIN business_trial_usage t
         ON t.business_id = bs.business_id
       WHERE bs.business_id = (SELECT COALESCE(billing_business_id, id) FROM businesses WHERE id = ?)
       ORDER BY bs.created_at DESC, bs.id DESC
       LIMIT 1`,
      [req.user.businessId],
    );

    if (!rows.length) {
      return res.status(403).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "No subscription found.",
      });
    }

    const subscription = rows[0];
    const planKey = subscription.plan_key;
    const subscriptionValid = Number(subscription.subscription_valid) === 1;
    const trialActive = Number(subscription.trial_active) === 1;

    const allowance = getAiCallAllowance(subscription);
    let includedLimit = allowance.included;
    let includedUsed = 0;
    let paygUsed = 0;
    let paygPrice = null;
    let usagePeriodStart = null;
    let usagePeriodEnd = null;

    if (trialActive) {
      includedLimit = 2;
      includedUsed = Number(subscription.trial_ai_calls_used) || 0;
    } else if (
      subscriptionValid &&
      includedLimit > 0
    ) {
      // Match reserveAiCall(): paid allowances reset on calendar-month
      // boundaries using the database clock, including annual subscriptions.
      const [periodRows] = await pool.execute(
        `SELECT
           CAST(
             DATE_FORMAT(CURRENT_DATE, '%Y-%m-01 00:00:00')
             AS DATETIME
           ) AS period_start,
           CAST(
             DATE_FORMAT(
               DATE_ADD(CURRENT_DATE, INTERVAL 1 MONTH),
               '%Y-%m-01 00:00:00'
             ) AS DATETIME
           ) AS period_end`,
      );

      usagePeriodStart = periodRows[0].period_start;
      usagePeriodEnd = periodRows[0].period_end;

      const [usageRows] = await pool.execute(
        `SELECT
           COALESCE(
             SUM(CASE WHEN usage_type = 'INCLUDED' THEN 1 ELSE 0 END),
             0
           ) AS included_used,
           COALESCE(
             SUM(CASE WHEN usage_type = 'PAYG' THEN 1 ELSE 0 END),
             0
           ) AS payg_used
         FROM ai_call_logs
         WHERE business_id = ?
           AND billing_period_start >= ?
           AND billing_period_start < ?
           AND usage_state IN ('RESERVED', 'ACCEPTED', 'UNCERTAIN')
           AND usage_type IN ('INCLUDED', 'PAYG')`,
        [req.user.businessId, usagePeriodStart, usagePeriodEnd],
      );

      includedUsed = Number(usageRows[0]?.included_used) || 0;
      paygUsed = Number(usageRows[0]?.payg_used) || 0;

      if (allowance.payPerCall) {
        const [pricingRows] = await pool.execute(
          `SELECT payg_price
           FROM platform_ai_pricing
           WHERE id = 1
           LIMIT 1`,
        );

        const configuredPrice = pricingRows[0]?.payg_price;

        if (
          configuredPrice !== null &&
          configuredPrice !== undefined &&
          Number.isFinite(Number(configuredPrice)) &&
          Number(configuredPrice) > 0
        ) {
          paygPrice = Number(configuredPrice);
        }
      }
    }

    const remaining = Math.max(0, includedLimit - includedUsed);
    const aiCallsAvailable =
      subscriptionValid &&
      (remaining > 0 ||
        (!trialActive && allowance.payPerCall && paygPrice !== null));

    // Upgrading cannot help a plan that already has pay-per-call.
    const upgradeRequired =
      !subscriptionValid ||
      (!aiCallsAvailable && (trialActive || !allowance.payPerCall));

    return res.status(200).json({
      success: true,
      data: {
        ai_calls_used: includedUsed,
        ai_calls_limit: includedLimit,
        ai_calls_remaining: remaining,
        ai_calls_included_used: includedUsed,
        ai_calls_payg_used: paygUsed,
        ai_calls_total_used: includedUsed + paygUsed,
        ai_calls_available: aiCallsAvailable,
        ai_calls_payg_price: paygPrice,
        ai_usage_period_start: usagePeriodStart,
        ai_usage_period_end: usagePeriodEnd,
        email_reminders_used: Number(subscription.email_reminders_used) || 0,
        whatsapp_reminders_used:
          Number(subscription.whatsapp_reminders_used) || 0,
        trial_active: trialActive,
        subscription_status: subscription.subscription_status,
        plan_key: planKey,
        whatsapp_included: planHasFeature(
          subscription,
          PLAN_FEATURES.WHATSAPP,
        ),
        upgrade_required: upgradeRequired,
      },
    });
  } catch (error) {
    console.error("AI usage fetch error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch AI usage.",
    });
  }
});

module.exports = router;
