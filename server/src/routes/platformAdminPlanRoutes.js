
const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");
const { FEATURE_CODES, getVisibleFeatures } = require("../config/plans");
const {
  LIMITS,
  LIMIT_KEYS,
  PLAN_LIMIT_KEYS,
  DEFAULT_TRIAL_LIMITS,
  checkLimits,
  readLimits,
} = require("../config/planLimits");
const { getPlanLimits, keepLoweredLimits } = require("../services/planLimits");

const router = express.Router();

router.use(requirePlatformAdmin);

function requireAnyPermission(...permissionKeys) {
  return (req, res, next) => {
    const permissions = req.platformAdmin?.permissions || [];

    if (!permissionKeys.some((key) => permissions.includes(key))) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
      });
    }

    next();
  };
}

/** Return a problem with the access codes sent, or "" if they're valid. */
const checkFeatureCodes = (codes) =>
  Array.isArray(codes) &&
  new Set(codes).size === codes.length &&
  codes.every((code) => FEATURE_CODES.includes(code))
    ? ""
    : `feature_codes can only include each of these once: ${FEATURE_CODES.join(", ")}.`;

function readCodes(value) {
  try {
    const codes = JSON.parse(value ?? "null");
    return Array.isArray(codes) ? codes : null;
  } catch {
    return null;
  }
}

function validatePlan(body, creating = false) {
  const errors = [];

  if (
    creating &&
    (typeof body.plan_key !== "string" ||
      !/^[a-zA-Z0-9_-]{2,50}$/.test(body.plan_key.trim()))
  ) {
    errors.push("plan_key must be 2–50 letters, numbers, underscores or hyphens.");
  }

  if (
    typeof body.name !== "string" ||
    !body.name.trim() ||
    body.name.trim().length > 100
  ) {
    errors.push("name is required and must be at most 100 characters.");
  }

  for (const field of ["monthly_price", "annual_price"]) {
    const value = body[field];

    if (
      value === undefined ||
      value === null ||
      value === "" ||
      !Number.isFinite(Number(value)) ||
      Number(value) < 0 ||
      Number(value) > 9999999999.99
    ) {
      errors.push(`${field} must be a valid non-negative price.`);
    }
  }

  if (
    body.description != null &&
    (typeof body.description !== "string" ||
      body.description.length > 500)
  ) {
    errors.push("description must be at most 500 characters.");
  }

  if (
    body.currency !== undefined &&
    (typeof body.currency !== "string" ||
      !/^[A-Z]{3}$/.test(body.currency))
  ) {
    errors.push("currency must be a three-letter uppercase currency code.");
  }

  if (
    body.monthly_invoice_limit !== undefined &&
    body.monthly_invoice_limit !== null &&
    (!Number.isSafeInteger(Number(body.monthly_invoice_limit)) ||
      Number(body.monthly_invoice_limit) < 0 ||
      Number(body.monthly_invoice_limit) > 2147483647)
  ) {
    errors.push("monthly_invoice_limit must be a non-negative integer or null.");
  }

  if (
    body.features !== undefined &&
    (!Array.isArray(body.features) ||
      body.features.length > 100 ||
      !body.features.every(
        (feature) =>
          typeof feature === "string" &&
          feature.trim().length > 0 &&
          feature.length <= 200
      ))
  ) {
    errors.push("features must be an array of up to 100 text items.");
  }

  if (
    body.display_order !== undefined &&
    (!Number.isSafeInteger(Number(body.display_order)) ||
      Math.abs(Number(body.display_order)) > 1000000)
  ) {
    errors.push("display_order must be a valid integer.");
  }

  // Older admin panels don't send these, so they stay the same.
  if (body.limits !== undefined) {
    const problem = checkLimits(body.limits, PLAN_LIMIT_KEYS);
    if (problem) errors.push(problem);
  }

  if (body.feature_codes !== undefined) {
    const problem = checkFeatureCodes(body.feature_codes);
    if (problem) errors.push(problem);
  }

  return errors;
}

function serializePlan({ limits_json, feature_codes_json, ...row }) {
  const { invoices: _invoices, ...limits } = getPlanLimits({
    ...row,
    limits_json,
  });
  return {
    ...row,
    monthly_price: Number(row.monthly_price),
    annual_price: Number(row.annual_price),
    monthly_invoice_limit:
      row.monthly_invoice_limit === null
        ? null
        : Number(row.monthly_invoice_limit),
    is_active: Boolean(Number(row.is_active)),
    display_order: Number(row.display_order),
    features: getVisibleFeatures(row.features_json),
    limits,
    // null means that access still uses the feature names.
    feature_codes: readCodes(feature_codes_json)?.filter((code) =>
      FEATURE_CODES.includes(code),
    ) ?? null,
  };
}

async function audit(req, actionKey, targetId, metadata) {
  await writeAdminAuditLog({
    adminId: req.platformAdmin.id,
    actionKey,
    targetType: "subscription_plan",
    targetId,
    req,
    metadata,
  });
}

// GET /api/platform-admin/plans
router.get(
  "/",
  requireAdminPermission("plans.read"),
  async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT id, plan_key, name, description,
                monthly_price, annual_price, currency,
                monthly_invoice_limit, features_json,
                limits_json, feature_codes_json,
                is_active, display_order, created_at, updated_at
         FROM subscription_plans
         ORDER BY display_order ASC, id ASC`
      );

      return res.json({
        success: true,
        plans: rows.map(serializePlan),
        // So the admin panel doesn't need its own lists.
        limit_options: LIMIT_KEYS.map((key) => ({
          key,
          label: LIMITS[key].label,
          period: LIMITS[key].period,
        })),
        feature_code_options: FEATURE_CODES,
      });
    } catch (error) {
      console.error("List subscription plans error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Unable to load subscription plans.",
      });
    }
  }
);

// POST /api/platform-admin/plans
router.post(
  "/",
  requireAnyPermission("plans.create", "plans.manage"),
  async (req, res) => {
    const errors = validatePlan(req.body || {}, true);

    if (errors.length) {
      return res.status(400).json({
        success: false,
        message: "Please correct the plan details.",
        errors,
      });
    }

    const body = req.body;
    const planKey = body.plan_key.trim().toUpperCase();
    const name = body.name.trim();
    const description = body.description?.trim() || null;
    const currency = body.currency || "INR";
    const features = JSON.stringify(body.features || []);
    const invoiceLimit =
      body.monthly_invoice_limit === undefined
        ? null
        : body.monthly_invoice_limit === null
          ? null
          : Number(body.monthly_invoice_limit);
    const displayOrder = Number(body.display_order ?? 0);

    try {
      const [result] = await pool.execute(
        `INSERT INTO subscription_plans
          (plan_key, name, description, monthly_price, annual_price,
           currency, monthly_invoice_limit, features_json, display_order,
           limits_json, feature_codes_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          planKey,
          name,
          description,
          Number(body.monthly_price),
          Number(body.annual_price),
          currency,
          invoiceLimit,
          features,
          displayOrder,
          body.limits ? JSON.stringify(body.limits) : null,
          body.feature_codes ? JSON.stringify(body.feature_codes) : null,
        ]
      );

      await audit(req, "plans.create", result.insertId, {
        plan_key: planKey,
        name,
      });

      return res.status(201).json({
        success: true,
        message: "Subscription plan created.",
        planId: result.insertId,
      });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          success: false,
          message: "A plan with this plan_key already exists.",
        });
      }

      console.error("Create subscription plan error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Unable to create the subscription plan.",
      });
    }
  }
);

// GET /api/platform-admin/plans/trial
router.get("/trial", requireAdminPermission("plans.read"), async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT limits_json, feature_codes_json, updated_at
         FROM trial_plan_settings
        WHERE id = 1`
    );

    return res.json({
      success: true,
      // null means that the new limits aren't on yet.
      trial: rows.length
        ? {
            limits: readLimits(rows[0].limits_json, DEFAULT_TRIAL_LIMITS),
            feature_codes:
              readCodes(rows[0].feature_codes_json)?.filter((code) =>
                FEATURE_CODES.includes(code),
              ) || [],
            updated_at: rows[0].updated_at,
          }
        : null,
    });
  } catch (error) {
    console.error("Load trial settings error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load the trial settings.",
    });
  }
});

// PUT /api/platform-admin/plans/trial
// This must come before /:id. Changes also apply to current trials.
router.put(
  "/trial",
  requireAnyPermission("plans.update", "plans.manage"),
  async (req, res) => {
    const { limits, feature_codes: codes } = req.body || {};
    const problem = checkLimits(limits, LIMIT_KEYS) || checkFeatureCodes(codes);

    if (problem) {
      return res.status(400).json({ success: false, message: problem });
    }

    try {
      // This can't add the row, because that would turn the new limits on.
      const [result] = await pool.execute(
        `UPDATE trial_plan_settings
            SET limits_json = ?, feature_codes_json = ?
          WHERE id = 1`,
        [JSON.stringify(limits), JSON.stringify(codes)]
      );

      if (!result.affectedRows) {
        return res.status(409).json({
          success: false,
          code: "PLAN_LIMITS_NOT_ON",
          message: "The new plan limits aren't on yet.",
        });
      }

      await audit(req, "plans.update_trial", 1, { limits, feature_codes: codes });

      return res.json({ success: true, message: "Trial settings updated." });
    } catch (error) {
      console.error("Update trial settings error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to update the trial settings.",
      });
    }
  }
);

// PUT /api/platform-admin/plans/:id
router.put(
  "/:id",
  requireAnyPermission("plans.update", "plans.manage"),
  async (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid plan ID.",
      });
    }

    const errors = validatePlan(req.body || {}, false);

    if (errors.length) {
      return res.status(400).json({
        success: false,
        message: "Please correct the plan details.",
        errors,
      });
    }

    const body = req.body;
    let connection;

    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [existing] = await connection.execute(
        `SELECT id, monthly_invoice_limit, limits_json, feature_codes_json
           FROM subscription_plans
          WHERE id = ?
          LIMIT 1
          FOR UPDATE`,
        [id]
      );

      if (!existing.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,
          message: "Subscription plan not found.",
        });
      }

      const next = {
        monthly_invoice_limit:
          body.monthly_invoice_limit === undefined ||
          body.monthly_invoice_limit === null
            ? null
            : Number(body.monthly_invoice_limit),
        limits_json: body.limits
          ? JSON.stringify(body.limits)
          : existing[0].limits_json,
        feature_codes_json: body.feature_codes
          ? JSON.stringify(body.feature_codes)
          : existing[0].feature_codes_json,
      };
      const before = getPlanLimits(existing[0]);
      const after = getPlanLimits(next);
      const shopsKeepingLimits = await keepLoweredLimits(connection, {
        planId: id,
        before,
        after,
      });

      const [result] = await connection.execute(
        `UPDATE subscription_plans
         SET name = ?,
             description = ?,
             monthly_price = ?,
             annual_price = ?,
             currency = ?,
             monthly_invoice_limit = ?,
             features_json = ?,
             display_order = ?,
             limits_json = ?,
             feature_codes_json = ?
         WHERE id = ?`,
        [
          body.name.trim(),
          body.description?.trim() || null,
          Number(body.monthly_price),
          Number(body.annual_price),
          body.currency || "INR",
          next.monthly_invoice_limit,
          JSON.stringify(body.features || []),
          Number(body.display_order ?? 0),
          next.limits_json,
          next.feature_codes_json,
          id,
        ]
      );

      await connection.commit();

      await audit(req, "plans.update", id, {
        name: body.name.trim(),
        limits_before: before,
        limits_after: after,
        shops_keeping_old_limits: shopsKeepingLimits,
      });

      return res.json({
        success: true,
        message: "Subscription plan updated.",
        shops_keeping_old_limits: shopsKeepingLimits,
        changed: result.affectedRows > 0,
      });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});

      console.error("Update subscription plan error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to update the subscription plan.",
      });
    } finally {
      if (connection) connection.release();
    }
  }
);

// PATCH /api/platform-admin/plans/:id/status
router.patch(
  "/:id/status",
  requireAnyPermission("plans.activate", "plans.manage"),
  async (req, res) => {
    const id = Number(req.params.id);
    const isActive = req.body?.is_active;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof isActive !== "boolean"
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid plan ID and boolean is_active value.",
      });
    }

    try {
      const [result] = await pool.execute(
        "UPDATE subscription_plans SET is_active = ? WHERE id = ?",
        [isActive ? 1 : 0, id]
      );

      if (!result.affectedRows) {
        const [rows] = await pool.execute(
          "SELECT id FROM subscription_plans WHERE id = ? LIMIT 1",
          [id]
        );

        if (!rows.length) {
          return res.status(404).json({
            success: false,
            message: "Subscription plan not found.",
          });
        }
      }

      await audit(
        req,
        isActive ? "plans.activate" : "plans.deactivate",
        id,
        { is_active: isActive }
      );

      return res.json({
        success: true,
        message: isActive ? "Plan activated." : "Plan deactivated.",
      });
    } catch (error) {
      console.error("Change plan status error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Unable to change the plan status.",
      });
    }
  }
);

module.exports = router;
