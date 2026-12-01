const express = require("express");
const { getShopState } = require("../services/gst/shopState");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const {
  countGstinCheck,
  isGstinAnswer,
} = require("../middleware/countGstinCheck");

const router = express.Router();

router.use(requireAuth);

// =====================================================
// GET /api/settings
// =====================================================

router.get("/", async (req, res) => {
  try {
    const businessId = req.user.businessId;

    await pool.execute(
      `INSERT IGNORE INTO business_settings
       (business_id, invoice_prefix)
       VALUES (?, ?)`,
      [businessId, `BLX${businessId}`],
    );

    const [rows] = await pool.execute(
      `SELECT
        b.id AS business_id,
        b.name AS business_name,
        b.email AS business_email,
        b.phone AS business_phone,
        b.address AS business_address,
        b.logo_url,

        u.id AS user_id,
        u.name AS user_name,
        u.email AS user_email,
        u.role,

        s.invoice_prefix,
        s.next_invoice_number,
        s.default_due_days,

        s.gstin,
        s.gst_registration_type,
        s.gst_legal_name,
        s.gst_trade_name,
        s.gst_registered_address,
        s.gst_verification_status,
        s.gst_verified_at,
        s.gst_verification_provider,
        s.default_tax_rate,

        s.notify_email,
        s.notify_whatsapp,
        s.payment_reminders,

        s.bank_name,
        s.bank_account_holder,
        s.bank_account_number,
        s.bank_ifsc,
        s.bank_branch,
        s.upi_id,
        s.upi_qr_url,
        s.show_payment_details,

        b.state_code AS business_state_code,
        b.state_name AS business_state_name,
        s.state_code AS settings_state_code,
        s.state_name AS settings_state_name
       FROM businesses b

       JOIN users u
         ON u.business_id = b.id
        AND u.id = ?

       JOIN business_settings s
         ON s.business_id = b.id

       WHERE b.id = ?
       LIMIT 1`,
      [req.user.userId, businessId],
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message: "Settings not found.",
      });
    }

    const {
      business_state_code,
      business_state_name,
      settings_state_code,
      settings_state_name,
      ...settings
    } = rows[0];

    return res.json({
      success: true,
      data: {
        ...settings,
        ...getShopState({
          ...settings,
          business_state_code,
          business_state_name,
          settings_state_code,
          settings_state_name,
        }),
      },
    });
  } catch (error) {
    console.error("Get settings error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load settings.",
    });
  }
});

// =====================================================
// PATCH /api/settings/business
// =====================================================

router.patch("/business", async (req, res) => {
  const {
    name,
    email,
    phone,
    address,
    logo_url,
    state_code = null,
    state_name = null,
  } = req.body || {};

  if (typeof name !== "string" || !name.trim() || name.trim().length > 150) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid business name.",
    });
  }

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid business email.",
    });
  }

  if (phone != null && (typeof phone !== "string" || phone.length > 30)) {
    return res.status(400).json({
      success: false,
      message: "Invalid phone number.",
    });
  }

  if (
    address != null &&
    (typeof address !== "string" || address.length > 2000)
  ) {
    return res.status(400).json({
      success: false,
      message: "Address is too long.",
    });
  }

  if (
    logo_url != null &&
    (typeof logo_url !== "string" || logo_url.length > 2048)
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid logo URL.",
    });
  }

  const normalizedStateCode =
    state_code == null || state_code === "" ? null : String(state_code).trim();

  const normalizedStateName =
    state_name == null || state_name === "" ? null : String(state_name).trim();

  if (
    (normalizedStateCode === null) !== (normalizedStateName === null) ||
    (normalizedStateCode !== null &&
      (!/^\d{2}$/.test(normalizedStateCode) ||
        !normalizedStateName ||
        normalizedStateName.length > 100))
  ) {
    return res.status(400).json({
      success: false,
      message: "Please provide a valid state name and GST state code.",
    });
  }

  // Keep the saved state if this request doesn't include one. Older versions
  // of the website leave it out when saving other details.
  const stateWasProvided = Object.prototype.hasOwnProperty.call(
    req.body || {},
    "state_code",
  );

  try {
    await pool.execute(
      `UPDATE businesses b
       LEFT JOIN business_settings s ON s.business_id = b.id
       SET
         b.name = ?,
         b.email = ?,
         b.phone = ?,
         b.address = ?,
         b.logo_url = ?,
         b.state_code = IF(?, ?, b.state_code),
         b.state_name = IF(?, ?, b.state_name),
         s.state_code = IF(?, ?, s.state_code),
         s.state_name = IF(?, ?, s.state_name)
       WHERE b.id = ?`,
      [
        name.trim(),
        email?.trim() || null,
        phone?.trim() || null,
        address?.trim() || null,
        logo_url?.trim() || null,
        stateWasProvided,
        normalizedStateCode,
        stateWasProvided,
        normalizedStateName,
        stateWasProvided,
        normalizedStateCode,
        stateWasProvided,
        normalizedStateName,
        req.user.businessId,
      ],
    );

    return res.json({
      success: true,
      message: "Business profile updated.",
    });
  } catch (error) {
    console.error("Update business error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update business profile.",
    });
  }
});

// =====================================================
// PATCH /api/settings/account
// =====================================================

router.patch("/account", async (req, res) => {
  const { name, email } = req.body || {};

  const cleanName = typeof name === "string" ? name.trim() : "";

  const cleanEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";

  if (
    !cleanName ||
    cleanName.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid name and email.",
    });
  }

  try {
    const [existing] = await pool.execute(
      `SELECT id
       FROM users
       WHERE email = ?
       AND id <> ?
       LIMIT 1`,
      [cleanEmail, req.user.userId],
    );

    if (existing.length) {
      return res.status(409).json({
        success: false,
        message: "This email is already in use.",
      });
    }

    await pool.execute(
      `UPDATE users
       SET name = ?, email = ?
       WHERE id = ? AND business_id = ?`,
      [cleanName, cleanEmail, req.user.userId, req.user.businessId],
    );

    return res.json({
      success: true,
      message: "Account details updated.",
    });
  } catch (error) {
    console.error("Update account error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update account details.",
    });
  }
});

// =====================================================
// PATCH /api/settings/invoice
// =====================================================

router.patch("/invoice", async (req, res) => {
  const { invoice_prefix, default_due_days } = req.body || {};

  if (
    typeof invoice_prefix !== "string" ||
    !/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(invoice_prefix)
  ) {
    return res.status(400).json({
      success: false,
      message: "Use 1–20 uppercase letters, numbers or hyphens for the prefix.",
    });
  }

  if (
    !Number.isInteger(Number(default_due_days)) ||
    Number(default_due_days) < 0 ||
    Number(default_due_days) > 365
  ) {
    return res.status(400).json({
      success: false,
      message: "Default due days must be between 0 and 365.",
    });
  }

  try {
    await pool.execute(
      `INSERT IGNORE INTO business_settings
       (business_id, invoice_prefix)
       VALUES (?, ?)`,
      [req.user.businessId, `BLX${req.user.businessId}`],
    );

    await pool.execute(
      `UPDATE business_settings
       SET invoice_prefix = ?,
           default_due_days = ?
       WHERE business_id = ?`,
      [invoice_prefix, Number(default_due_days), req.user.businessId],
    );

    return res.json({
      success: true,
      message: "Invoice preferences updated.",
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This invoice prefix is already used by another business.",
      });
    }

    console.error("Invoice settings error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update invoice preferences.",
    });
  }
});

// =====================================================
// PATCH /api/settings/tax
// Legacy-compatible tax-rate endpoint.
// =====================================================

router.patch("/tax", async (req, res) => {
  const { gstin, default_tax_rate } = req.body || {};

  if (
    default_tax_rate === undefined ||
    default_tax_rate === null ||
    default_tax_rate === "" ||
    !Number.isFinite(Number(default_tax_rate)) ||
    Number(default_tax_rate) < 0 ||
    Number(default_tax_rate) > 100
  ) {
    return res.status(400).json({
      success: false,
      message: "Tax rate must be between 0 and 100.",
    });
  }

  const hasGstin = Object.prototype.hasOwnProperty.call(
    req.body || {},
    "gstin",
  );

  const cleanGstin =
    typeof gstin === "string" ? gstin.trim().toUpperCase() : gstin;

  if (
    hasGstin &&
    cleanGstin != null &&
    cleanGstin !== "" &&
    (typeof cleanGstin !== "string" ||
      !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(cleanGstin))
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid 15-character GSTIN format.",
    });
  }

  try {
    if (hasGstin) {
      await pool.execute(
        `UPDATE business_settings
         SET gst_legal_name = CASE WHEN gstin <=> ? THEN gst_legal_name ELSE NULL END,
             gst_trade_name = CASE WHEN gstin <=> ? THEN gst_trade_name ELSE NULL END,
             gst_registered_address = CASE WHEN gstin <=> ? THEN gst_registered_address ELSE NULL END,
             gst_verification_status = CASE
               WHEN ? IS NULL THEN 'NOT_REQUIRED'
               WHEN gstin <=> ? THEN gst_verification_status
               ELSE 'NOT_VERIFIED'
             END,
             gst_verified_at = CASE WHEN gstin <=> ? THEN gst_verified_at ELSE NULL END,
             gst_verification_provider = CASE WHEN gstin <=> ? THEN gst_verification_provider ELSE NULL END,
             gst_registration_type = CASE
               WHEN ? IS NULL THEN 'NOT_REGISTERED'
               ELSE 'REGULAR'
             END,
             default_tax_rate = ?,
             gstin = ?
         WHERE business_id = ?`,
        [
          cleanGstin || null,
          cleanGstin || null,
          cleanGstin || null,
          cleanGstin || null,
          cleanGstin || null,
          cleanGstin || null,
          cleanGstin || null,
          cleanGstin || null,
          Number(default_tax_rate).toFixed(2),
          cleanGstin || null,
          req.user.businessId,
        ],
      );
    } else {
      await pool.execute(
        `UPDATE business_settings
         SET default_tax_rate = ?
         WHERE business_id = ?`,
        [Number(default_tax_rate).toFixed(2), req.user.businessId],
      );
    }

    return res.json({
      success: true,
      message:
        "Tax settings updated. Any newly supplied GSTIN remains unverified.",
    });
  } catch (error) {
    console.error("Tax settings error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update tax settings.",
    });
  }
});

// =====================================================
// POST /api/settings/gst/verify
// =====================================================

router.post("/gst/verify", countGstinCheck, async (req, res) => {
  const gstin = String(req.body?.gstin || "")
    .trim()
    .toUpperCase();

  const businessId = req.user.businessId;
  const userId = req.user.userId || req.user.id;

  const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

  if (!gstinRegex.test(gstin)) {
    return res.status(400).json({
      success: false,
      code: "INVALID_GSTIN_FORMAT",
      message: "Enter a valid 15-character GSTIN.",
    });
  }

  const apiKey = process.env.GSTINAPI_API_KEY;

  if (!apiKey) {
    return res.status(503).json({
      success: false,
      code: "GST_API_NOT_CONFIGURED",
      message: "GST verification is not configured.",
    });
  }

  // Log supplier verification attempts separately from customers.
  const writeSupplierGstLog = async ({
    success,
    data = null,
    errorCode = null,
    errorMessage = null,
  }) => {
    try {
      const summary = success
        ? {
            legal_name: data?.legal_name || null,
            trade_name: data?.trade_name || null,
            status: data?.status || null,
            taxpayer_type: data?.taxpayer_type || null,
            state_code: data?.state_code || null,
            is_test: data?.is_test ?? false,
          }
        : null;

      await pool.execute(
        `INSERT INTO gst_verification_logs (
          business_id,
          subject_type,
          subject_id,
          gstin,
          provider_key,
          verification_status,
          response_summary,
          error_code,
          error_message,
          requested_by_user_id
        ) VALUES (?, 'SUPPLIER', NULL, ?, 'gstinapi.in', ?, ?, ?, ?, ?)`,
        [
          businessId,
          gstin,
          success ? "SUCCESS" : "FAILED",
          summary ? JSON.stringify(summary) : null,
          errorCode,
          errorMessage ? String(errorMessage).slice(0, 500) : null,
          Number.isSafeInteger(Number(userId)) && Number(userId) > 0
            ? Number(userId)
            : null,
        ],
      );
    } catch (error) {
      console.error("Supplier GST log error:", error.message);
    }
  };

  try {
    const response = await fetch(
      `https://www.gstinapi.in/v1/gstin/${encodeURIComponent(gstin)}`,
      {
        method: "GET",
        headers: {
          "x-api-key": apiKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15000),
      },
    );

    const body = await response.json().catch(() => ({}));

    if (!response.ok || body?.success !== true) {
      res.locals.gstinChecked = isGstinAnswer(response.status);

      const message =
        body?.message ||
        body?.error ||
        "Unable to verify this GSTIN right now.";

      await writeSupplierGstLog({
        success: false,
        errorCode: `GST_API_HTTP_${response.status}`,
        errorMessage: message,
      });

      return res
        .status(
          response.status >= 400 && response.status <= 599
            ? response.status
            : 502,
        )
        .json({
          success: false,
          code: "GST_API_ERROR",
          message,
        });
    }

    const raw = body.data || {};

    const returnedGstin = String(raw.gstin || body.gstin || "")
      .trim()
      .toUpperCase();

    if (returnedGstin !== gstin) {
      await writeSupplierGstLog({
        success: false,
        errorCode: "GST_API_RESPONSE_MISMATCH",
        errorMessage: "Provider returned a different GSTIN.",
      });

      return res.status(502).json({
        success: false,
        code: "GST_API_RESPONSE_MISMATCH",
        message: "The provider returned an unexpected GSTIN.",
      });
    }

    const isTest = body.test === true;

    const data = {
      gstin: returnedGstin,
      legal_name: raw.legal_name || null,
      trade_name: raw.trade_name || null,
      status: raw.status || null,
      taxpayer_type: raw.taxpayer_type || null,
      business_constitution: raw.business_constitution || null,
      registration_date: raw.registration_date || null,
      cancellation_date: raw.cancellation_date || null,
      state_code: raw.state_code || null,
      state_jurisdiction: raw.state_jurisdiction || null,
      address: raw.address || null,
      address_details: raw.address_details || null,
      city: raw.city || raw.address_details?.city || null,
      pincode: raw.pincode || raw.address_details?.pincode || null,
      nature_of_business: raw.nature_of_business || null,
      block_status: raw.block_status || null,
    };

    if (!data.legal_name && !data.trade_name) {
      await writeSupplierGstLog({
        success: false,
        errorCode: "GST_API_INCOMPLETE_RESPONSE",
        errorMessage: "Provider returned incomplete business details.",
      });

      return res.status(502).json({
        success: false,
        code: "GST_API_INCOMPLETE_RESPONSE",
        message: "GST provider returned incomplete business details.",
      });
    }

    const isActive =
      String(data.status || "")
        .trim()
        .toLowerCase() === "active";

    res.locals.gstinChecked = true;

    await writeSupplierGstLog({
      success: true,
      data: {
        ...data,
        is_test: isTest,
      },
    });

    const verified = isActive && !isTest;

    return res.json({
      success: true,
      message: verified
        ? "Business GSTIN verified successfully."
        : isTest
          ? "Sandbox lookup only. This is not a real verification."
          : "GSTIN found, but its registration is not active.",
      verification_status: isTest ? "TEST" : verified ? "VERIFIED" : "INACTIVE",
      is_active: isActive,
      is_test: isTest,
      provider: "gstinapi.in",
      data,
    });
  } catch (error) {
    console.error("Supplier GST verification error:", error);

    const message =
      error.name === "TimeoutError" || error.name === "AbortError"
        ? "GST verification timed out. Please try again."
        : "Could not connect to the GST verification service.";

    await writeSupplierGstLog({
      success: false,
      errorCode: "GST_API_NETWORK_ERROR",
      errorMessage: message,
    });

    return res.status(502).json({
      success: false,
      code: "GST_API_NETWORK_ERROR",
      message,
    });
  }
});

// =====================================================
// PATCH /api/settings/gst
// =====================================================

router.patch("/gst", async (req, res) => {
  const {
    gst_registration_type,
    gstin = null,
    gst_legal_name = null,
    gst_trade_name = null,
    gst_registered_address = null,
    state_code = null,
    state_name = null,
    default_tax_rate,
  } = req.body || {};

  const registrationType = gst_registration_type;
  const businessId = req.user.businessId;

  const cleanGstin =
    typeof gstin === "string" ? gstin.trim().toUpperCase() : gstin;

  const cleanLegalName =
    typeof gst_legal_name === "string" ? gst_legal_name.trim() : "";

  const cleanTradeName =
    typeof gst_trade_name === "string" ? gst_trade_name.trim() : null;

  const cleanAddress =
    typeof gst_registered_address === "string"
      ? gst_registered_address.trim()
      : "";

  const cleanStateCode =
    state_code == null || state_code === "" ? null : String(state_code).trim();

  const cleanStateName =
    typeof state_name === "string" ? state_name.trim() : "";

  const reject = (status, code, message) => {
    const error = new Error(message);
    error.statusCode = status;
    error.code = code;
    throw error;
  };

  if (
    !["NOT_REGISTERED", "REGULAR", "COMPOSITION"].includes(registrationType)
  ) {
    return res.status(400).json({
      success: false,
      code: "INVALID_GST_REGISTRATION_TYPE",
      message: "Invalid GST registration type.",
    });
  }

  let taxRate = null;

  if (default_tax_rate !== undefined) {
    if (
      default_tax_rate === null ||
      default_tax_rate === "" ||
      !Number.isFinite(Number(default_tax_rate)) ||
      Number(default_tax_rate) < 0 ||
      Number(default_tax_rate) > 100
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_TAX_RATE",
        message: "Tax rate must be between 0 and 100.",
      });
    }

    taxRate = Number(default_tax_rate).toFixed(2);
  }

  if (registrationType === "NOT_REGISTERED") {
    if (cleanGstin) {
      return res.status(400).json({
        success: false,
        code: "GSTIN_NOT_ALLOWED",
        message: "A non-GST-registered business cannot save a GSTIN.",
      });
    }
  } else {
    const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

    if (typeof cleanGstin !== "string" || !gstinPattern.test(cleanGstin)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_GSTIN_FORMAT",
        message: "Enter a valid 15-character GSTIN.",
      });
    }

    if (
      !cleanLegalName ||
      cleanLegalName.length > 255 ||
      !cleanAddress ||
      cleanAddress.length > 2000
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_GST_BUSINESS_DETAILS",
        message: "Legal name and registered address are required.",
      });
    }

    if (
      !/^\d{2}$/.test(cleanStateCode || "") ||
      !cleanStateName ||
      cleanStateName.length > 100 ||
      cleanGstin.slice(0, 2) !== cleanStateCode
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_GST_STATE",
        message: "State code must match the first two GSTIN digits.",
      });
    }

    if (cleanTradeName && cleanTradeName.length > 255) {
      return res.status(400).json({
        success: false,
        code: "INVALID_GST_TRADE_NAME",
        message: "Trade name must not exceed 255 characters.",
      });
    }
  }

  let connection;
  let transactionStarted = false;

  try {
    connection = await pool.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    await connection.execute(
      `INSERT IGNORE INTO business_settings
       (business_id, invoice_prefix)
       VALUES (?, ?)`,
      [businessId, `BLX${businessId}`],
    );

    let verificationStatus = "NOT_REQUIRED";
    let verifiedAt = null;
    let verificationProvider = null;

    if (registrationType !== "NOT_REGISTERED") {
      const [logs] = await connection.execute(
        `SELECT
           id,
           verification_status,
           response_summary,
           created_at
         FROM gst_verification_logs
         WHERE business_id = ?
           AND subject_type = 'SUPPLIER'
           AND gstin = ?
           AND provider_key = 'gstinapi.in'
         ORDER BY id DESC
         LIMIT 1`,
        [businessId, cleanGstin],
      );

      const latestLog = logs[0];

      let summary = null;

      try {
        const rawSummary = latestLog?.response_summary;

        summary =
          typeof rawSummary === "string"
            ? JSON.parse(rawSummary)
            : rawSummary || null;
      } catch {
        summary = null;
      }

      const verificationTime = latestLog?.created_at
        ? new Date(latestLog.created_at).getTime()
        : NaN;

      const verificationAge = Date.now() - verificationTime;

      const isRecentlyVerified =
        latestLog?.verification_status === "SUCCESS" &&
        String(summary?.status || "")
          .trim()
          .toLowerCase() === "active" &&
        summary?.is_test === false &&
        Number.isFinite(verificationTime) &&
        verificationAge >= 0 &&
        verificationAge <= 24 * 60 * 60 * 1000;

      if (!isRecentlyVerified) {
        reject(
          400,
          "GST_VERIFICATION_REQUIRED",
          "Verify this GSTIN successfully before saving. Verification must be active and recent.",
        );
      }

      const taxpayerType = String(summary?.taxpayer_type || "")
        .trim()
        .toLowerCase();

      const isComposition = taxpayerType.includes("composition");
      const isRegular = taxpayerType.includes("regular") && !isComposition;

      if (!isComposition && !isRegular) {
        reject(
          400,
          "GST_TAXPAYER_TYPE_UNAVAILABLE",
          "The GST provider did not return a recognized taxpayer type. Please verify again.",
        );
      }

      if (registrationType === "COMPOSITION" && !isComposition) {
        reject(
          400,
          "GST_REGISTRATION_TYPE_MISMATCH",
          "The verified GSTIN belongs to a Regular taxpayer, not a Composition taxpayer.",
        );
      }

      if (registrationType === "REGULAR" && !isRegular) {
        reject(
          400,
          "GST_REGISTRATION_TYPE_MISMATCH",
          "The verified GSTIN belongs to a Composition taxpayer, not a Regular taxpayer.",
        );
      }

      verificationStatus = "VERIFIED";
      verifiedAt = latestLog.created_at;
      verificationProvider = "gstinapi.in";
    }

    if (registrationType === "NOT_REGISTERED") {
      await connection.execute(
        `UPDATE business_settings
         SET gst_registration_type = 'NOT_REGISTERED',
             gstin = NULL,
             gst_legal_name = NULL,
             gst_trade_name = NULL,
             gst_registered_address = NULL,
             gst_verification_status = 'NOT_REQUIRED',
             gst_verified_at = NULL,
             gst_verification_provider = NULL,
             default_tax_rate = COALESCE(?, default_tax_rate)
         WHERE business_id = ?`,
        [taxRate, businessId],
      );
    } else {
      await connection.execute(
        `UPDATE business_settings
         SET gst_registration_type = ?,
             gstin = ?,
             gst_legal_name = ?,
             gst_trade_name = ?,
             gst_registered_address = ?,
             gst_verification_status = ?,
             gst_verified_at = ?,
             gst_verification_provider = ?,
             default_tax_rate = COALESCE(?, default_tax_rate)
         WHERE business_id = ?`,
        [
          registrationType,
          cleanGstin,
          cleanLegalName,
          cleanTradeName || null,
          cleanAddress,
          verificationStatus,
          verifiedAt,
          verificationProvider,
          taxRate,
          businessId,
        ],
      );

      await connection.execute(
        `UPDATE businesses b
         LEFT JOIN business_settings s ON s.business_id = b.id
         SET b.state_code = ?, b.state_name = ?,
             s.state_code = ?, s.state_name = ?
         WHERE b.id = ?`,
        [
          cleanStateCode,
          cleanStateName,
          cleanStateCode,
          cleanStateName,
          businessId,
        ],
      );
    }

    await connection.commit();
    transactionStarted = false;

    return res.json({
      success: true,
      message: "Business GST settings saved successfully.",
      data: {
        gst_registration_type: registrationType,
        gstin: registrationType === "NOT_REGISTERED" ? null : cleanGstin,
        gst_verification_status: verificationStatus,
        gst_verified_at: verifiedAt,
        gst_verification_provider: verificationProvider,
        default_tax_rate: taxRate,
      },
    });
  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback().catch(() => {});
      transactionStarted = false;
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }

    console.error("Update GST settings error:", error);

    return res.status(500).json({
      success: false,
      code: "GST_SETTINGS_UPDATE_FAILED",
      message: "Unable to update GST registration settings.",
    });
  } finally {
    if (connection) connection.release();
  }
});

// =====================================================
// PATCH /api/settings/payment
// =====================================================

router.patch("/payment", async (req, res) => {
  const {
    bank_name,
    bank_account_holder,
    bank_account_number,
    bank_ifsc,
    bank_branch,
    upi_id,
    upi_qr_url,
    show_payment_details,
  } = req.body || {};

  const fieldLimits = {
    bank_name: 150,
    bank_account_holder: 150,
    bank_account_number: 34,
    bank_ifsc: 11,
    bank_branch: 150,
    upi_id: 100,
    upi_qr_url: 2048,
  };

  const clean = {};

  for (const [field, maxLength] of Object.entries(fieldLimits)) {
    const value = req.body?.[field];

    if (value !== undefined && value !== null && typeof value !== "string") {
      return res.status(400).json({
        success: false,
        message: `${field} must be text.`,
      });
    }

    const normalized = typeof value === "string" ? value.trim() : "";

    if (normalized.length > maxLength) {
      return res.status(400).json({
        success: false,
        message: `${field} cannot exceed ${maxLength} characters.`,
      });
    }

    clean[field] = normalized || null;
  }

  if (typeof show_payment_details !== "boolean") {
    return res.status(400).json({
      success: false,
      message: "Show payment details must be true or false.",
    });
  }

  if (
    clean.bank_ifsc &&
    !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean.bank_ifsc.toUpperCase())
  ) {
    return res.status(400).json({
      success: false,
      message: "Please enter a valid IFSC code.",
    });
  }

  if (clean.bank_ifsc) {
    clean.bank_ifsc = clean.bank_ifsc.toUpperCase();
  }

  if (clean.upi_qr_url) {
    try {
      const parsedUrl = new URL(clean.upi_qr_url);

      if (parsedUrl.protocol !== "https:") {
        throw new Error("HTTPS required");
      }
    } catch {
      return res.status(400).json({
        success: false,
        message: "QR image URL must be a valid HTTPS URL.",
      });
    }
  }

  try {
    const businessId = req.user.businessId;

    await pool.execute(
      `INSERT IGNORE INTO business_settings
       (business_id, invoice_prefix)
       VALUES (?, ?)`,
      [businessId, `BLX${businessId}`],
    );

    await pool.execute(
      `UPDATE business_settings
       SET bank_name = ?,
           bank_account_holder = ?,
           bank_account_number = ?,
           bank_ifsc = ?,
           bank_branch = ?,
           upi_id = ?,
           upi_qr_url = ?,
           show_payment_details = ?
       WHERE business_id = ?`,
      [
        clean.bank_name,
        clean.bank_account_holder,
        clean.bank_account_number,
        clean.bank_ifsc,
        clean.bank_branch,
        clean.upi_id,
        clean.upi_qr_url,
        show_payment_details ? 1 : 0,
        businessId,
      ],
    );

    return res.json({
      success: true,
      message: "Payment details updated successfully.",
    });
  } catch (error) {
    console.error("Payment settings update error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update payment details.",
    });
  }
});

// =====================================================
// PATCH /api/settings/notifications
// =====================================================

router.patch("/notifications", async (req, res) => {
  const { notify_email, notify_whatsapp, payment_reminders } = req.body || {};

  if (
    typeof notify_email !== "boolean" ||
    typeof notify_whatsapp !== "boolean" ||
    typeof payment_reminders !== "boolean"
  ) {
    return res.status(400).json({
      success: false,
      message: "Notification preferences must be true or false.",
    });
  }

  try {
    await pool.execute(
      `UPDATE business_settings
       SET notify_email = ?,
           notify_whatsapp = ?,
           payment_reminders = ?
       WHERE business_id = ?`,
      [
        notify_email ? 1 : 0,
        notify_whatsapp ? 1 : 0,
        payment_reminders ? 1 : 0,
        req.user.businessId,
      ],
    );

    return res.json({
      success: true,
      message: "Notification preferences updated.",
    });
  } catch (error) {
    console.error("Notification settings error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update notification preferences.",
    });
  }
});

// =====================================================
// PATCH /api/settings/password
// =====================================================

router.patch("/password", async (req, res) => {
  const { current_password, new_password } = req.body || {};

  if (
    typeof current_password !== "string" ||
    typeof new_password !== "string" ||
    new_password.length < 8 ||
    new_password.length > 72
  ) {
    return res.status(400).json({
      success: false,
      message: "New password must contain 8 to 72 characters.",
    });
  }

  try {
    const [users] = await pool.execute(
      `SELECT password_hash
       FROM users
       WHERE id = ? AND business_id = ?
       LIMIT 1`,
      [req.user.userId, req.user.businessId],
    );

    if (
      !users.length ||
      !(await bcrypt.compare(current_password, users[0].password_hash))
    ) {
      return res.status(401).json({
        success: false,
        message: "Current password is incorrect.",
      });
    }

    const passwordHash = await bcrypt.hash(new_password, 12);

    await pool.execute(
      `UPDATE users
       SET password_hash = ?,
           token_version = token_version + 1
       WHERE id = ? AND business_id = ?`,
      [passwordHash, req.user.userId, req.user.businessId],
    );

    return res.json({
      success: true,
      message: "Password updated successfully.",
    });
  } catch (error) {
    console.error("Password update error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update password.",
    });
  }
});

module.exports = router;
