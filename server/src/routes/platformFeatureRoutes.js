const express = require("express");
const pool = require("../config/db");
const { isFeatureReleased } = require("../config/product");
const { isWhatsAppTestShop } = require("../config/whatsappAccess");

const router = express.Router();

// GET /api/platform-features/status
router.get("/status", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT feature_key, is_enabled, reason
       FROM platform_feature_controls
       WHERE feature_key IN ('AI_CALLS', 'WHATSAPP', 'EMAIL')`
    );

    const data = {};

    for (const key of ["AI_CALLS", "WHATSAPP", "EMAIL"]) {
      const feature = rows.find((row) => row.feature_key === key);

      data[key] = {
        is_enabled:
          (key === "WHATSAPP" && isWhatsAppTestShop(req.user.businessId)) ||
          (isFeatureReleased(key) && Number(feature?.is_enabled) === 1),
        reason: feature?.reason || null,
      };
    }

    return res.json({ success: true, data });
  } catch (error) {
    console.error("Platform feature status error:", error.message);

    return res.status(503).json({
      success: false,
      message: "Unable to verify service availability.",
    });
  }
});

module.exports = router;