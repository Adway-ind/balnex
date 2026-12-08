const pool = require("../config/db");
const { getAiCallAllowance } = require("../config/plans");

function createUsageError(code, message, status = 403) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

/**
 * Atomically reserve one AI call for an invoice.
 * Handles both trial and paid subscriptions.
 */
async function reserveAiCall({ businessId, invoiceId }) {
  const connection = await pool.getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    // 1. Lock the invoice to serialize requests for this invoice.
    const [invoiceRows] = await connection.execute(
      `SELECT
         id,
         customer_id,
         business_id,
         invoice_number,
         invoice_date,
         due_date,
         total_amount,
         status
       FROM invoices
       WHERE id = ?
         AND business_id = ?
       LIMIT 1
       FOR UPDATE`,
      [invoiceId, businessId],
    );

    if (!invoiceRows.length) {
      throw createUsageError(
        "INVOICE_NOT_FOUND",
        "Invoice not found for this business.",
        404,
      );
    }

    const invoice = invoiceRows[0];

    // Checked while the invoice is locked, so it cannot be cancelled in between.
    if (String(invoice.status || "").trim().toUpperCase() === "CANCELLED") {
      throw createUsageError(
        "INVOICE_CANCELLED",
        "Payment reminder calls cannot be made for a cancelled invoice.",
        409,
      );
    }

    // 2. Lock and validate the customer.
    const [customerRows] = await connection.execute(
      `SELECT
         id,
         name,
         phone,
         voice_call_consent
       FROM customers
       WHERE id = ?
         AND business_id = ?
         AND deleted_at IS NULL
       LIMIT 1
       FOR UPDATE`,
      [invoice.customer_id, businessId],
    );

    if (!customerRows.length) {
      throw createUsageError(
        "CUSTOMER_NOT_FOUND",
        "Invoice customer is unavailable.",
        404,
      );
    }

    const customer = customerRows[0];

    if (Number(customer.voice_call_consent) !== 1) {
      throw createUsageError(
        "VOICE_CONSENT_REQUIRED",
        "Recorded voice-call consent is required before calling this customer.",
      );
    }

    // 3. Recalculate the outstanding balance.
    const [paymentRows] = await connection.execute(
      `SELECT COALESCE(SUM(amount), 0) AS total_paid
       FROM payments
       WHERE invoice_id = ?`,
      [invoice.id],
    );

    const totalPaid = Number(paymentRows[0].total_paid) || 0;
    const outstandingBalance = Math.max(
      0,
      Number(invoice.total_amount) - totalPaid,
    );

    if (
      !Number.isFinite(outstandingBalance) ||
      outstandingBalance <= 0
    ) {
      throw createUsageError(
        "NO_OUTSTANDING_BALANCE",
        "This invoice has no outstanding balance.",
        400,
      );
    }

    // 4. Reject another active or unresolved call.
    const [activeCalls] = await connection.execute(
      `SELECT id, call_status, usage_state
       FROM ai_call_logs
       WHERE invoice_id = ?
         AND call_status IN ('QUEUED', 'INITIATED', 'CONNECTED')
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [invoice.id],
    );

    if (activeCalls.length) {
      throw createUsageError(
        "AI_CALL_ALREADY_ACTIVE",
        "An AI call for this invoice is already active or awaiting its final result.",
        409,
      );
    }

    // 5. Lock and validate the latest subscription.
    const [subscriptions] = await connection.execute(
      `SELECT
         bs.id,
         bs.status,
         bs.trial_starts_at,
         bs.trial_ends_at,
         bs.current_period_ends_at,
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
       WHERE bs.business_id = (SELECT COALESCE(billing_business_id, id) FROM businesses WHERE id = ?)
       ORDER BY bs.created_at DESC, bs.id DESC
       LIMIT 1
       FOR UPDATE`,
      [businessId],
    );

    if (!subscriptions.length) {
      throw createUsageError(
        "SUBSCRIPTION_REQUIRED",
        "No subscription found. Please select a plan.",
      );
    }

    const subscription = subscriptions[0];

    if (Number(subscription.subscription_valid) !== 1) {
      throw createUsageError(
        "SUBSCRIPTION_INACTIVE",
        "Your trial has expired or your subscription is inactive.",
      );
    }

    const isTrial = Number(subscription.trial_active) === 1;

    let usageType = "NOT_BILLABLE";
    let usagePrice = "0.00";
    let periodStart = null;
    let periodEnd = null;
    let includedLimit = null;
    let callsUsed = null;

    if (isTrial) {
      // 6. Lock and reserve one trial credit.
      const [trialRows] = await connection.execute(
        `SELECT id, ai_calls_used
         FROM business_trial_usage
         WHERE business_id = ?
           AND trial_starts_at <= NOW()
           AND trial_ends_at > NOW()
         LIMIT 1
         FOR UPDATE`,
        [businessId],
      );

      if (
        !trialRows.length ||
        Number(trialRows[0].ai_calls_used) >= 2
      ) {
        throw createUsageError(
          "TRIAL_AI_LIMIT_REACHED",
          "Your trial AI call allowance is exhausted or unavailable.",
        );
      }

      const [trialUpdate] = await connection.execute(
        `UPDATE business_trial_usage
         SET ai_calls_used = ai_calls_used + 1
         WHERE id = ?
           AND ai_calls_used < 2`,
        [trialRows[0].id],
      );

      if (trialUpdate.affectedRows !== 1) {
        throw createUsageError(
          "TRIAL_AI_LIMIT_REACHED",
          "Your trial AI call allowance is exhausted or unavailable.",
        );
      }
    } else {
      // 7. Validate paid-plan AI allowance.
      const allowance = getAiCallAllowance(subscription);
      includedLimit = allowance.included;

      if (!includedLimit) {
        throw createUsageError(
          "AI_CALL_UPGRADE_REQUIRED",
          "AI calls are not included in your current plan.",
        );
      }

      // Calendar-month boundaries use database time.
      const [periodRows] = await connection.execute(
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

      periodStart = periodRows[0].period_start;
      periodEnd = periodRows[0].period_end;

      // The subscription row lock serializes paid reservations
      // for this business, including calls on different invoices.
      const [usageRows] = await connection.execute(
        `SELECT COUNT(*) AS calls_used
         FROM ai_call_logs
         WHERE business_id = ?
           AND billing_period_start >= ?
           AND billing_period_start < ?
           AND usage_state IN ('RESERVED', 'ACCEPTED', 'UNCERTAIN')
           AND usage_type IN ('INCLUDED', 'PAYG')`,
        [businessId, periodStart, periodEnd],
      );

      callsUsed = Number(usageRows[0].calls_used) || 0;

      if (callsUsed < includedLimit) {
        usageType = "INCLUDED";
      } else if (allowance.payPerCall) {
        const [pricingRows] = await connection.execute(
          `SELECT payg_price
           FROM platform_ai_pricing
           WHERE id = 1
           LIMIT 1
           FOR UPDATE`,
        );

        const configuredPrice = pricingRows[0]?.payg_price;

        if (
          configuredPrice === null ||
          configuredPrice === undefined ||
          !Number.isFinite(Number(configuredPrice)) ||
          Number(configuredPrice) <= 0
        ) {
          throw createUsageError(
            "PAYG_PRICE_NOT_CONFIGURED",
            "Additional AI calls are unavailable because PAYG pricing has not been configured.",
          );
        }

        usageType = "PAYG";
        usagePrice = Number(configuredPrice).toFixed(2);
      } else {
        throw createUsageError(
          "AI_CALL_LIMIT_REACHED",
          "Your monthly AI call allowance has been exhausted.",
        );
      }
    }

    // 8. Insert the reservation in the same transaction.
    const [insertResult] = await connection.execute(
      `INSERT INTO ai_call_logs (
         invoice_id,
         customer_id,
         business_id,
         call_status,
         billing_period_start,
         billing_period_end,
         is_billable,
         usage_price,
         usage_type,
         usage_state
       ) VALUES (?, ?, ?, 'QUEUED', ?, ?, 0, ?, ?, 'RESERVED')`,
      [
        invoice.id,
        customer.id,
        businessId,
        periodStart,
        periodEnd,
        usagePrice,
        usageType,
      ],
    );

    await connection.commit();
    transactionStarted = false;

    return {
      callLogId: insertResult.insertId,
      isTrial,
      usageType,
      usagePrice,
      billingPeriodStart: periodStart,
      billingPeriodEnd: periodEnd,
      includedLimit,
      callsUsedBeforeReservation: callsUsed,
      invoice: {
        id: invoice.id,
        customer_id: customer.id,
        customer_name: customer.name,
        customer_phone: customer.phone,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        outstanding_balance: outstandingBalance,
      },
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("AI reservation rollback failed:", rollbackError);
      }
    }

    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Finalize usage after confirmed Sarvam acceptance.
 * Applies to both trial and paid reservations.
 */
async function finalizeAiCallUsage(callLogId) {
  const [result] = await pool.execute(
    `UPDATE ai_call_logs
     SET usage_state = 'ACCEPTED',
         is_billable = CASE
           WHEN usage_type = 'PAYG' THEN 1
           ELSE 0
         END,
         usage_recorded_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?
       AND usage_state IN ('RESERVED', 'UNCERTAIN')`,
    [callLogId],
  );

  return result.affectedRows === 1;
}

/**
 * Keep ambiguous provider outcomes reserved.
 */
async function markAiCallUncertain(callLogId, message) {
  const [result] = await pool.execute(
    `UPDATE ai_call_logs
     SET usage_state = 'UNCERTAIN',
         error_message = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?
       AND usage_state = 'RESERVED'`,
    [
      String(message || "Provider outcome is uncertain").slice(0, 5000),
      callLogId,
    ],
  );

  return result.affectedRows === 1;
}

/**
 * Release a reservation only when it is still RESERVED.
 * Trial refunds are tied to the exact call log.
 */
async function releaseAiCallUsage(callLogId) {
  const connection = await pool.getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const [callRows] = await connection.execute(
      `SELECT
         id,
         business_id,
         usage_type,
         usage_state
       FROM ai_call_logs
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [callLogId],
    );

    if (!callRows.length || callRows[0].usage_state !== "RESERVED") {
      await connection.commit();
      transactionStarted = false;
      return false;
    }

    const call = callRows[0];

    if (call.usage_type === "NOT_BILLABLE") {
      const [trialRows] = await connection.execute(
        `SELECT id, ai_calls_used
         FROM business_trial_usage
         WHERE business_id = ?
         LIMIT 1
         FOR UPDATE`,
        [call.business_id],
      );

      if (
        !trialRows.length ||
        Number(trialRows[0].ai_calls_used) <= 0
      ) {
        throw new Error(
          "Unable to refund trial AI credit: trial usage row is missing or already zero.",
        );
      }

      const [trialUpdate] = await connection.execute(
        `UPDATE business_trial_usage
         SET ai_calls_used = ai_calls_used - 1
         WHERE id = ?
           AND ai_calls_used > 0`,
        [trialRows[0].id],
      );

      if (trialUpdate.affectedRows !== 1) {
        throw new Error("Unable to refund the trial AI credit.");
      }
    }

    const [releaseResult] = await connection.execute(
      `UPDATE ai_call_logs
       SET usage_state = 'RELEASED',
           is_billable = 0,
           usage_recorded_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?
         AND usage_state = 'RESERVED'`,
      [callLogId],
    );

    if (releaseResult.affectedRows !== 1) {
      throw new Error("AI usage reservation could not be released.");
    }

    await connection.commit();
    transactionStarted = false;

    return true;
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("AI usage release rollback failed:", rollbackError);
      }
    }

    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  reserveAiCall,
  finalizeAiCallUsage,
  markAiCallUncertain,
  releaseAiCallUsage,
};