const express = require("express");
const pool = require("../config/db");

const {
  requirePlatformAdmin,
  requireSuperAdmin,
} = require("../middleware/platformAdminAuthMiddleware");

const router = express.Router();

const ALLOWED_FEATURES = ["EMAIL"];

router.use(requirePlatformAdmin);
router.use(requireSuperAdmin);

// GET /api/platform-admin/emergency-controls
router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT feature_key, is_enabled, reason, updated_by, updated_at
       FROM platform_feature_controls
       WHERE feature_key = 'EMAIL'
       ORDER BY feature_key ASC`,
    );

    return res.json({
      success: true,
      data: rows,
    });
  } catch (error) {
    console.error("[EMERGENCY CONTROLS] Fetch failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load emergency controls.",
    });
  }
});

// PATCH /api/platform-admin/emergency-controls/:feature

router.patch("/:feature", async (req, res) => {
  const feature = String(req.params.feature || "").toUpperCase();

  if (!ALLOWED_FEATURES.includes(feature)) {
    return res.status(400).json({
      success: false,
      message: "Invalid emergency control.",
    });
  }

  const { is_enabled, reason } = req.body || {};

  if (typeof is_enabled !== "boolean") {
    return res.status(400).json({
      success: false,
      message: "is_enabled must be a boolean value.",
    });
  }

  if (
    reason !== undefined &&
    reason !== null &&
    (typeof reason !== "string" || reason.trim().length > 500)
  ) {
    return res.status(400).json({
      success: false,
      message: "Reason must be a string of 500 characters or fewer.",
    });
  }

  const cleanReason = is_enabled
    ? null
    : typeof reason === "string"
      ? reason.trim()
      : "";

  if (!is_enabled && !cleanReason) {
    return res.status(400).json({
      success: false,
      message: "A reason is required when disabling a feature.",
    });
  }

  let connection = null;
  let connectionDestroyed = false;
  let transactionStarted = false;

  try {
    connection = await pool.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    const [rows] = await connection.execute(
      `SELECT feature_key, is_enabled, reason
       FROM platform_feature_controls
       WHERE feature_key = ?
       LIMIT 1
       FOR UPDATE`,
      [feature],
    );

    if (!rows.length) {
      await connection.rollback();
      transactionStarted = false;

      return res.status(404).json({
        success: false,
        message: "Emergency control was not found.",
      });
    }

    const previous = rows[0];
    const previousEnabled = Number(previous.is_enabled) === 1;

    if (
      previousEnabled === is_enabled &&
      (previous.reason || null) === cleanReason
    ) {
      await connection.commit();
      transactionStarted = false;

      return res.json({
        success: true,
        message: `${feature} is already ${is_enabled ? "enabled" : "disabled"}.`,
        data: {
          feature_key: feature,
          is_enabled,
          reason: cleanReason,
        },
      });
    }

    await connection.execute(
      `UPDATE platform_feature_controls
       SET is_enabled = ?,
           reason = ?,
           updated_by = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE feature_key = ?`,
      [is_enabled ? 1 : 0, cleanReason, req.platformAdmin.id, feature],
    );

    const auditMetadata = JSON.stringify({
      feature_key: feature,
      previous_is_enabled: previousEnabled,
      new_is_enabled: is_enabled,
      reason: cleanReason,
    });

    await connection.execute(
      `INSERT INTO admin_audit_logs
       (
         platform_admin_id,
         action_key,
         target_type,
         target_id,
         ip_address,
         user_agent,
         metadata_text
       )
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        req.platformAdmin.id,
        "platform_feature.updated",
        "PLATFORM_FEATURE",
        feature,
        req.ip || null,
        String(req.headers["user-agent"] || "").slice(0, 500) || null,
        auditMetadata,
      ],
    );

    await connection.commit();
    transactionStarted = false;

    return res.json({
      success: true,
      message: `${feature} has been ${is_enabled ? "enabled" : "disabled"}.`,
      data: {
        feature_key: feature,
        is_enabled,
        reason: cleanReason,
      },
    });
  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
        transactionStarted = false;
      } catch (rollbackError) {
        console.error(
          "[EMERGENCY CONTROLS] Rollback failed:",
          rollbackError.message,
        );

        try {
          connection.destroy();
          connectionDestroyed = true;
        } catch (destroyError) {
          console.error(
            "[EMERGENCY CONTROLS] Connection destroy failed:",
            destroyError.message,
          );
        }
      }
    }

    console.error("[EMERGENCY CONTROLS] Update failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to update emergency control.",
    });
  } finally {
    if (connection && !connectionDestroyed) {
      connection.release();
    }
  }
});

module.exports = router;
