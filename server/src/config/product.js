// Length of the free trial for every sign-up method.
const TRIAL_DAYS = 7;

// AI calls are planned for a later release. They stay off unless the server
// opts in, and the platform admin control must also be enabled.
function isFeatureReleased(featureKey) {
  if (featureKey !== "AI_CALLS") return true;

  return process.env.AI_CALLS_ENABLED === "true";
}

module.exports = { TRIAL_DAYS, isFeatureReleased };
