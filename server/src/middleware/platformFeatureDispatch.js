const pool = require("../config/db");
const { isFeatureReleased } = require("../config/product");
const { isWhatsAppTestShop } = require("../config/whatsappAccess");

const ALLOWED_FEATURES = ["AI_CALLS", "WHATSAPP", "EMAIL"];

async function acquirePlatformFeatureDispatch(
  featureKey,
  { businessId = null } = {},
) {
  if (!ALLOWED_FEATURES.includes(featureKey)) {
    throw new Error(`Invalid platform feature: ${featureKey}`);
  }

  if (!isFeatureReleased(featureKey)) {
    throw Object.assign(new Error("This service is not available yet."), {
      status: 503,
      code: "PLATFORM_FEATURE_NOT_RELEASED",
    });
  }

  // Test shops do not use the platform switch, so there is nothing to lock.
  if (featureKey === "WHATSAPP" && isWhatsAppTestShop(businessId)) {
    return async () => {};
  }

  const connection = await pool.getConnection();

  let transactionStarted = false;
  let released = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;


    const [rows] = await connection.execute(
      `SELECT is_enabled
   FROM platform_feature_controls
   WHERE feature_key = ?
   LIMIT 1
   LOCK IN SHARE MODE`,
      [featureKey],
    );


    if (!rows.length || Number(rows[0].is_enabled) !== 1) {
      const error = new Error(
        "This service has been temporarily disabled by the platform administrator.",
      );

      error.status = 503;
      error.code = rows.length
        ? "PLATFORM_FEATURE_DISABLED"
        : "PLATFORM_FEATURE_UNAVAILABLE";

      throw error;
    }

    return async function releaseDispatch() {
      if (released) return;
      released = true;

      try {
        await connection.rollback();
        connection.release();
      } catch (error) {
        console.error(
          `[PLATFORM DISPATCH] Rollback failed for ${featureKey}:`,
          error.message,
        );

        // Destroy instead of returning an uncertain connection to the pool.
        connection.destroy();
      }
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error(
          `[PLATFORM DISPATCH] Rollback failed for ${featureKey}:`,
          rollbackError.message,
        );

        connection.destroy();
        throw error;
      }
    }

    connection.release();
    throw error;
  }
}

module.exports = acquirePlatformFeatureDispatch;
