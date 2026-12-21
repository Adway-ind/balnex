const express = require("express");
const crypto = require("crypto");
const router = express.Router();
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const requirePlatformFeature = require("../middleware/requirePlatformFeature");
const acquirePlatformFeatureDispatch = require("../middleware/platformFeatureDispatch");
const { applyWhatsAppStatuses } = require("../services/reminderHistoryService");
const { sendWhatsAppReminder } = require("../services/whatsappReminderService");
const { GRAPH_VERSION } = require("../services/metaGraph");
const {
  connectWhatsApp,
  checkAccount,
  applyAccountUpdates,
} = require("../services/whatsappConnectionService");
const {
  TEMPLATE_BODY,
  PDF_TEMPLATE_BODY,
  getSavedTemplate,
  checkTemplate,
  applyTemplateUpdates,
} = require("../services/whatsappTemplateService");
const { isWhatsAppTestShop } = require("../config/whatsappAccess");

// -----------------------------------------------------------------------------
// Meta WhatsApp webhook routes (PUBLIC — must stay before router.use(requireAuth))
// Configure WHATSAPP_WEBHOOK_VERIFY_TOKEN and META_APP_SECRET in the backend .env.
// The Express JSON parser must preserve req.rawBody for signature verification.
// -----------------------------------------------------------------------------

function safeEqualString(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");

  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * GET /api/whatsapp/webhook
 * Meta webhook subscription verification.
 */
router.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

  if (!expectedToken) {
    console.error("WhatsApp webhook verification token is not configured");
    return res.sendStatus(500);
  }

  if (mode === "subscribe" && safeEqualString(token, expectedToken)) {
    return res.status(200).type("text/plain").send(String(challenge || ""));
  }

  return res.sendStatus(403);
});

/**
 * POST /api/whatsapp/webhook
 * Receives WhatsApp Cloud API events. Verify the raw request body using
 * the Meta App Secret before acknowledging the event.
 */
router.post("/webhook", async (req, res) => {
  console.log("[BALNEX WEBHOOK] POST RECEIVED");
  console.log("[BALNEX WEBHOOK] Time:", new Date().toISOString());
  console.log("[BALNEX WEBHOOK] Signature present:",
    !!req.get("x-hub-signature-256"));
  console.log("[BALNEX WEBHOOK] Raw body available:",
    Buffer.isBuffer(req.rawBody));
  console.log("[BALNEX WEBHOOK] Body object:", req.body?.object);

  // Keep your existing code below this line
  const appSecret = process.env.META_APP_SECRET;
  const signature = req.get("x-hub-signature-256");

  if (!appSecret) {
    console.error("Meta App Secret is not configured for WhatsApp webhooks");
    return res.sendStatus(500);
  }

  if (!Buffer.isBuffer(req.rawBody)) {
    console.error(
      "WhatsApp webhook raw body is unavailable. Configure express.json({ verify }) before mounting routes."
    );
    return res.sendStatus(500);
  }

  if (!signature || !signature.startsWith("sha256=")) {
    return res.sendStatus(401);
  }
  console.log("[BALNEX WEBHOOK] Signature verified successfully");

  const expectedSignature =
    "sha256=" +
    crypto
      .createHmac("sha256", appSecret)
      .update(req.rawBody)
      .digest("hex");

  if (!safeEqualString(signature, expectedSignature)) {
    return res.sendStatus(401);
  }

  // Process only authenticated Meta events.
  const body = req.body || {};
  if (body.object !== "whatsapp_business_account") {
    return res.sendStatus(404);
  }

  let messageCount = 0;
  let statusCount = 0;

  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      messageCount += Array.isArray(value.messages) ? value.messages.length : 0;
      statusCount += Array.isArray(value.statuses) ? value.statuses.length : 0;
    }
  }

  console.info("Verified WhatsApp webhook received", {
    messageCount,
    statusCount,
    receivedAt: new Date().toISOString(),
  });

  try {
    await applyWhatsAppStatuses(body);
  } catch (error) {
    console.error("WhatsApp status update failed:", error.message);

    // Ask Meta to retry, unless the history table has not been created yet.
    if (error.code !== "ER_NO_SUCH_TABLE") return res.sendStatus(500);
  }

  try {
    await applyAccountUpdates(body);
    await applyTemplateUpdates(body);
  } catch (error) {
    console.error("WhatsApp setup update failed:", error.message);

    // Retrying cannot help until the templates table has been created.
    if (error.code !== "ER_NO_SUCH_TABLE") return res.sendStatus(500);
  }

  return res.sendStatus(200);
});

router.use(requireAuth);

function assertBusinessContext(req) {
  const businessId = Number(req.user?.businessId);
  if (!Number.isSafeInteger(businessId) || businessId <= 0) {
    const error = new Error("Authenticated business context is missing");
    error.status = 403;
    error.code = "BUSINESS_CONTEXT_MISSING";
    throw error;
  }
  return businessId;
}

async function isWhatsAppAvailable(businessId) {
  if (isWhatsAppTestShop(businessId)) return true;

  const [rows] = await pool.execute(
    `SELECT is_enabled
       FROM platform_feature_controls
      WHERE feature_key = 'WHATSAPP'
      LIMIT 1`,
  );

  return Number(rows[0]?.is_enabled) === 1;
}

// Only show messages written for users. Meta's own errors are only logged.
function sendSetupError(res, error, message) {
  if (!error.expose) {
    console.error("WhatsApp setup error:", {
      message: error.message,
      code: error.code,
      metaCode: error.metaCode,
    });
  }

  return res.status(error.status || 500).json({
    success: false,
    code: error.code,
    message: error.expose ? error.message : message,
  });
}

/**
 * GET /api/whatsapp/connection
 * Returns setup details only. Access tokens are never returned.
 */
router.get("/connection", async (req, res) => {
  try {
    const businessId = assertBusinessContext(req);
    const [rows] = await pool.execute(
      `SELECT display_phone_number, verified_name, connection_method, status,
              connected_at, last_error
         FROM business_whatsapp_connections
        WHERE business_id = ?
        LIMIT 1`,
      [businessId],
    );

    let saved = null;
    let savedPdf = null;
    let templateReady = true;

    try {
      saved = await getSavedTemplate(businessId);
      savedPdf = await getSavedTemplate(businessId, "PDF");
    } catch (error) {
      if (error.code !== "WHATSAPP_SETUP_NOT_READY") throw error;
      templateReady = false;
    }

    const preview = (body) =>
      body
        .replace("{{1}}", "[customer]")
        .replace("{{2}}", "[your business name]")
        .replace("{{3}}", "[invoice number]")
        .replace("{{4}}", "[balance]")
        .replace("{{5}}", "[due date]");
    const status = (row) =>
      row && {
        status: row.template_status,
        reason: row.template_reason,
        checked_at: row.template_checked_at,
      };

    return res.json({
      success: true,
      available: await isWhatsAppAvailable(businessId),
      graph_version: GRAPH_VERSION,
      data: rows[0] || null,
      template_ready: templateReady,
      template_preview: preview(TEMPLATE_BODY),
      template: status(saved),
      // Sent with the invoice PDF once approved; the text one until then.
      pdf_template_preview: preview(PDF_TEMPLATE_BODY),
      pdf_template: status(savedPdf),
    });
  } catch (error) {
    return sendSetupError(res, error, "Unable to load your WhatsApp setup.");
  }
});

/**
 * POST /api/whatsapp/embedded-signup
 * Body: { code, waba_id, phone_number_id? }
 *
 * Meta may leave out phone_number_id. Balnex then continues only if the
 * account has exactly one number.
 */
router.post(
  "/embedded-signup",
  requirePlatformFeature("WHATSAPP"),
  async (req, res) => {
    try {
      const businessId = assertBusinessContext(req);

      await connectWhatsApp({
        businessId,
        userId: req.user.userId,
        code: String(req.body?.code || "").trim(),
        wabaId: String(req.body?.waba_id || "").trim(),
        phoneNumberId: String(req.body?.phone_number_id || "").trim(),
      });

      // The connection is saved, so a template problem is not a signup error.
      // This only checks: the shop chooses when to create the templates.
      for (const kind of ["TEXT", "PDF"]) {
        try {
          await checkTemplate({ businessId, kind });
        } catch (error) {
          console.error("WhatsApp template check after signup failed:", {
            kind,
            message: error.message,
            metaCode: error.metaCode,
          });
        }
      }

      return res.status(201).json({
        success: true,
        message: "WhatsApp is connected. Check your reminder message below.",
      });
    } catch (error) {
      return sendSetupError(
        res,
        error,
        "Meta couldn't finish the connection. Start again.",
      );
    }
  },
);

// POST /api/whatsapp/setup/check
router.post(
  "/setup/check",
  requirePlatformFeature("WHATSAPP"),
  async (req, res) => {
    try {
      const businessId = assertBusinessContext(req);

      await checkAccount(businessId);
      await checkTemplate({ businessId });
      await checkTemplate({ businessId, kind: "PDF" });

      return res.json({ success: true });
    } catch (error) {
      return sendSetupError(
        res,
        error,
        "Unable to check with Meta. Try again later.",
      );
    }
  },
);

// POST /api/whatsapp/setup/template
// Body: { kind?: "TEXT" | "PDF" }
// Create this shop's reminder template, or check it if it already exists.
router.post(
  "/setup/template",
  requirePlatformFeature("WHATSAPP"),
  async (req, res) => {
    try {
      const kind = req.body?.kind ?? "TEXT";

      if (!["TEXT", "PDF"].includes(kind)) {
        return res.status(400).json({
          success: false,
          message: "Invalid reminder message type.",
        });
      }

      await checkTemplate({
        businessId: assertBusinessContext(req),
        create: true,
        kind,
      });

      return res.json({ success: true });
    } catch (error) {
      return sendSetupError(
        res,
        error,
        "Meta couldn't create the reminder message. Check WhatsApp Manager, then try again.",
      );
    }
  },
);

/**
 * DELETE /api/whatsapp/connection
 * Removes the stored business connection and encrypted credential.
 */
router.delete("/connection", async (req, res) => {
  try {
    const businessId = assertBusinessContext(req);
    const [result] = await pool.execute(
      "DELETE FROM business_whatsapp_connections WHERE business_id = ?",
      [businessId],
    );
    return res.json({
      success: true,
      disconnected: result.affectedRows > 0,
      message: result.affectedRows > 0 ? "WhatsApp connection removed from Balnex." : "No WhatsApp connection was found.",
    });
  } catch (error) {
    console.error("WhatsApp disconnect error:", error.message);
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || undefined,
      message: error.status ? error.message : "Could not disconnect WhatsApp",
    });
  }
});
/**
 * POST /api/whatsapp/remind/:invoiceId
 *
 * Trial allowance: two WhatsApp reminders per business.
 */
router.post(
  "/remind/:invoiceId",
  requirePlatformFeature("WHATSAPP"),
  async (req, res) => {
    const result = await sendWhatsAppReminder({
      businessId: assertBusinessContext(req),
      invoiceId: Number(req.params.invoiceId),
      userId: req.user.userId,
    });

    return res.status(result.status).json(result.body);
  },
);

/**
 * POST /api/whatsapp/test-message
 *
 * Development-only Meta test endpoint.
 * Does not consume trial credits or modify invoice logs.
 */
router.post(
  "/test-message",
  requirePlatformFeature("WHATSAPP"),
  async (req, res) => {
    try {
      // Never allow this endpoint to send messages in production.
      if (
        process.env.NODE_ENV === "production" ||
        process.env.WHATSAPP_TEST_MODE !== "true"
      ) {
        return res.status(403).json({
          success: false,
          message: "WhatsApp test mode is disabled",
        });
      }

      const token = process.env.WHATSAPP_ACCESS_TOKEN;
      const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      const recipient = String(
        process.env.WHATSAPP_TEST_RECIPIENT || "",
      ).replace(/\D/g, "");

      if (!token || !phoneNumberId || !recipient) {
        return res.status(500).json({
          success: false,
          message: "WhatsApp test configuration is incomplete",
        });
      }

      if (!/^\d{8,15}$/.test(recipient)) {
        return res.status(400).json({
          success: false,
          message: "Invalid configured test recipient",
        });
      }

      const releaseDispatch = await acquirePlatformFeatureDispatch("WHATSAPP");

      let response;
      let data;

      try {
        response = await fetch(
          `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              recipient_type: "individual",
              to: recipient,
              type: "template",
              template: {
                name: "hello_world",
                language: {
                  code: "en_US",
                },
              },
            }),
            signal: AbortSignal.timeout(30000),
          },
        );

        data = await response.json();
      } finally {
        await releaseDispatch();
      }

      if (!response.ok) {
        console.error(
          "WhatsApp test rejected:",
          data.error?.code,
          data.error?.message,
        );

        return res.status(502).json({
          success: false,
          message: data.error?.message || "WhatsApp rejected the test message",
          code: data.error?.code || null,
        });
      }

      return res.status(200).json({
        success: true,
        message: "Meta accepted the test message",
        messageId: data.messages?.[0]?.id || null,
        recipient: data.contacts?.[0]?.wa_id || recipient,
        delivery_confirmed: false,
        note: "Check the recipient's WhatsApp to confirm delivery.",
      });
    } catch (error) {
      console.error("WhatsApp test error:", error.message);

      return res.status(error.status || 500).json({
        success: false,
        code: error.code || undefined,
        message:
          error.status === 503
            ? error.message
            : "Failed to send the WhatsApp test message",
      });
    }
  },
);

// Keep the old test endpoint disabled.
router.post("/test", (req, res) => {
  return res.status(403).json({
    success: false,
    message: "This test endpoint is disabled.",
  });
});

module.exports = router;

