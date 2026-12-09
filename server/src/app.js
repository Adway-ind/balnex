const cookieParser = require("cookie-parser");
const path = require("path");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env"),
});

const express = require("express");
const cors = require("cors");
const pool = require("./config/db");

const {
  requirePlatformAdmin,
  requireSuperAdmin,
} = require("./middleware/platformAdminAuthMiddleware");

const { requireAuth } = require("./middleware/authMiddleware");

const { recordSecurityEvent } = require("./services/securityEventService");

// Routes
const customerRoutes = require("./routes/customerRoutes");
const invoiceRoutes = require("./routes/invoiceRoutes");
const quotationRoutes = require("./routes/quotationRoutes");
const reportRoutes = require("./routes/reportRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const collectionRoutes = require("./routes/collectionRoutes");
const analyticsAssistantRoutes = require("./routes/analyticsAssistantRoutes");
const whatsappRoutes = require("./routes/whatsappRoutes");
const reminderRoutes = require("./routes/reminderRoutes");
const emailRoutes = require("./routes/emailRoutes");
const googleAccountRoutes = require("./routes/googleAccountRoutes");
const serviceRoutes = require("./routes/serviceRoutes");
const aiCallRoutes = require("./routes/aiCallRoutes");
const authRoutes = require("./routes/authRoutes");

const platformAdminAuthRoutes = require("./routes/platformAdminAuthRoutes");
const platformAdminBusinessRoutes = require("./routes/platformAdminBusinessRoutes");
const platformAdminPlanRoutes = require("./routes/platformAdminPlanRoutes");
const platformAdminSubscriptionRoutes = require("./routes/platformAdminSubscriptionRoutes");
const platformAdminDashboardRoutes = require("./routes/platformAdminDashboardRoutes");
const platformAdminBillingRoutes = require("./routes/platformAdminBillingRoutes");
const platformAdminCustomersRouter = require("./routes/platformAdminCustomers");
const platformAdminAuditLogRoutes = require("./routes/platformAdminAuditLogRoutes");
const platformAdminSettingsRoutes = require("./routes/platformAdminSettingsRoutes");
const platformAdminAnnouncementRoutes = require("./routes/platformAdminAnnouncementRoutes");
const platformAdminEmergencyRoutes = require("./routes/platformAdminEmergencyRoutes");
const platformAdminAdminsRoutes = require("./routes/platformAdminAdminsRoutes");
const platformAdminPaymentReviewRoutes = require("./routes/platformAdminPaymentReviewRoutes");
const platformAdminAiVoiceRoutes = require("./routes/platformAdminAiVoiceRoutes");
const platformAdminReminderRoutes = require("./routes/platformAdminReminderRoutes");
const platformAdminSupportRoutes = require("./routes/platformAdminSupportRoutes");
const supportRoutes = require("./routes/supportRoutes");

const subscriptionPaymentRoutes = require("./routes/subscriptionPaymentRoutes");
const siteRoutes = require("./routes/siteRoutes");
const platformAdminOfferRoutes = require("./routes/platformAdminOfferRoutes");
const sarvamWebhookRoutes = require("./routes/sarvamWebhookRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const settingsRoutes = require("./routes/settingsRoutes");
const platformFeatureRoutes = require("./routes/platformFeatureRoutes");
const chatRoutes = require("./routes/chatRoutes");
const platformAdminSecurityRoutes = require("./routes/platformAdminSecurityRoutes");
const stockRoutes = require("./routes/stockRoutes");
const tallyImportRoutes = require("./routes/tallyImportRoutes");
const businessRoutes = require("./routes/businessRoutes");
const shareRoutes = require("./routes/shareRoutes");
const {
  apiLimiter,
  shareLinkLimiter,
  businessLoginLimiter,
  googleAuthLimiter,
  businessRegistrationLimiter,
  platformAdminLoginLimiter,
} = require("./middleware/rateLimiters");
// Services
const { sendWhatsAppMessage } = require("./services/whatsappService");
const {
  createClientIpFromAdminPanel,
  createRequireHttps,
  getAllowedOrigins,
  getTrustProxy,
} = require("./middleware/networkSecurity");

// Background jobs
// const { startSubscriptionExpiryJob } = require("./jobs/subscriptionExpiryJob");

// const {
//   startSarvamWebhookRecoveryJob,
// } = require("./jobs/sarvamWebhookRecoveryJob");

const app = express();
// Don't tell visitors which framework the API uses.
app.disable("x-powered-by");

// Only these proxies may say who the visitor is. See networkSecurity.js.
app.set("trust proxy", getTrustProxy());

// =====================================================
// MIDDLEWARE
// =====================================================

// These must come first, so every limit and log uses the right address.
app.use(createRequireHttps());
app.use(createClientIpFromAdminPanel());

app.use(cookieParser());

app.use(
  cors({
    origin: getAllowedOrigins(),
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    credentials: true,
  }),
);

// Support requests can carry one screenshot of up to 2 MB, sent as base64.
// Every other route keeps the default 100 KB limit below.
app.use("/api/support", express.json({ limit: "3mb" }));
// A Tally import sends every customer at once: up to 5,000 names and addresses.
app.use("/api/imports/tally", express.json({ limit: "3mb" }));

// app.use(express.json());
app.use(
  express.json({
    verify: (req, res, buf) => {
      if (
        req.originalUrl.startsWith("/api/whatsapp/webhook") ||
        req.originalUrl.startsWith("/api/subscriptions/webhook/razorpay")
      ) {
        req.rawBody = Buffer.from(buf);
      }
    },
  })
);
app.use(express.urlencoded({ extended: true }));

// =====================================================
// GENERAL API RATE LIMITING
// =====================================================

app.use("/api", apiLimiter);

// =====================================================
// HEALTH CHECK
// =====================================================

app.get("/api/health", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Balnex API is running",
  });
});

// =====================================================
// SUBSCRIPTION ROUTES
// =====================================================

app.use("/api/subscriptions", subscriptionPaymentRoutes);

// Public: the main website's festival theme and offer banner.
app.use("/api/site", siteRoutes);

// =====================================================
// PLATFORM ADMIN ROUTES
// =====================================================

app.use("/api/platform-admin/ai-voice", platformAdminAiVoiceRoutes);
app.use("/api/platform-admin/reminders", platformAdminReminderRoutes);

app.use("/api/platform-admin/audit-logs", platformAdminAuditLogRoutes);
app.use("/api/platform-admin/settings", platformAdminSettingsRoutes);

app.use("/api/settings", settingsRoutes);

app.use("/api/platform-admin/businesses", platformAdminBusinessRoutes);
app.use("/api/platform-admin/plans", platformAdminPlanRoutes);
app.use("/api/platform-admin/offers", platformAdminOfferRoutes.offers);
app.use("/api/platform-admin/festival-themes", platformAdminOfferRoutes.themes);
app.use("/api/platform-admin/subscriptions", platformAdminSubscriptionRoutes);

app.use("/api/platform-admin/dashboard", platformAdminDashboardRoutes);
app.use("/api/platform-admin/billing", platformAdminBillingRoutes);
app.use("/api/platform-admin/customers", platformAdminCustomersRouter);
app.use("/api/platform-admin/emergency-controls", platformAdminEmergencyRoutes);
app.use("/api/platform-admin/admins", platformAdminAdminsRoutes);
app.use("/api/platform-admin/payment-reviews", platformAdminPaymentReviewRoutes);
app.use("/api/platform-admin/support", platformAdminSupportRoutes);
app.use("/api/support", supportRoutes);

// =====================================================
// PLATFORM FEATURE ROUTES
// =====================================================

app.use("/api/platform-features", requireAuth, platformFeatureRoutes);

// =====================================================
// BUSINESS USER ROUTES
// =====================================================

app.use("/api/customers", customerRoutes);

app.use("/api/invoices", invoiceRoutes);
app.use("/api/quotations", quotationRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/analytics-assistant", analyticsAssistantRoutes);
app.use("/api/chat", chatRoutes);

// =====================================================
// STOCK MANAGEMENT ROUTES
// =====================================================

app.use("/api/stock", stockRoutes);
app.use("/api/imports/tally", tallyImportRoutes);
app.use("/api/businesses", businessRoutes);
// Public: private invoice links sent to customers. No login.
app.use("/api/share", shareLinkLimiter, shareRoutes);

// =====================================================
// PLATFORM ADMIN AUTHENTICATION
// =====================================================

app.use("/api/platform-admin-auth/login", platformAdminLoginLimiter);

app.use("/api/platform-admin-auth", platformAdminAuthRoutes);

// =====================================================
// BUSINESS USER AUTHENTICATION
// =====================================================

app.use("/api/auth/login", businessLoginLimiter);

app.use("/api/auth/register", businessRegistrationLimiter);

app.use("/api/auth/google", googleAuthLimiter, googleAccountRoutes);

app.use("/api/auth", authRoutes);

// =====================================================
// PLATFORM ADMIN AUTHENTICATION
// =====================================================

// Webhooks
app.use("/api/webhooks", sarvamWebhookRoutes);

// Platform Admin announcements
app.use("/api/platform-admin/announcements", platformAdminAnnouncementRoutes);

// =====================================================
// SUPER ADMIN SECURITY TEST
// Development only
// Must be registered before app.use("/api", paymentRoutes).
// =====================================================

if (process.env.NODE_ENV !== "production") {
  app.post(
    "/api/dev/test-security-alert",
    requirePlatformAdmin,
    requireSuperAdmin,
    async (req, res) => {
      try {

        const result = await recordSecurityEvent({
          eventKey: "SECURITY_TEST",
          severity: "HIGH",
          actorType: "PLATFORM_ADMIN",
          actorId: req.platformAdmin.id,
          description: "Testing the Balnex Super Admin security alert system.",
          req,
          metadata: {
            source: "super_admin_security_diagnostics",
          },
        });

        return res.status(200).json({
          success: true,
          message: "Security alert test completed.",
          result,
        });
      } catch (error) {
        console.error("[SECURITY TEST ERROR]", error);

        return res.status(500).json({
          success: false,
          message: "Security alert test failed.",
        });
      }
    },
  );
}

// =====================================================
// PAYMENT ROUTES
// Keep after specific authentication and admin routes.

app.use("/api/platform-admin/security", platformAdminSecurityRoutes);

// =====================================================

// WhatsApp routes must be mounted before the broad /api payment router.
// The WhatsApp router exposes a public Meta webhook before its requireAuth
// middleware; mounting it later would let paymentRoutes intercept the request.
app.use("/api/whatsapp", whatsappRoutes);

app.use("/api/reminders", reminderRoutes);

app.use("/api/payments", collectionRoutes);

// Payment routes (broad /api mount must remain after specific API routers)
app.use("/api", paymentRoutes);

// =====================================================
// REMAINING API ROUTES
// =====================================================
app.use("/api/email", emailRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/ai-calls", aiCallRoutes);

// Notifications
app.use("/api/notifications", notificationRoutes);

// =====================================================
// WHATSAPP TEST ENDPOINT
// DEVELOPMENT ONLY
// =====================================================

if (process.env.NODE_ENV !== "production") {
  app.post("/api/whatsapp/test", async (req, res) => {
    try {
      const { phone } = req.body;

      if (!phone) {
        return res.status(400).json({
          success: false,
          message: "Phone number is required",
        });
      }

      const result = await sendWhatsAppMessage(
        phone,
        "Hello! This is a test message from Balnex.",
      );

      return res.json({
        success: true,
        message: "WhatsApp message request accepted",
        messageId: result.messages?.[0]?.id,
      });
    } catch (error) {
      console.error(
        "WhatsApp API error:",
        error.response?.data || error.message,
      );

      return res.status(500).json({
        success: false,
        message: "Failed to send WhatsApp message",
      });
    }
  });
}

// =====================================================
// TEMPORARY BUSINESS NOTIFICATION TEST
// Development only
// =====================================================

if (process.env.NODE_ENV !== "production") {
  app.post("/api/dev/test-notification", requireAuth, async (req, res) => {
    try {
      const { createNotification } = require("./services/notificationService");

      const result = await createNotification({
        businessId: req.user.businessId,
        userId: req.user.userId,
        category: "SYSTEM",
        notificationType: "TEST",
        priority: "NORMAL",
        title: "Balnex notification test",
        message: "Your notification system is working successfully.",
        sendEmail: false,
      });

      return res.json({
        success: true,
        message: "Test notification created.",
        result,
      });
    } catch (error) {
      console.error("Test notification failed:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to create test notification.",
      });
    }
  });
}

// =====================================================
// SERVER STARTUP
// =====================================================

module.exports = app;