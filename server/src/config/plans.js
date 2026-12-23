// Plan order: Basic, Pro, Premium. Prices, invoice limits and features are
// saved in subscription_plans.
//
// Access uses the fixed codes saved for each plan (feature_codes_json), so
// renaming a feature in the admin area doesn't change access.
//
// Plans without saved codes still use these names, which must match the
// features saved in features_json.
const PLAN_FEATURES = {
  ANALYTICS: "Reports and analytics",
  AUTOMATIC_REMINDERS: "Automated email reminders",
  COMPANIES: "Company management",
};

const FEATURE_CODES = Object.keys(PLAN_FEATURES);
const RETIRED_FEATURES = new Set([
  "whatsapppaymentreminders",
  "aivoicepaymentreminders",
  "aipaypercall",
]);

const normalize = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

function parsePlanFeatures(value) {
  let features = value;

  if (typeof features === "string") {
    try {
      features = JSON.parse(features);
    } catch {
      return [];
    }
  }

  return Array.isArray(features)
    ? features.filter((feature) => typeof feature === "string")
    : [];
}

/**
 * Return true if the plan includes one of PLAN_FEATURES. Missing or invalid
 * lists never give access. Trials have their own codes, if they're loaded.
 */
function planHasFeature(plan, feature) {
  const codes =
    plan?.status === "TRIALING" && plan.trial_feature_codes_json != null
      ? plan.trial_feature_codes_json
      : plan?.feature_codes_json;

  if (codes != null) {
    return parsePlanFeatures(codes).some(
      (code) => PLAN_FEATURES[code] === feature,
    );
  }

  return parsePlanFeatures(plan?.features_json).some(
    (item) => normalize(item) === normalize(feature),
  );
}

/**
 * Return the shop's plan features to show. Trials also get the names of their
 * extra features, because older websites and apps use names to check access.
 */
function getShopFeatures(plan, options) {
  const features = parsePlanFeatures(plan.features_json);
  const extra =
    plan.status === "TRIALING"
      ? getFeatureCodes(plan)
          .map((code) => PLAN_FEATURES[code])
          .filter(
            (name) =>
              !features.some((item) => normalize(item) === normalize(name)),
          )
      : [];

  return getVisibleFeatures([...features, ...extra], options);
}

/** Return the codes for everything the plan includes. */
const getFeatureCodes = (plan) =>
  FEATURE_CODES.filter((code) => planHasFeature(plan, PLAN_FEATURES[code]));

// Old plans may still contain features that have been retired.
function getVisibleFeatures(value) {
  return parsePlanFeatures(value).filter(
    (feature) => !RETIRED_FEATURES.has(normalize(feature)),
  );
}

module.exports = {
  FEATURE_CODES,
  PLAN_FEATURES,
  getFeatureCodes,
  getShopFeatures,
  planHasFeature,
  getVisibleFeatures,
};
