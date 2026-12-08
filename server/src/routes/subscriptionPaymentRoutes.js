const express = require("express");
const Razorpay = require("razorpay");
const crypto = require("crypto");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const {
  getFeatureCodes,
  getShopFeatures,
  getVisibleFeatures,
} = require("../config/plans");
const {
  areLimitsOn,
  getPlanLimits,
  getUsage,
  loadPlan,
} = require("../services/planLimits");
const {
  activateSubscriptionPayment,
  hasPaidTime,
} = require("../services/subscriptionActivationService");
const { bestOffer, loadLiveOffers, planOffer } = require("../services/offers");

const router = express.Router();

function getRazorpay() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new Error("Razorpay credentials are not configured.");
  }

  return {
    client: new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    }),
    keyId,
    keySecret,
  };
}

// Used only for plan lists. If the switch can't be checked, hide WhatsApp
// rather than advertise something that may be off.
async function isWhatsAppOn() {
  try {
    const [rows] = await pool.execute(
      `SELECT is_enabled
         FROM platform_feature_controls
        WHERE feature_key = 'WHATSAPP'
        LIMIT 1`,
    );

    return Number(rows[0]?.is_enabled) === 1;
  } catch (error) {
    console.error("WhatsApp status check failed:", error.message);
    return false;
  }
}

// Only show limits that are on. null means they aren't, so there's nothing to
// show except the invoice limit.
const getShownLimits = (plan) =>
  areLimitsOn(plan) ? getPlanLimits(plan) : null;

function getPlanAmount(plan, billingCycle) {
  return billingCycle === "ANNUAL"
    ? Number(plan.annual_price)
    : Number(plan.monthly_price);
}

function safeStringEqual(a, b) {
  if (
    typeof a !== "string" ||
    typeof b !== "string" ||
    !/^[a-f0-9]+$/i.test(a) ||
    !/^[a-f0-9]+$/i.test(b)
  ) {
    return false;
  }

  const first = Buffer.from(a, "hex");
  const second = Buffer.from(b, "hex");

  return (
    first.length === second.length &&
    first.length > 0 &&
    crypto.timingSafeEqual(first, second)
  );
}

// GET /api/subscriptions/plans
router.get("/plans", requireAuth, async (req, res) => {
  try {
    const showWhatsApp = await isWhatsAppOn();
    const [rows] = await pool.execute(
      `SELECT
         id,
         plan_key,
         name,
         description,
         monthly_price,
         annual_price,
         currency,
         monthly_invoice_limit,
         features_json,
         limits_json,
         (SELECT tps.limits_json FROM trial_plan_settings tps
           WHERE tps.id = 1) AS trial_limits_json,
         display_order
       FROM subscription_plans
       WHERE is_active = 1
       ORDER BY display_order ASC, id ASC`,
    );

    const offers = await loadLiveOffers(pool);
    const plans = rows.map((row) => {
      const { limits_json: _limits, trial_limits_json: _trial, ...plan } = row;

      return {
      ...plan,
      limits: getShownLimits(row),
      id: Number(plan.id),
      monthly_price: Number(plan.monthly_price),
      annual_price: Number(plan.annual_price),
      monthly_invoice_limit:
        plan.monthly_invoice_limit == null
          ? null
          : Number(plan.monthly_invoice_limit),
      display_order: Number(plan.display_order),
      features: getVisibleFeatures(plan.features_json, { showWhatsApp }),
      offer: planOffer(offers, plan),
      };
    });

    return res.json({ success: true, plans });
  } catch (error) {
    console.error("Load subscription plans error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load subscription plans.",
    });
  }
});

// GET /api/subscriptions/current
router.get("/current", requireAuth, async (req, res) => {
  try {
    const showWhatsApp = await isWhatsAppOn();
    const plan = await loadPlan(pool, req.user.businessId);
    const [rows] = await pool.execute(
      `SELECT
     bs.id AS subscription_id,
     bs.plan_id,
     bs.billing_cycle,
     bs.status,
     bs.trial_starts_at,
     bs.trial_ends_at,
     bs.current_period_starts_at,
     bs.current_period_ends_at,
     bs.cancel_at_period_end,
     bs.cancelled_at,
     sp.name AS plan_name,
     sp.plan_key,
     sp.monthly_price,
     sp.annual_price,
     sp.display_order,
     sp.monthly_invoice_limit,
     sp.features_json
   FROM business_subscriptions bs
   JOIN subscription_plans sp ON sp.id = bs.plan_id
   WHERE bs.business_id = ?
   ORDER BY bs.id DESC
   LIMIT 1`,
      // Extra businesses use their login's first business's plan.
      [req.user.billingBusinessId],
    );

    const subscription = rows[0]
      ? {
          ...rows[0],
          subscription_id: Number(rows[0].subscription_id),
          plan_id: Number(rows[0].plan_id),
          display_order: Number(rows[0].display_order),
          monthly_price: Number(rows[0].monthly_price),
          annual_price: Number(rows[0].annual_price),
          monthly_invoice_limit:
            rows[0].monthly_invoice_limit == null
              ? null
              : Number(rows[0].monthly_invoice_limit),
          features: plan ? getShopFeatures(plan, { showWhatsApp }) : [],
          // Use these to check access. The features above are only for show.
          access: plan ? getFeatureCodes(plan) : [],
        }
      : null;

    return res.json({ success: true, subscription });
  } catch (error) {
    console.error("Load current subscription error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load your current subscription.",
    });
  }
});

// GET /api/subscriptions/usage
// The shop's limits, and how much it has used.
router.get("/usage", requireAuth, async (req, res) => {
  try {
    const plan = await loadPlan(pool, req.user.businessId);

    if (!plan) {
      return res.status(404).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "No subscription was found for this business.",
      });
    }

    res.setHeader("Cache-Control", "private, no-store");

    return res.json({ success: true, data: await getUsage(plan) });
  } catch (error) {
    console.error("Load plan usage error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load your plan's usage.",
    });
  }
});

// POST /api/subscriptions/checkout
// Body: { planId, billingCycle }
router.post("/checkout", requireAuth, async (req, res) => {
  try {
    const planId = Number(req.body.planId);
    const billingCycle = String(req.body.billingCycle || "").toUpperCase();

    // One payment covers every business on the login.
    const businessId = req.user.billingBusinessId;

    if (
      !Number.isInteger(planId) ||
      planId <= 0 ||
      !["MONTHLY", "ANNUAL"].includes(billingCycle)
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid plan and billing cycle are required.",
      });
    }

    const [plans] = await pool.execute(
      `SELECT
         id,
         plan_key,
         name,
         monthly_price,
         annual_price,
         currency,
         display_order
       FROM subscription_plans
       WHERE id = ? AND is_active = 1
       LIMIT 1`,
      [planId],
    );

    if (!plans.length) {
      return res.status(404).json({
        success: false,
        message: "The selected plan is unavailable.",
      });
    }

    const plan = plans[0];
    const amount = getPlanAmount(plan, billingCycle);

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        message: "The selected plan has an invalid price.",
      });
    }

    const [subscriptions] = await pool.execute(
      `SELECT
         bs.id,
         bs.plan_id,
         bs.status,
         bs.current_period_ends_at,
         sp.display_order
       FROM business_subscriptions bs
       JOIN subscription_plans sp ON sp.id = bs.plan_id
       WHERE bs.business_id = ?
       ORDER BY bs.id DESC
       LIMIT 1`,
      [businessId],
    );

    if (!subscriptions.length) {
      return res.status(400).json({
        success: false,
        message:
          "No subscription record exists for this business. Please contact support.",
      });
    }

    const current = subscriptions[0];
    const samePlan = Number(current.plan_id) === planId;

    // Use the same rule as when the payment arrives. Otherwise, a shop could be
    // allowed to pay for a plan and then have its payment held for review.
    const canStartPaidPlan = !hasPaidTime(current);

    // During a trial, users may subscribe to their existing plan.
    // An active paid user cannot purchase the same plan twice.
    if (samePlan && !canStartPaidPlan) {
      return res.status(400).json({
        success: false,
        message:
          "This plan is already active. You can choose a higher-tier plan or wait until your current paid period ends.",
      });
    }

    // During an active paid subscription, allow upgrades only.
    // During a trial or after expiry, allow selecting an available plan.
    if (
      !canStartPaidPlan &&
      Number(plan.display_order) <= Number(current.display_order)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "You can only upgrade to a higher-tier plan while your paid subscription is active.",
      });
    }

    // The best offer that's on today. Checking it here, not in the browser,
    // means the shop pays the offer price only while the offer is on.
    const deal = bestOffer(await loadLiveOffers(pool), plan, billingCycle);
    const charge = deal ? deal.price : amount;

    const { client, keyId } = getRazorpay();

    const order = await client.orders.create({
      amount: Math.round(charge * 100),
      currency: plan.currency || "INR",
      receipt: `blx_${Date.now()}`,
      notes: {
        business_id: String(businessId),
        plan_id: String(plan.id),
        billing_cycle: billingCycle,
        ...(deal && { offer_id: String(deal.offer.id) }),
      },
    });

    // The offer columns only exist after migration 016, and an offer can only
    // be on after it, so they're only sent with an offer.
    await pool.execute(
      `INSERT INTO subscription_payments
         (
           subscription_id,
           plan_id,
           billing_cycle,
           business_id,
           amount,
           currency,
           payment_status,
           payment_provider,
           provider_order_id${deal ? ", offer_id, list_amount" : ""}
         )
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 'RAZORPAY', ?${deal ? ", ?, ?" : ""})`,
      [
        current.id,
        plan.id,
        billingCycle,
        businessId,
        charge,
        plan.currency || "INR",
        order.id,
        ...(deal ? [deal.offer.id, amount] : []),
      ],
    );

    return res.json({
      success: true,
      payment: {
        keyId,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
      },
      plan: {
        id: Number(plan.id),
        name: plan.name,
        billingCycle,
        amount: charge,
        listAmount: amount,
        offer: deal ? { id: deal.offer.id, name: deal.offer.name } : null,
      },
    });
  } catch (error) {
    console.error("Create subscription checkout error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Unable to start checkout.",
    });
  }
});

// GET /api/subscriptions/public-plans
// Public endpoint: only active plan information is exposed.
router.get("/public-plans", async (req, res) => {
  try {
    const showWhatsApp = await isWhatsAppOn();
    const [rows] = await pool.execute(
      `SELECT
        id,
        plan_key,
        name,
        description,
        monthly_price,
        annual_price,
        currency,
        monthly_invoice_limit,
        features_json,
         limits_json,
         (SELECT tps.limits_json FROM trial_plan_settings tps
           WHERE tps.id = 1) AS trial_limits_json,
         display_order
       FROM subscription_plans
       WHERE is_active = 1
      ORDER BY display_order ASC, id ASC`,
    );

    const offers = await loadLiveOffers(pool);
    const plans = rows.map((plan) => ({
      id: Number(plan.id),
      plan_key: plan.plan_key,
      name: plan.name,
      description: plan.description,
      monthly_price: Number(plan.monthly_price),
      annual_price: Number(plan.annual_price),
      currency: plan.currency,
      monthly_invoice_limit:
        plan.monthly_invoice_limit == null
          ? null
          : Number(plan.monthly_invoice_limit),
      features: getVisibleFeatures(plan.features_json, { showWhatsApp }),
      limits: getShownLimits(plan),
      display_order: Number(plan.display_order),
      offer: planOffer(offers, plan),
    }));

    return res.json({
      success: true,
      plans,
    });
  } catch (error) {
    console.error("Public pricing plans error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load pricing plans.",
    });
  }
});

// POST /api/subscriptions/verify-payment
router.post("/verify-payment", requireAuth, async (req, res) => {
  const {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  } = req.body || {};

  if (!orderId || !paymentId || !signature) {
    return res.status(400).json({
      success: false,
      message: "Payment verification details are incomplete.",
    });
  }

  try {
    const { client, keySecret } = getRazorpay();

    const expectedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    if (!safeStringEqual(expectedSignature, signature)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature.",
      });
    }

    const payment = await client.payments.fetch(paymentId);

    if (payment.status !== "captured" || payment.order_id !== orderId) {
      return res.status(400).json({
        success: false,
        message: "The payment has not been captured successfully.",
      });
    }

    const result = await activateSubscriptionPayment({
      payment,
      businessId: req.user.billingBusinessId,
    });

    // This isn't a success, because the plan hasn't changed. Older versions of
    // the website then tell the customer not to pay again.
    if (result.needsReview) {
      return res.status(202).json({
        success: false,
        code: "PAYMENT_NEEDS_REVIEW",
        message:
          "We received your payment, but your current plan hasn't changed. Balnex needs to review it. Don't pay again.",
      });
    }

    if (result.alreadyProcessed) {
      return res.json({
        success: true,
        message: "This payment has already been verified.",
      });
    }

    return res.json({
      success: true,
      message: "Payment verified and subscription activated.",
      payment: result.payment,
    });
  } catch (error) {
    if (error.status && error.code) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }

    console.error("Verify subscription payment error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify the payment.",
    });
  }
});

// POST /api/subscriptions/webhook/razorpay
// Public, but authenticated by Razorpay's signature over the raw body. It
// activates the plan even if the customer closes the browser after paying.
router.post("/webhook/razorpay", async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!secret || !Buffer.isBuffer(req.rawBody)) {
    console.error("Razorpay webhook is not configured.");
    return res.sendStatus(503);
  }

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(req.rawBody)
    .digest("hex");

  if (!safeStringEqual(expectedSignature, req.get("x-razorpay-signature"))) {
    return res.sendStatus(401);
  }

  if (req.body?.event !== "payment.captured") {
    return res.sendStatus(200);
  }

  const payment = req.body.payload?.payment?.entity;

  try {
    await activateSubscriptionPayment({ payment });
    return res.sendStatus(200);
  } catch (error) {
    console.error("Razorpay webhook activation failed:", {
      code: error.code,
      message: error.message,
      orderId: payment?.order_id,
    });

    // The order is saved just after it is created at Razorpay, so a missing
    // order is worth retrying. So are server problems, such as a missing
    // migration. Other validation failures will not change.
    const permanent =
      error.status &&
      error.status < 500 &&
      error.code !== "PAYMENT_ORDER_NOT_FOUND";

    return res.sendStatus(permanent ? 200 : 500);
  }
});

module.exports = router;
