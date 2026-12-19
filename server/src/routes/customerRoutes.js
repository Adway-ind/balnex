const express = require("express");

const router = express.Router();
const { MAX_ADDRESS_LENGTH, readAddress } = require("../services/address");

const pool = require("../config/db");
const { getAdvancesByCustomer } = require("../services/customerAdvances");

const { requireAuth } = require("../middleware/authMiddleware");

const {
  loadBusinessSubscription,

  requireActiveSubscription,

  requireFeature,
} = require("../middleware/subscriptionMiddleware");

const { PLAN_FEATURES, planHasFeature } = require("../config/plans");

const {
  countGstinCheck,
  isGstinAnswer,
} = require("../middleware/countGstinCheck");

const {
  lockPlan,
  replyToLimit,
  requireRoom,
  withLockedPlan,
} = require("../services/planLimits");

const isValidEmail = (email) =>
  typeof email === "string" &&
  email.length <= 255 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Check Company management only when creating a company.

function requireCompanyFeatureForBody(req, res, next) {
  if (req.body?.customer_type !== "COMPANY") {
    return next();
  }

  return requireFeature(PLAN_FEATURES.COMPANIES)(req, res, next);
}

// Allow read-only customer access when a subscription exists,

// even if it has expired. Company access remains plan-restricted.

async function requireCompanyFeatureForQuery(req, res, next) {
  try {
    const subscription = await loadBusinessSubscription(req.user.businessId);

    if (!subscription) {
      return res.status(403).json({
        success: false,

        code: "SUBSCRIPTION_REQUIRED",

        message: "No subscription was found for this business.",
      });
    }

    // Make plan features available to the company-feature check.

    req.subscription = subscription;

    if (req.query.type === "COMPANY") {
      return requireFeature(PLAN_FEATURES.COMPANIES)(req, res, next);
    }

    if (
      !req.query.type &&
      !planHasFeature(subscription, PLAN_FEATURES.COMPANIES)
    ) {
      req.query.type = "INDIVIDUAL";
    }

    return next();
  } catch (error) {
    console.error("Customer subscription access error:", error.message);

    return res.status(500).json({
      success: false,

      code: "SUBSCRIPTION_CHECK_FAILED",

      message: "Unable to verify customer access.",
    });
  }
}

// Check the actual database record before allowing an update.

async function requireCompanyFeatureForCustomerParam(req, res, next) {
  try {
    const customerId = Number(req.params.id);

    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return res.status(400).json({
        success: false,

        message: "Invalid customer ID",
      });
    }

    const [rows] = await pool.execute(
      `SELECT customer_type

       FROM customers

       WHERE id = ?

         AND business_id = ?

         AND deleted_at IS NULL

       LIMIT 1`,

      [customerId, req.user.businessId],
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,

        message: "Customer not found or has been deleted",
      });
    }

    if (rows[0].customer_type === "COMPANY") {
      return requireFeature(PLAN_FEATURES.COMPANIES)(req, res, next);
    }

    return next();
  } catch (error) {
    console.error("Company feature validation error:", error.message);

    return res.status(500).json({
      success: false,

      message: "Unable to verify customer access.",
    });
  }
}

// Validate and normalize GST state fields.

function normalizeCustomerState(state_code, state_name) {
  const normalizedStateCode =
    state_code == null || state_code === "" ? null : String(state_code).trim();

  const normalizedStateName =
    state_name == null || state_name === "" ? null : String(state_name).trim();

  if (
    (normalizedStateCode === null) !== (normalizedStateName === null) ||
    (normalizedStateCode !== null &&
      (!/^\d{2}$/.test(normalizedStateCode) ||
        normalizedStateName.length === 0 ||
        normalizedStateName.length > 100))
  ) {
    return {
      valid: false,

      state_code: null,

      state_name: null,
    };
  }

  return {
    valid: true,

    state_code: normalizedStateCode,

    state_name: normalizedStateName,
  };
}

const BILLING_ADDRESS_ERROR = `The address must be text with up to ${MAX_ADDRESS_LENGTH} characters.`;

const CUSTOMER_GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function normalizeCustomerGst(body = {}) {
  const normalizeText = (value) => {
    if (value == null) return null;
    if (typeof value !== "string") return value;

    const trimmed = value.trim();
    return trimmed || null;
  };

  const gstin = normalizeText(body.gstin)?.toUpperCase() || null;

  const legalName = normalizeText(body.gst_legal_name);
  const tradeName = normalizeText(body.gst_trade_name);
  const registeredAddress = normalizeText(body.gst_registered_address);

  for (const [field, value, maxLength] of [
    ["GST legal name", legalName, 255],
    ["GST trade name", tradeName, 255],
    ["GST registered address", registeredAddress, 2000],
  ]) {
    if (
      value !== null &&
      (typeof value !== "string" || value.length > maxLength)
    ) {
      return {
        valid: false,
        message: `${field} must be a string with a maximum length of ${maxLength}.`,
      };
    }
  }

  // Customer without GST registration
  if (!gstin) {
    if (legalName || tradeName || registeredAddress) {
      return {
        valid: false,
        message: "GST details cannot be saved without a GSTIN.",
      };
    }

    return {
      valid: true,
      gstin: null,
      gst_legal_name: null,
      gst_trade_name: null,
      gst_registered_address: null,
    };
  }

  // Validate GSTIN format
  if (!CUSTOMER_GSTIN_REGEX.test(gstin)) {
    return {
      valid: false,
      message: "Please provide a valid 15-character GSTIN.",
    };
  }

  return {
    valid: true,
    gstin,
    gst_legal_name: legalName,
    gst_trade_name: tradeName,
    gst_registered_address: registeredAddress,
  };
}

router.use(requireAuth);

// =====================================================

// GET /api/customers/deletion-history

// List deleted customers and companies.

// =====================================================

router.get("/deletion-history", requireActiveSubscription, async (req, res) => {
  try {
    const hasCompanyFeature = planHasFeature(
      req.subscription,
      PLAN_FEATURES.COMPANIES,
    );

    const [history] = await pool.execute(
      `SELECT

         id,
         customer_id,
         customer_name,
         customer_phone,
         customer_email,
         customer_type,
         whatsapp_consent,
         deleted_by,
         deletion_reason,
         deleted_at,
         restored_at

       FROM customer_deletion_history

       WHERE business_id = ?

         ${hasCompanyFeature ? "" : "AND customer_type = 'INDIVIDUAL'"}

       ORDER BY deleted_at DESC, id DESC`,

      [req.user.businessId],
    );

    return res.json({ success: true, data: history });
  } catch (error) {
    console.error("Get deletion history error:", error.message);

    return res.status(500).json({
      success: false,

      message: "Failed to fetch customers deletion history",
    });
  }
});

// =====================================================

// GET /api/customers/search

// Server-side paginated customer search.

// =====================================================

router.get("/search", requireCompanyFeatureForQuery, async (req, res) => {
  try {
    const search = String(req.query.search || "").trim();

    const page = Number.parseInt(req.query.page, 10) || 1;

    const requestedLimit = Number.parseInt(req.query.limit, 10) || 20;

    if (search.length > 100) {
      return res.status(400).json({
        success: false,

        message: "Search term cannot exceed 100 characters.",
      });
    }

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(requestedLimit) ||
      requestedLimit < 1
    ) {
      return res.status(400).json({
        success: false,

        message: "Invalid pagination parameters.",
      });
    }

    const limit = Math.min(requestedLimit, 50);

    const offset = (page - 1) * limit;

    if (!Number.isSafeInteger(offset)) {
      return res.status(400).json({
        success: false,

        message: "Invalid pagination offset.",
      });
    }

    const requestedType = req.query.type;

    if (
      requestedType !== undefined &&
      !["COMPANY", "INDIVIDUAL"].includes(requestedType)
    ) {
      return res.status(400).json({
        success: false,

        message: "Invalid customer type.",
      });
    }

    const customerType = requestedType || null;

    const searchPattern = `%${search}%`;

    const whereClause = `

      WHERE c.business_id = ?

        AND c.deleted_at IS NULL

        AND (? IS NULL OR c.customer_type = ?)

        AND (

          ? = ''

          OR c.name LIKE ?

          OR c.phone LIKE ?

          OR c.gstin LIKE ?

        )

    `;

    const params = [
      req.user.businessId,

      customerType,

      customerType,

      search,

      searchPattern,

      searchPattern,

      searchPattern,
    ];

    const [[countRow]] = await pool.execute(
      `SELECT COUNT(*) AS total

       FROM customers c

       ${whereClause}`,

      params,
    );

    const [customers] = await pool.execute(
      `SELECT

    c.id,

    c.name,

    c.phone,

    c.email,

    c.customer_type,

    c.state_code,

    c.state_name,

    c.gstin,

    c.gst_legal_name,

    c.gst_trade_name,

    c.gst_registered_address,
    c.billing_address,
    c.gst_verification_status,

    c.gst_verified_at,

    c.gst_verification_provider

       FROM customers c

       ${whereClause}

       ORDER BY c.name ASC, c.id ASC

       LIMIT ? OFFSET ?`,

      [...params, limit, offset],
    );

    const total = Number(countRow.total);

    return res.json({
      success: true,

      data: customers,

      pagination: {
        page,

        limit,

        total,

        totalPages: Math.ceil(total / limit),

        hasMore: offset + customers.length < total,
      },
    });
  } catch (error) {
    console.error("Invoice customer search error:", error.message);

    return res.status(500).json({
      success: false,

      message: "Failed to search customers.",
    });
  }
});

// =====================================================

// GSTIN lookup using gstinapi.in

// POST /api/customers/gst-lookup

// Retrieves details only. Does not create/update a customer.

// =====================================================

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function getGstinProviderError(status, providerBody) {
  const providerMessage =
    typeof providerBody?.error === "string" ? providerBody.error : null;

  switch (status) {
    case 400:
      return {
        code: "INVALID_GSTIN",

        message: providerMessage || "The GSTIN format is invalid.",
      };

    case 401:
      return {
        code: "GST_API_UNAUTHORIZED",

        message:
          "GST verification is not configured correctly. Please contact support.",
      };

    case 402:
      return {
        code: "GST_API_CREDITS_EXHAUSTED",

        message:
          "GST verification credits are exhausted. Please contact the Balnex administrator.",
      };

    case 403:
      return {
        code: "GST_API_ACCOUNT_DISABLED",

        message:
          "The GST verification provider account is disabled. Please contact support.",
      };

    case 404:
      return {
        code: "GSTIN_NOT_FOUND",

        message: "This GSTIN was not found in the GST database.",
      };

    case 429:
      return {
        code: "GST_API_RATE_LIMIT",

        message:
          "GST verification is temporarily rate limited. Please try again shortly.",
      };

    case 502:

    case 503:

    case 504:
      return {
        code: "GST_API_UNAVAILABLE",

        message:
          "The GST verification service is temporarily unavailable. Please try again.",
      };

    default:
      return {
        code: "GST_API_ERROR",

        message: providerMessage || "Unable to verify this GSTIN right now.",
      };
  }
}

// Save verification attempt in the database.

async function writeGstVerificationLog({
  businessId,

  gstin,

  success,

  data = null,

  errorCode = null,

  errorMessage = null,

  userId = null,
}) {
  try {
    const summary = success
      ? {
          legal_name: data?.legal_name || null,

          trade_name: data?.trade_name || null,

          status: data?.status || null,

          block_status: data?.block_status || null,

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

  ) VALUES (?, 'CUSTOMER', NULL, ?, 'gstinapi.in', ?, ?, ?, ?, ?)`,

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
    // A logging failure must not invalidate a successful provider lookup.

    console.error("GST verification log error:", error.message);
  }
}

// =====================================================

// POST /api/customers/gst-lookup

// =====================================================

router.post(
  "/gst-lookup",
  requireActiveSubscription,
  countGstinCheck,
  async (req, res) => {
  const gstin = String(req.body?.gstin || "")
    .trim()

    .toUpperCase();

  if (!GSTIN_REGEX.test(gstin)) {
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

      message: "GST verification is not configured yet.",
    });
  }

  const url = `https://www.gstinapi.in/v1/gstin/${encodeURIComponent(gstin)}`;

  let providerResponse;

  let providerBody;

  let lastError;

  // Retry temporary errors only.

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      providerResponse = await fetch(url, {
        method: "GET",

        headers: {
          "x-api-key": apiKey,

          Accept: "application/json",
        },

        signal: AbortSignal.timeout(15000),
      });

      providerBody = await providerResponse.json().catch(() => ({}));

      if (
        (providerResponse.status === 429 || providerResponse.status === 502) &&
        attempt < 3
      ) {
        const retryAfter = Number(providerResponse.headers.get("retry-after"));

        const delayMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 5000)
            : 500 * 2 ** (attempt - 1);

        await new Promise((resolve) => setTimeout(resolve, delayMs));

        continue;
      }

      break;
    } catch (error) {
      lastError = error;

      if (attempt < 3) {
        await new Promise((resolve) =>
          setTimeout(resolve, 500 * 2 ** (attempt - 1)),
        );
      }
    }
  }

  if (!providerResponse) {
    const message =
      lastError?.name === "TimeoutError" || lastError?.name === "AbortError"
        ? "GST verification timed out. Please try again."
        : "Could not connect to the GST verification service.";

    await writeGstVerificationLog({
      businessId: req.user.businessId,

      gstin,

      success: false,

      errorCode: "GST_API_NETWORK_ERROR",

      errorMessage: message,

      userId: req.user.id || req.user.userId,
    });

    return res.status(502).json({
      success: false,

      code: "GST_API_NETWORK_ERROR",

      message,
    });
  }

  if (!providerResponse.ok || providerBody?.success !== true) {
    res.locals.gstinChecked = isGstinAnswer(providerResponse.status);
    const providerError = getGstinProviderError(
      providerResponse.status,

      providerBody,
    );

    await writeGstVerificationLog({
      businessId: req.user.businessId,

      gstin,

      success: false,

      errorCode: providerError.code,

      errorMessage: providerError.message,

      userId: req.user.id || req.user.userId,
    });

    const httpStatus =
      providerResponse.status >= 400 && providerResponse.status <= 599
        ? providerResponse.status
        : 502;

    return res.status(httpStatus).json({
      success: false,

      code: providerError.code,

      message: providerError.message,
    });
  }

  const raw = providerBody.data || {};

  const returnedGstin = String(raw.gstin || providerBody.gstin || "")
    .trim()

    .toUpperCase();

  if (returnedGstin !== gstin) {
    await writeGstVerificationLog({
      businessId: req.user.businessId,

      gstin,

      success: false,

      errorCode: "GST_API_RESPONSE_MISMATCH",

      errorMessage: "The provider returned a different GSTIN.",

      userId: req.user.id || req.user.userId,
    });

    return res.status(502).json({
      success: false,

      code: "GST_API_RESPONSE_MISMATCH",

      message: "The GST verification provider returned an unexpected result.",
    });
  }

  const isTest = providerBody.test === true;

  const normalizedData = {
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

  const isActive =
    String(normalizedData.status || "")
      .trim()

      .toLowerCase() === "active";

  if (!normalizedData.legal_name && !normalizedData.trade_name) {
    await writeGstVerificationLog({
      businessId: req.user.businessId,

      gstin,

      success: false,

      errorCode: "GST_API_INCOMPLETE_RESPONSE",

      errorMessage:
        "The provider response did not contain taxpayer name details.",

      userId: req.user.id || req.user.userId,
    });

    return res.status(502).json({
      success: false,

      code: "GST_API_INCOMPLETE_RESPONSE",

      message:
        "The GST verification provider returned incomplete business details.",
    });
  }

  res.locals.gstinChecked = true;

  await writeGstVerificationLog({
    businessId: req.user.businessId,

    gstin,

    success: true,

    data: {
      ...normalizedData,

      is_test: isTest,
    },

    userId: req.user.id || req.user.userId,
  });

  return res.json({
    success: true,

    message: isTest
      ? "Sandbox GSTIN lookup successful. This is not a real taxpayer verification."
      : "GSTIN details retrieved successfully.",

    verification_status: isTest ? "TEST" : isActive ? "VERIFIED" : "INACTIVE",

    is_test: isTest,

    registration_status: normalizedData.status,

    is_active: isActive,

    provider: "gstinapi.in",

    data: {
      ...normalizedData,

      is_test: isTest,
    },

    credits_remaining: providerBody.credits_remaining ?? null,

    free_remaining: providerBody.free_remaining ?? null,
  });
  },
);

// =====================================================

// GET /api/customers

// List customers with invoice and payment totals.

// =====================================================

router.get("/", requireCompanyFeatureForQuery, async (req, res) => {
  try {
    const requestedType = req.query.type;

    if (
      requestedType !== undefined &&
      !["COMPANY", "INDIVIDUAL"].includes(requestedType)
    ) {
      return res.status(400).json({
        success: false,

        message: "Invalid customer type",
      });
    }

    const customerType = requestedType || null;

    const [customers] = await pool.execute(
      `SELECT

         c.id,

         c.name,

         c.phone,

         c.email,

         c.whatsapp_consent,

         c.voice_call_consent,

         c.customer_type,

         c.created_at,

         c.gstin,

         c.gst_legal_name,

         c.gst_trade_name,

         c.gst_registered_address,
    c.billing_address,
    c.gst_verification_status,

         c.gst_verified_at,

         c.gst_verification_provider,

         c.state_code,

         c.state_name,

         COALESCE(i.total_billed, 0) AS total_billed,

         COALESCE(p.total_paid, 0) AS total_paid,

         COALESCE(i.total_billed, 0) -

           COALESCE(p.total_paid, 0) AS outstanding_balance

       FROM customers c

       LEFT JOIN (

         SELECT customer_id, SUM(total_amount) AS total_billed

         FROM invoices

         WHERE business_id = ?
           AND status <> 'CANCELLED'

         GROUP BY customer_id

       ) i ON i.customer_id = c.id

       LEFT JOIN (

         SELECT inv.customer_id, SUM(pay.amount) AS total_paid

         FROM payments pay

         JOIN invoices inv ON inv.id = pay.invoice_id

         WHERE inv.business_id = ?

         GROUP BY inv.customer_id

       ) p ON p.customer_id = c.id

       WHERE c.business_id = ?

         AND c.deleted_at IS NULL

         AND (? IS NULL OR c.customer_type = ?)

       ORDER BY c.created_at DESC`,

      [
        req.user.businessId,

        req.user.businessId,

        req.user.businessId,

        customerType,

        customerType,
      ],
    );

    const advances = await getAdvancesByCustomer(pool, req.user.businessId);

    for (const customer of customers) {
      customer.advance_balance = advances.get(Number(customer.id)) || 0;
    }

    return res.json({ success: true, data: customers });
  } catch (error) {
    console.error("List customers error:", error.message);

    return res.status(500).json({
      success: false,

      message: "Failed to fetch customers",
    });
  }
});

router.post(
  "/",

  requireActiveSubscription,

  requireCompanyFeatureForBody,

  async (req, res) => {
    try {
      const {
        name,

        phone,

        email = null,

        customer_type = "INDIVIDUAL",

        state_code = null,

        state_name = null,

        whatsapp_consent = false,

        voice_call_consent = false,
      } = req.body;

      // Required fields

      if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof phone !== "string" ||
        !phone.trim()
      ) {
        return res.status(400).json({
          success: false,

          message: "Customer name and phone number are required.",
        });
      }

      // Customer type

      if (!["INDIVIDUAL", "COMPANY"].includes(customer_type)) {
        return res.status(400).json({
          success: false,

          message: "Invalid customer type.",
        });
      }

      // Consent validation

      if (
        typeof whatsapp_consent !== "boolean" ||
        typeof voice_call_consent !== "boolean"
      ) {
        return res.status(400).json({
          success: false,

          message: "Consent fields must be true or false.",
        });
      }

      // Email validation

      if (email !== null && typeof email !== "string") {
        return res.status(400).json({
          success: false,

          message: "Email must be a string or null.",
        });
      }

      const normalizedEmail = typeof email === "string" ? email.trim() : "";

      if (normalizedEmail && !isValidEmail(normalizedEmail)) {
        return res.status(400).json({
          success: false,

          message: "Please provide a valid email address.",
        });
      }

      // State validation

      const state = normalizeCustomerState(state_code, state_name);

      if (!state.valid) {
        return res.status(400).json({
          success: false,

          message: "Please provide a valid state name and GST state code.",
        });
      }

      // GST validation

      const billingAddress = readAddress(req.body.billing_address);

      if (billingAddress === undefined) {
        return res.status(400).json({
          success: false,
          message: BILLING_ADDRESS_ERROR,
        });
      }

      const gst = normalizeCustomerGst(req.body);

      if (!gst.valid) {
        return res.status(400).json({
          success: false,

          message: gst.message,
        });
      }

      async function getVerifiedCustomerGst(businessId, gstin) {
        if (!gstin) {
          return {
            verified: false,

            verifiedAt: null,

            provider: null,
          };
        }

        const [rows] = await pool.execute(
          `

  SELECT

    id,

    created_at,

    verification_status,

    response_summary

  FROM gst_verification_logs

  WHERE business_id = ?

    AND subject_type = 'CUSTOMER'

    AND gstin = ?

    AND provider_key = 'gstinapi.in'

    AND created_at >= NOW() - INTERVAL 24 HOUR

  ORDER BY id DESC

  LIMIT 1

`,

          [businessId, gstin],
        );

        if (!rows.length) {
          return {
            verified: false,

            verifiedAt: null,

            provider: null,
          };
        }

        if (rows[0].verification_status !== "SUCCESS") {
          return {
            verified: false,

            verifiedAt: null,

            provider: null,
          };
        }

        let summary;

        try {
          summary = JSON.parse(rows[0].response_summary || "{}");
        } catch {
          return {
            verified: false,

            verifiedAt: null,

            provider: null,
          };
        }

        const isActive =
          String(summary.status || "")
            .trim()

            .toLowerCase() === "active";

        const isTest = summary.is_test === true;

        if (!isActive || isTest) {
          return {
            verified: false,

            verifiedAt: null,

            provider: null,
          };
        }

        return {
          verified: true,

          verifiedAt: rows[0].created_at,

          provider: "gstinapi.in",
        };
      }

      const gstVerification = await getVerifiedCustomerGst(
        req.user.businessId,

        gst.gstin,
      );

      // Create customer

      const [result] = await withLockedPlan(
        req.user.businessId,
        async (connection, checkRoom) => {
          await checkRoom("customers");

          return connection.execute(
        `INSERT INTO customers (

          business_id,

          name,

          phone,

          email,

          gstin,

          gst_legal_name,

          gst_trade_name,

          gst_registered_address,
          billing_address,
          gst_verification_status,
          gst_verified_at,
          gst_verification_provider,
          state_code,
          state_name,
          whatsapp_consent,
          voice_call_consent,
          customer_type
        ) VALUES (
  ?, ?, ?, ?, ?, ?, ?, ?, ?,

  ?, ?, ?,

  ?, ?, ?, ?, ?

)`,

        [
          req.user.businessId,

          name.trim(),

          phone.trim(),

          normalizedEmail || null,

          gst.gstin,

          gst.gst_legal_name,

          gst.gst_trade_name,

          gst.gst_registered_address,
          billingAddress,
          gstVerification.verified ? "VERIFIED" : "NOT_VERIFIED",

          gstVerification.verified ? gstVerification.verifiedAt : null,

          gstVerification.verified ? gstVerification.provider : null,

          state.state_code,

          state.state_name,

          whatsapp_consent ? 1 : 0,

          voice_call_consent ? 1 : 0,

          customer_type,
        ],
      );
        },
      );

      return res.status(201).json({
        success: true,

        message: "Customer created successfully.",

        data: {
          id: result.insertId,

          name: name.trim(),

          phone: phone.trim(),

          email: normalizedEmail || null,

          ...gst,
          billing_address: billingAddress,
          gst_verification_status: gstVerification.verified
            ? "VERIFIED"
            : "NOT_VERIFIED",

          state_code: state.state_code,

          state_name: state.state_name,

          whatsapp_consent,

          voice_call_consent,

          customer_type,
        },
      });
    } catch (error) {
      if (replyToLimit(error, res)) return;

      console.error("Create customer error:", error);

      return res.status(500).json({
        success: false,

        message: "Failed to create customer.",
      });
    }
  },
);

// =====================================================

// POST /api/customers

// Create an individual customer or company.

// =====================================================

// Resolve a recent successful, active, non-test GSTIN lookup for this business.
async function getVerifiedCustomerGstForUpdate(businessId, gstin) {
  if (!gstin) return { verified: false, verifiedAt: null, provider: null };
  const [rows] = await pool.execute(
    `SELECT created_at, verification_status, response_summary
     FROM gst_verification_logs
     WHERE business_id = ? AND subject_type = 'CUSTOMER' AND gstin = ?
       AND provider_key = 'gstinapi.in'
       AND created_at >= NOW() - INTERVAL 24 HOUR
     ORDER BY id DESC LIMIT 1`,
    [businessId, gstin],
  );
  if (!rows.length || rows[0].verification_status !== "SUCCESS") {
    return { verified: false, verifiedAt: null, provider: null };
  }
  let summary;
  try {
    summary = JSON.parse(rows[0].response_summary || "{}");
  } catch {
    return { verified: false, verifiedAt: null, provider: null };
  }
  const active =
    String(summary.status || "")
      .trim()
      .toLowerCase() === "active";
  if (!active || summary.is_test === true) {
    return { verified: false, verifiedAt: null, provider: null };
  }
  return {
    verified: true,
    verifiedAt: rows[0].created_at,
    provider: "gstinapi.in",
  };
}

router.put(
  "/:id",

  requireActiveSubscription,

  requireCompanyFeatureForCustomerParam,

  async (req, res) => {
    try {
      const customerId = Number(req.params.id);

      if (!Number.isSafeInteger(customerId) || customerId <= 0) {
        return res.status(400).json({
          success: false,

          message: "Invalid customer ID",
        });
      }

      const {
        name,

        phone,

        email = null,

        whatsapp_consent = false,

        voice_call_consent = false,

        state_code,

        state_name,
      } = req.body;

      if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof phone !== "string" ||
        !phone.trim()
      ) {
        return res.status(400).json({
          success: false,

          message: "Customer name and phone number are required",
        });
      }

      if (
        typeof whatsapp_consent !== "boolean" ||
        typeof voice_call_consent !== "boolean"
      ) {
        return res.status(400).json({
          success: false,

          message: "Consent fields must be true or false.",
        });
      }

      if (email !== null && typeof email !== "string") {
        return res.status(400).json({
          success: false,

          message: "Email must be a string or null",
        });
      }

      const normalizedEmail = typeof email === "string" ? email.trim() : "";

      if (normalizedEmail && !isValidEmail(normalizedEmail)) {
        return res.status(400).json({
          success: false,

          message: "Please provide a valid email address",
        });
      }

      const stateWasProvided =
        Object.prototype.hasOwnProperty.call(req.body, "state_code") ||
        Object.prototype.hasOwnProperty.call(req.body, "state_name");

      const state = normalizeCustomerState(state_code, state_name);

      if (stateWasProvided && !state.valid) {
        return res.status(400).json({
          success: false,

          message: "Please provide a valid state name and GST state code.",
        });
      }

      // Older apps don't send this, and must not clear it.
      const addressWasProvided = Object.prototype.hasOwnProperty.call(
        req.body,
        "billing_address",
      );
      const billingAddress = readAddress(req.body.billing_address);

      if (billingAddress === undefined) {
        return res.status(400).json({
          success: false,
          message: BILLING_ADDRESS_ERROR,
        });
      }

      const gstWasProvided = [
        "gstin",
        "gst_legal_name",
        "gst_trade_name",
        "gst_registered_address",
      ].some((field) => Object.prototype.hasOwnProperty.call(req.body, field));

      const gst = normalizeCustomerGst(req.body);

      if (gstWasProvided && !gst.valid) {
        return res.status(400).json({
          success: false,

          message: gst.message,
        });
      }

      // Bind verification to this exact GSTIN and business before saving it.
      let gstVerification = gstWasProvided
        ? await getVerifiedCustomerGstForUpdate(req.user.businessId, gst.gstin)
        : null;

      // A check only counts for 24 hours. Saving the same verified GSTIN after
      // that must not remove its verification. The names must still match the
      // check, but the registered address can change.
      if (gstWasProvided && gst.gstin && !gstVerification.verified) {
        const [saved] = await pool.execute(
          `SELECT gst_legal_name, gst_trade_name, gst_registered_address,
                  gst_verified_at, gst_verification_provider
             FROM customers
            WHERE id = ?
              AND business_id = ?
              AND deleted_at IS NULL
              AND gstin = ?
              AND gst_verification_status = 'VERIFIED'`,
          [customerId, req.user.businessId, gst.gstin],
        );

        if (saved.length) {
          gst.gst_legal_name = saved[0].gst_legal_name;
          gst.gst_trade_name = saved[0].gst_trade_name;
          gst.gst_registered_address =
            gst.gst_registered_address || saved[0].gst_registered_address;
          gstVerification = {
            verified: true,
            verifiedAt: saved[0].gst_verified_at,
            provider: saved[0].gst_verification_provider,
          };
        }
      }

      const [result] = await pool.execute(
        `UPDATE customers

         SET name = ?,

             phone = ?,

             email = ?,

             state_code = CASE WHEN ? = 1 THEN ? ELSE state_code END,

             state_name = CASE WHEN ? = 1 THEN ? ELSE state_name END,

             gstin = CASE WHEN ? = 1 THEN ? ELSE gstin END,

             gst_legal_name = CASE WHEN ? = 1 THEN ? ELSE gst_legal_name END,

             gst_trade_name = CASE WHEN ? = 1 THEN ? ELSE gst_trade_name END,

             gst_registered_address = CASE WHEN ? = 1 THEN ? ELSE gst_registered_address END,
             billing_address = CASE WHEN ? = 1 THEN ? ELSE billing_address END,

             gst_verification_status = CASE WHEN ? = 1 THEN ? ELSE gst_verification_status END,

             gst_verified_at = CASE WHEN ? = 1 THEN ? ELSE gst_verified_at END,

             gst_verification_provider = CASE WHEN ? = 1 THEN ? ELSE gst_verification_provider END,

             whatsapp_consent = ?,

             voice_call_consent = ?

         WHERE id = ?

           AND business_id = ?

           AND deleted_at IS NULL`,

        [
          name.trim(),

          phone.trim(),

          normalizedEmail || null,

          stateWasProvided ? 1 : 0,

          state.state_code,

          stateWasProvided ? 1 : 0,

          state.state_name,

          gstWasProvided ? 1 : 0,

          gst.gstin,

          gstWasProvided ? 1 : 0,

          gst.gst_legal_name,

          gstWasProvided ? 1 : 0,

          gst.gst_trade_name,

          gstWasProvided ? 1 : 0,
          gst.gst_registered_address,

          addressWasProvided ? 1 : 0,
          billingAddress,

          gstWasProvided ? 1 : 0,
          gstWasProvided
            ? gstVerification?.verified
              ? "VERIFIED"
              : "NOT_VERIFIED"
            : null,
          gstWasProvided ? 1 : 0,
          gstWasProvided && gstVerification?.verified
            ? gstVerification.verifiedAt
            : null,
          gstWasProvided ? 1 : 0,
          gstWasProvided && gstVerification?.verified
            ? gstVerification.provider
            : null,
          whatsapp_consent ? 1 : 0,

          voice_call_consent ? 1 : 0,

          customerId,

          req.user.businessId,
        ],
      );

      if (result.affectedRows === 0) {
        const [existing] = await pool.execute(
          `SELECT id

           FROM customers

           WHERE id = ?

             AND business_id = ?

             AND deleted_at IS NULL`,

          [customerId, req.user.businessId],
        );

        if (!existing.length) {
          return res.status(404).json({
            success: false,

            message: "Customer not found or has been deleted",
          });
        }
      }

      const [rows] = await pool.execute(
        `SELECT

          id,

          name,

          phone,

          email,

          gstin,

          gst_legal_name,

          gst_trade_name,

          gst_registered_address,
          billing_address,
          gst_verification_status,
          gst_verified_at,
          gst_verification_provider,
          state_code,
          state_name,
          whatsapp_consent,
          voice_call_consent,
          customer_type
         FROM customers

         WHERE id = ?

           AND business_id = ?

           AND deleted_at IS NULL`,

        [customerId, req.user.businessId],
      );

      if (!rows.length) {
        return res.status(404).json({
          success: false,

          message: "Customer not found or has been deleted",
        });
      }

      return res.json({
        success: true,

        message: "Customer updated successfully",

        data: rows[0],
      });
    } catch (error) {
      console.error("Update customer error:", error.message);

      return res.status(500).json({
        success: false,

        message: "Failed to update customer",
      });
    }
  },
);

// =====================================================

// PATCH /api/customers/:id/email

// Update customer email.

// =====================================================

// PATCH /api/customers/:id/state
// Change only the state, for example while creating an invoice. A verified
// GSTIN already sets the state.
router.patch(
  "/:id/state",
  requireActiveSubscription,
  requireCompanyFeatureForCustomerParam,
  async (req, res) => {
    try {
      const customerId = Number(req.params.id);
      const state = normalizeCustomerState(
        req.body?.state_code,
        req.body?.state_name,
      );

      if (!state.valid || !state.state_code) {
        return res.status(400).json({
          success: false,
          message: "Choose a valid state.",
        });
      }

      const [rows] = await pool.execute(
        `SELECT gstin, gst_verification_status
           FROM customers
          WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
        [customerId, req.user.businessId],
      );

      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message: "Customer not found",
        });
      }

      if (
        rows[0].gstin &&
        rows[0].gst_verification_status === "VERIFIED" &&
        rows[0].gstin.slice(0, 2) !== state.state_code
      ) {
        return res.status(409).json({
          success: false,
          message: "The state must match the customer's GSTIN.",
        });
      }

      await pool.execute(
        `UPDATE customers
            SET state_code = ?, state_name = ?
          WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
        [
          state.state_code,
          state.state_name,
          customerId,
          req.user.businessId,
        ],
      );

      return res.json({
        success: true,
        message: "Customer's state saved.",
        data: {
          id: customerId,
          state_code: state.state_code,
          state_name: state.state_name,
        },
      });
    } catch (error) {
      console.error("Update customer state error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to save the customer's state.",
      });
    }
  },
);

// PATCH /api/customers/:id/address
// Change only the billing address, for example while creating an invoice. This
// never changes the GST registered address.
router.patch(
  "/:id/address",
  requireActiveSubscription,
  requireCompanyFeatureForCustomerParam,
  async (req, res) => {
    try {
      const customerId = Number(req.params.id);
      const billingAddress = readAddress(req.body?.billing_address);

      if (!billingAddress) {
        return res.status(400).json({
          success: false,
          message:
            billingAddress === null
              ? "Enter the customer's address."
              : BILLING_ADDRESS_ERROR,
        });
      }

      const [rows] = await pool.execute(
        `SELECT id
           FROM customers
          WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
        [customerId, req.user.businessId],
      );

      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message: "Customer not found",
        });
      }

      await pool.execute(
        `UPDATE customers
            SET billing_address = ?
          WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
        [billingAddress, customerId, req.user.businessId],
      );

      return res.json({
        success: true,
        message: "Customer's address saved.",
        data: { id: customerId, billing_address: billingAddress },
      });
    } catch (error) {
      console.error("Update customer address error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to save the customer's address.",
      });
    }
  },
);

router.patch(
  "/:id/email",

  requireActiveSubscription,

  requireCompanyFeatureForCustomerParam,

  async (req, res) => {
    try {
      const customerId = Number(req.params.id);

      const { email } = req.body;

      if (!Number.isSafeInteger(customerId) || customerId <= 0) {
        return res.status(400).json({
          success: false,

          message: "Invalid customer ID",
        });
      }

      if (email !== null && typeof email !== "string") {
        return res.status(400).json({
          success: false,

          message: "Email must be a string or null",
        });
      }

      const normalizedEmail = typeof email === "string" ? email.trim() : "";

      if (normalizedEmail && !isValidEmail(normalizedEmail)) {
        return res.status(400).json({
          success: false,

          message: "Please provide a valid email address",
        });
      }

      const savedEmail = normalizedEmail || null;

      const [result] = await pool.execute(
        `UPDATE customers

         SET email = ?

         WHERE id = ?

           AND business_id = ?

           AND deleted_at IS NULL`,

        [savedEmail, customerId, req.user.businessId],
      );

      if (result.affectedRows === 0) {
        const [existing] = await pool.execute(
          `SELECT id

           FROM customers

           WHERE id = ?

             AND business_id = ?

             AND deleted_at IS NULL`,

          [customerId, req.user.businessId],
        );

        if (!existing.length) {
          return res.status(404).json({
            success: false,

            message: "Customer not found",
          });
        }
      }

      return res.json({
        success: true,

        message: "Customer email updated successfully",

        data: { id: customerId, email: savedEmail },
      });
    } catch (error) {
      console.error("Update customer email error:", error.message);

      return res.status(500).json({
        success: false,

        message: "Failed to update customer email",
      });
    }
  },
);

// =====================================================

// DELETE /api/customers/:id

// Soft-delete a customer/company and save deletion history.

// =====================================================

router.delete(
  "/:id",

  requireActiveSubscription,

  requireCompanyFeatureForCustomerParam,

  async (req, res) => {
    let connection;

    try {
      const customerId = Number(req.params.id);

      const reason =
        typeof req.body?.reason === "string"
          ? req.body.reason.trim().slice(0, 500) || null
          : null;

      if (!Number.isSafeInteger(customerId) || customerId <= 0) {
        return res.status(400).json({
          success: false,

          message: "Invalid customer ID",
        });
      }

      connection = await pool.getConnection();

      await connection.beginTransaction();

      const [customers] = await connection.execute(
        `SELECT id, name, phone, email, customer_type, whatsapp_consent

         FROM customers

         WHERE id = ?

           AND business_id = ?

           AND deleted_at IS NULL

         FOR UPDATE`,

        [customerId, req.user.businessId],
      );

      if (!customers.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,

          message: "Active customer/company not found",
        });
      }

      const customer = customers[0];

      await connection.execute(
        `INSERT INTO customer_deletion_history (

          business_id,

          customer_id,

          customer_name,

          customer_phone,

          customer_email,

          customer_type,

          whatsapp_consent,

          deleted_by,

          deletion_reason

        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,

        [
          req.user.businessId,

          customer.id,

          customer.name,

          customer.phone ?? null,

          customer.email ?? null,

          customer.customer_type || "INDIVIDUAL",

          customer.whatsapp_consent ? 1 : 0,

          null,

          reason,
        ],
      );

      await connection.execute(
        `UPDATE customers

         SET deleted_at = CURRENT_TIMESTAMP,

             deleted_by = 'System',

             deletion_reason = ?

         WHERE id = ?

           AND business_id = ?

           AND deleted_at IS NULL`,

        [reason, customerId, req.user.businessId],
      );

      await connection.commit();

      return res.json({
        success: true,

        message: "Customer/company moved to deletion history",

        data: { id: customerId },
      });
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error("Deletion rollback error:", rollbackError.message);
        }
      }

      console.error("Soft-delete customer error:", error.message);

      return res.status(500).json({
        success: false,

        message: "Failed to delete customer/company",
      });
    } finally {
      if (connection) connection.release();
    }
  },
);

// =====================================================

// PUT /api/customers/:id

// Update customer details, including GST state.

// =====================================================

// POST /api/customers/deletion-history/:historyId/restore

// Restore a soft-deleted customer/company.

// =====================================================

router.post(
  "/deletion-history/:historyId/restore",

  requireActiveSubscription,

  async (req, res) => {
    let connection;

    try {
      const historyId = Number(req.params.historyId);

      if (!Number.isSafeInteger(historyId) || historyId <= 0) {
        return res.status(400).json({
          success: false,

          message: "Invalid history ID",
        });
      }

      connection = await pool.getConnection();

      await connection.beginTransaction();

      // This must come first, so the count includes other requests.
      const plan = await lockPlan(connection, req.user.businessId);

      const [historyRows] = await connection.execute(
        `SELECT id, customer_id, restored_at

         FROM customer_deletion_history

         WHERE id = ?

           AND business_id = ?

         FOR UPDATE`,

        [historyId, req.user.businessId],
      );

      if (!historyRows.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,

          message: "Deletion history record not found",
        });
      }

      const history = historyRows[0];

      const [customerTypeRows] = await connection.execute(
        `SELECT customer_type

         FROM customers

         WHERE id = ?

           AND business_id = ?

         FOR UPDATE`,

        [history.customer_id, req.user.businessId],
      );

      if (!customerTypeRows.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,

          message: "Original customer record is missing.",
        });
      }

      if (customerTypeRows[0].customer_type === "COMPANY") {
        const hasCompanyFeature = planHasFeature(
          plan,
          PLAN_FEATURES.COMPANIES,
        );

        if (!hasCompanyFeature) {
          await connection.rollback();

          return res.status(403).json({
            success: false,

            code: "FEATURE_NOT_INCLUDED",

            feature: "Company management",

            message:
              "Your current plan does not include Company management. Please upgrade your plan.",
          });
        }
      }

      if (history.restored_at) {
        await connection.rollback();

        return res.status(409).json({
          success: false,

          message: "This history record has already been restored",
        });
      }

      const [customers] = await connection.execute(
        `SELECT id, deleted_at

         FROM customers

         WHERE id = ?

           AND business_id = ?

         FOR UPDATE`,

        [history.customer_id, req.user.businessId],
      );

      if (!customers.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,

          message:
            "Original customer record is missing; it cannot be restored automatically",
        });
      }

      if (customers[0].deleted_at === null) {
        await connection.rollback();

        return res.status(409).json({
          success: false,

          message: "This customer/company is already active",
        });
      }

      await requireRoom(connection, plan, "customers");

      await connection.execute(
        `UPDATE customers

         SET deleted_at = NULL,

             deleted_by = 'System',

             deletion_reason = NULL

         WHERE id = ?

           AND business_id = ?`,

        [history.customer_id, req.user.businessId],
      );

      await connection.execute(
        `UPDATE customer_deletion_history

         SET restored_at = CURRENT_TIMESTAMP

         WHERE id = ?

           AND business_id = ?`,

        [historyId, req.user.businessId],
      );

      await connection.commit();

      return res.json({
        success: true,

        message: "Customer/company restored successfully",

        data: { id: history.customer_id },
      });
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error("Restore rollback error:", rollbackError.message);
        }
      }

      if (replyToLimit(error, res)) return;

      console.error("Restore customer error:", error.message);

      return res.status(500).json({
        success: false,

        message: "Failed to restore customer/company",
      });
    } finally {
      if (connection) connection.release();
    }
  },
);

module.exports = router;
