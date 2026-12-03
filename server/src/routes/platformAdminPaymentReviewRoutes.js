const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");
const { addBillingPeriod } = require("../services/subscriptionActivationService");

/**
 * Payments held for review: a shop with paid time left bought a plan that
 * isn't the same one or a higher one. An admin either starts the plan they
 * paid for now, or refunds them in Razorpay and records it here.
 */
const router = express.Router();

router.use(requirePlatformAdmin, requireAdminPermission("billing.read"));

function readId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function readNote(value, required) {
  if (value === undefined || value === null || value === "") {
    return required ? null : "";
  }
  if (typeof value !== "string") return null;
  const note = value.trim();
  if (required && !note) return null;
  return note.length <= 300 ? note : null;
}

// GET /api/platform-admin/payment-reviews
router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT sp.id, sp.business_id, b.name AS business_name,
              sp.amount, sp.currency, sp.billing_cycle,
              sp.provider_payment_id, sp.paid_at, sp.created_at,
              bought.name AS bought_plan,
              cur.name AS current_plan,
              bs.status AS subscription_status,
              bs.current_period_ends_at
       FROM subscription_payments sp
       JOIN businesses b ON b.id = sp.business_id
       LEFT JOIN subscription_plans bought ON bought.id = sp.plan_id
       LEFT JOIN business_subscriptions bs ON bs.id = sp.subscription_id
       LEFT JOIN subscription_plans cur ON cur.id = bs.plan_id
       WHERE sp.payment_status = 'REVIEW'
       ORDER BY sp.paid_at, sp.id
       LIMIT 200`,
    );

    const permissions = req.platformAdmin.permissions;

    return res.json({
      success: true,
      canApply: permissions.includes("subscriptions.manage"),
      canRefund: permissions.includes("billing.refund"),
      payments: rows.map((row) => ({
        id: Number(row.id),
        businessId: Number(row.business_id),
        businessName: row.business_name,
        amount: Number(row.amount),
        currency: row.currency,
        billingCycle: row.billing_cycle,
        providerPaymentId: row.provider_payment_id,
        paidAt: row.paid_at,
        boughtPlan: row.bought_plan,
        currentPlan: row.current_plan,
        subscriptionStatus: row.subscription_status,
        currentPeriodEndsAt: row.current_period_ends_at,
      })),
    });
  } catch (error) {
    console.error("Payment reviews error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to load held payments." });
  }
});

async function resolve(req, res, { permission, apply }) {
  if (!req.platformAdmin.permissions.includes(permission)) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to perform this action.",
    });
  }

  const paymentId = readId(req.params.id);
  if (!paymentId) {
    return res.status(400).json({ success: false, message: "Invalid payment." });
  }

  // A refund must say where it was done, such as the Razorpay refund ID.
  const note = readNote(req.body?.note, !apply);
  if (note === null) {
    return res.status(400).json({
      success: false,
      message: apply
        ? "The note must be at most 300 characters."
        : "Enter the Razorpay refund ID or a note of up to 300 characters.",
    });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [payments] = await connection.execute(
      `SELECT id, business_id, subscription_id, plan_id, billing_cycle,
              amount, currency, payment_status
       FROM subscription_payments
       WHERE id = ?
       FOR UPDATE`,
      [paymentId],
    );
    const payment = payments[0];

    if (!payment) {
      await connection.rollback();
      return res
        .status(404)
        .json({ success: false, message: "Payment not found." });
    }

    // Only once, even if two admins click at the same time.
    if (payment.payment_status !== "REVIEW") {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "This payment has already been resolved.",
      });
    }

    let periodEnd = null;

    if (apply) {
      const [subscriptions] = await connection.execute(
        `SELECT id FROM business_subscriptions
         WHERE id = ? AND business_id = ?
         FOR UPDATE`,
        [payment.subscription_id, payment.business_id],
      );

      if (!subscriptions.length || !payment.plan_id) {
        await connection.rollback();
        return res.status(409).json({
          success: false,
          message: "The shop's subscription or plan for this payment is missing.",
        });
      }

      const now = new Date();
      periodEnd = addBillingPeriod(now, payment.billing_cycle);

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
             kept_limits_json = NULL,
             updated_at = ?
         WHERE id = ?`,
        [
          payment.plan_id,
          payment.billing_cycle,
          now,
          periodEnd,
          now,
          payment.subscription_id,
        ],
      );
    }

    await connection.execute(
      "UPDATE subscription_payments SET payment_status = ? WHERE id = ?",
      [apply ? "PAID" : "REFUNDED", paymentId],
    );

    await connection.commit();

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: apply ? "payment.review.applied" : "payment.review.refunded",
      targetType: "subscription_payment",
      targetId: paymentId,
      req,
      metadata: {
        businessId: Number(payment.business_id),
        amount: Number(payment.amount),
        currency: payment.currency,
        note: note || undefined,
        periodEndsAt: periodEnd || undefined,
      },
    });

    return res.json({
      success: true,
      message: apply
        ? "The plan they paid for has started."
        : "Payment marked as refunded.",
    });
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error("Payment review resolve error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to resolve this payment." });
  } finally {
    connection.release();
  }
}

// PATCH /api/platform-admin/payment-reviews/:id/apply  { note? }
router.patch("/:id/apply", (req, res) =>
  resolve(req, res, { permission: "subscriptions.manage", apply: true }),
);

// PATCH /api/platform-admin/payment-reviews/:id/refunded  { note }
router.patch("/:id/refunded", (req, res) =>
  resolve(req, res, { permission: "billing.refund", apply: false }),
);

module.exports = router;
