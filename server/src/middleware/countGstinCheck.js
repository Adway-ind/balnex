const { loadBusinessSubscription } = require("./subscriptionMiddleware");
const { areLimitsOn, replyToLimit, useOne } = require("../services/planLimits");

// The provider answered, so these count. Any other error, such as the provider
// being unavailable or out of credit, isn't the shop's fault.
const ANSWERS = new Set([400, 404, 422]);

/** Return true if the provider gave an answer about the GSTIN. */
const isGstinAnswer = (status) => ANSWERS.has(Number(status));

/**
 * Count a GSTIN check towards the shop's limit. A request counts once, even if
 * the provider is tried more than once.
 *
 * The route must set `res.locals.gstinChecked = true` when the provider answers.
 * Otherwise, the check is given back when the route replies.
 */
async function countGstinCheck(req, res, next) {
  let release;

  try {
    const plan = await loadBusinessSubscription(req.user.businessId);

    // Before the new limits are on, nothing changes.
    if (plan && !areLimitsOn(plan)) return next();

    if (!plan || Number(plan.subscription_valid) !== 1) {
      return res.status(403).json({
        success: false,
        code: "SUBSCRIPTION_INACTIVE",
        message: "You need an active plan or trial to check a GSTIN.",
      });
    }

    release = await useOne(plan, "gstin_checks");
  } catch (error) {
    if (replyToLimit(error, res)) return undefined;

    console.error("GSTIN limit check error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to check your plan's limit. Try again.",
    });
  }

  // Routes always reply this way, even if the client has gone.
  const sendJson = res.json.bind(res);

  res.json = (body) => {
    res.json = sendJson;

    if (res.locals.gstinChecked) return sendJson(body);

    // This never fails, so the reply is always sent.
    release().then(() => sendJson(body));
    return res;
  };

  return next();
}

module.exports = { countGstinCheck, isGstinAnswer };
