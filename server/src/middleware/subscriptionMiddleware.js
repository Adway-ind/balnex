const pool = require("../config/db");
const { planHasFeature } = require("../config/plans");
const { loadPlan } = require("../services/planLimits");

async function loadBusinessSubscription(businessId) {
  if (!Number.isSafeInteger(Number(businessId)) || Number(businessId) <= 0) {
    return null;
  }

  return loadPlan(pool, businessId);
}async function requireActiveSubscription(req, res, next) {
  try {
    // requireAuth must run first.
    if (!req.user || !req.user.businessId) {
      return res.status(401).json({
        success: false,
        code: "AUTHENTICATION_REQUIRED",
        message: "Please sign in to continue.",
      });
    }

    const subscription = await loadBusinessSubscription(req.user.businessId);

    if (!subscription) {
      return res.status(403).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "No subscription was found for this business.",
      });
    }

    if (!Number(subscription.subscription_valid)) {
      return res.status(403).json({
        success: false,
        code: "SUBSCRIPTION_INACTIVE",
        message:
          "Your subscription has expired or is inactive. Please review your subscription options.",
      });
    }

    req.subscription = subscription;
    return next();
  } catch (error) {
    console.error("Subscription validation error:", error.message);

    return res.status(500).json({
      success: false,
      code: "SUBSCRIPTION_CHECK_FAILED",
      message: "Unable to verify your subscription.",
    });
  }
}

function requireFeature(featureName) {
  return (req, res, next) => {
    if (!req.subscription) {
      return res.status(500).json({
        success: false,
        code: "SUBSCRIPTION_CHECK_MISSING",
        message: "Run requireActiveSubscription before requireFeature.",
      });
    }

    if (typeof featureName !== "string" || !featureName.trim()) {
      return res.status(500).json({
        success: false,
        message: "Invalid feature configuration.",
      });
    }

    const included = planHasFeature(req.subscription, featureName);if (!included) {
      return res.status(403).json({
        success: false,
        code: "FEATURE_NOT_INCLUDED",
        feature: featureName,
        message: `Your current plan does not include ${featureName}. Please upgrade your plan.`,
      });
    }

    return next();
  };
}

module.exports = {
  loadBusinessSubscription,
  requireActiveSubscription,
  requireFeature,
};
