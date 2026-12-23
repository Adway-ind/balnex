
const pool = require("../config/db");

function requirePlatformFeature(featureKey) {
  const allowedFeatures = ["EMAIL"];

  if (!allowedFeatures.includes(featureKey)) {
    throw new Error(`Invalid platform feature: ${featureKey}`);
  }

  return async (req, res, next) => {
    try {
      const [rows] = await pool.execute(
        `SELECT is_enabled, reason
         FROM platform_feature_controls
         WHERE feature_key = ?
         LIMIT 1`,
        [featureKey]
      );

      // Fail closed if the control is missing.
      if (!rows.length) {
        return res.status(503).json({
          success: false,
          code: "PLATFORM_FEATURE_UNAVAILABLE",
          message: "This service is temporarily unavailable.",
        });
      }

      // Fail closed if the feature is disabled.
      if (Number(rows[0].is_enabled) !== 1) {
        return res.status(503).json({
          success: false,
          code: "PLATFORM_FEATURE_DISABLED",
          feature: featureKey,
          message: "This service has been temporarily disabled by the platform administrator.",
        });
      }

      return next();
    } catch (error) {
      console.error(
        `[PLATFORM FEATURE] ${featureKey} check failed:`,
        error.message
      );

      // Never allow a reminder if availability cannot be verified.
      return res.status(503).json({
        success: false,
        code: "PLATFORM_FEATURE_CHECK_FAILED",
        message: "Unable to verify service availability. Please try again later.",
      });
    }
  };
}

module.exports = requirePlatformFeature;
