const pool = require("../config/db");

function addBillingPeriod(date, billingCycle) {
  const result = new Date(date);

  result.setMonth(result.getMonth() + (billingCycle === "ANNUAL" ? 12 : 1));

  // A shorter month moves the date into the next one, such as 31 January to
  // 3 March. Use the last day of the shorter month instead.
  if (result.getDate() !== new Date(date).getDate()) result.setDate(0);

  return result;
}

/** Return true if the shop still has time left on a plan it paid for. */
function hasPaidTime(subscription, now = new Date()) {
  return (
    String(subscription.status || "").toUpperCase() === "ACTIVE" &&
    Boolean(subscription.current_period_ends_at) &&
    new Date(subscription.current_period_ends_at) > now
  );
}

function activationError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * Keep a payment for Balnex to review, without changing the shop's plan.
 *
 * Without migration 010, some databases reject the REVIEW status and others
 * save it as blank. Both must undo the change, so that it can be tried again.
 */
async function holdForReview(connection, { paymentRowId, payment, now }) {
  const notReady = () =>
    activationError(
      503,
      "PAYMENT_REVIEW_NOT_READY",
      "This payment can't be held for review yet. Run the payment review migration.",
    );

  try {
    await connection.execute(
      `UPDATE subscription_payments
       SET payment_status = 'REVIEW',
           provider_payment_id = ?,
           provider_reference = ?,
           paid_at = ?
       WHERE id = ?`,
      [payment.id, payment.id, now, paymentRowId],
    );
  } catch (error) {
    if (error.code === "WARN_DATA_TRUNCATED") throw notReady();
    throw error;
  }

  const [rows] = await connection.execute(
    "SELECT payment_status FROM subscription_payments WHERE id = ?",
    [paymentRowId],
  );

  if (rows[0]?.payment_status !== "REVIEW") throw notReady();
}

/**
 * Apply a captured Razorpay payment to the shop's plan.
 *
 * The plan may have changed since the checkout was opened. If the shop still
 * has paid time left, paying for:
 * - the same plan adds time after its end date
 * - a higher plan starts it now, as the website warns
 * - any other plan changes nothing, and the payment is held for review
 *
 * Used by both the browser verification route and the Razorpay webhook. The
 * payment row is locked and only leaves PENDING once, so the two can run in any
 * order, or together, without using the payment twice. The subscription is also
 * locked, so different payments can't overwrite each other.
 *
 * `payment` must come from Razorpay (its API or a signed webhook), never from
 * the browser. Pass `businessId` when a signed-in user makes the request.
 */
async function activateSubscriptionPayment({ payment, businessId = null }) {
  if (
    !payment ||
    payment.status !== "captured" ||
    !payment.id ||
    !payment.order_id
  ) {
    throw activationError(
      400,
      "PAYMENT_NOT_CAPTURED",
      "The payment has not been captured successfully.",
    );
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [paymentRows] = await connection.execute(
      `SELECT *
       FROM subscription_payments
       WHERE provider_order_id = ?
         ${businessId === null ? "" : "AND business_id = ?"}
       LIMIT 1
       FOR UPDATE`,
      businessId === null
        ? [payment.order_id]
        : [payment.order_id, businessId],
    );

    const saved = paymentRows[0];

    if (!saved) {
      throw activationError(
        404,
        "PAYMENT_ORDER_NOT_FOUND",
        "The payment order was not found for this business.",
      );
    }

    if (saved.payment_status === "PAID") {
      await connection.commit();
      return { alreadyProcessed: true, needsReview: false };
    }

    if (saved.payment_status === "REVIEW") {
      await connection.commit();
      return { alreadyProcessed: true, needsReview: true };
    }

    if (saved.payment_status !== "PENDING") {
      throw activationError(
        400,
        "PAYMENT_NOT_PENDING",
        "This payment is not pending verification.",
      );
    }

    if (
      Number(payment.amount) !== Math.round(Number(saved.amount) * 100) ||
      payment.currency !== saved.currency
    ) {
      throw activationError(
        400,
        "PAYMENT_MISMATCH",
        "Payment amount or currency does not match the order.",
      );
    }

    // Lock this before choosing what to do, so another payment can't change it.
    const [subscriptions] = await connection.execute(
      `SELECT id, plan_id, status, current_period_starts_at,
              current_period_ends_at
       FROM business_subscriptions
       WHERE id = ? AND business_id = ?
       LIMIT 1
       FOR UPDATE`,
      [saved.subscription_id, saved.business_id],
    );

    if (!subscriptions.length) {
      throw activationError(
        404,
        "SUBSCRIPTION_NOT_FOUND",
        "The business subscription could not be found.",
      );
    }

    const current = subscriptions[0];
    const [plans] = await connection.execute(
      `SELECT id, name, display_order
       FROM subscription_plans
       WHERE id IN (?, ?)`,
      [saved.plan_id, current.plan_id],
    );
    const findPlan = (id) =>
      plans.find((plan) => Number(plan.id) === Number(id));
    const bought = findPlan(saved.plan_id);
    const currentPlan = findPlan(current.plan_id);

    if (!bought) {
      throw activationError(
        400,
        "PLAN_NOT_FOUND",
        "The purchased plan could not be found.",
      );
    }

    const now = new Date();
    const paidTimeLeft = hasPaidTime(current, now);
    const addsTime =
      paidTimeLeft && Number(saved.plan_id) === Number(current.plan_id);
    const isUpgrade =
      currentPlan &&
      Number(bought.display_order) > Number(currentPlan.display_order);

    if (paidTimeLeft && !addsTime && !isUpgrade) {
      await holdForReview(connection, { paymentRowId: saved.id, payment, now });
      await connection.commit();

      console.warn("Subscription payment needs review:", {
        paymentId: Number(saved.id),
        businessId: Number(saved.business_id),
      });

      return { alreadyProcessed: false, needsReview: true };
    }

    const periodStart =
      (addsTime && current.current_period_starts_at) || now;
    const periodEnd = addBillingPeriod(
      addsTime ? current.current_period_ends_at : now,
      saved.billing_cycle,
    );

    await connection.execute(
      `UPDATE subscription_payments
       SET payment_status = 'PAID',
           provider_payment_id = ?,
           provider_reference = ?,
           paid_at = ?
       WHERE id = ?`,
      [payment.id, payment.id, now, saved.id],
    );

    await connection.execute(
      `UPDATE business_subscriptions
       SET plan_id = ?,
           billing_cycle = ?,
           status = 'ACTIVE',
           trial_starts_at = NULL,
           trial_ends_at = NULL,
           current_period_starts_at = ?,
           current_period_ends_at = ?,
           cancel_at_period_end = 0,
           cancelled_at = NULL,
           -- Adding time keeps any old limits, with the same end dates.
           -- Any other payment starts a plan with its own limits.
           kept_limits_json = IF(?, kept_limits_json, NULL),
           updated_at = ?
       WHERE id = ? AND business_id = ?`,
      [
        saved.plan_id,
        saved.billing_cycle,
        periodStart,
        periodEnd,
        addsTime ? 1 : 0,
        now,
        saved.subscription_id,
        saved.business_id,
      ],
    );

    await connection.commit();

    return {
      alreadyProcessed: false,
      needsReview: false,
      payment: {
        id: Number(saved.id),
        planId: Number(saved.plan_id),
        planName: bought.name,
        billingCycle: saved.billing_cycle,
        amount: Number(saved.amount),
        currency: saved.currency,
        status: "PAID",
        periodStartsAt: periodStart,
        periodEndsAt: periodEnd,
        // True if this added time to the same plan.
        addedTime: addsTime,
      },
    };
  } catch (error) {
    await connection.rollback().catch((rollbackError) => {
      console.error(
        "Subscription activation rollback failed:",
        rollbackError.message,
      );
    });

    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  activateSubscriptionPayment,
  addBillingPeriod,
  hasPaidTime,
};
