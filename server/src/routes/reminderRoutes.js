const express = require("express");
const { requireAuth } = require("../middleware/authMiddleware");
const pool = require("../config/db");
const { listReminders } = require("../services/reminderHistoryService");
const {
  getAutomaticSettings,
  saveAutomaticSettings,
  setCustomerOptOut,
} = require("../services/automaticReminderService");

const router = express.Router();

router.use(requireAuth);

router.get("/usage", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT COALESCE(t.email_reminders_used, 0) AS email_reminders_used,
              bs.status AS subscription_status,
              CASE
                WHEN bs.status = 'TRIALING' AND bs.trial_ends_at > NOW()
                  THEN 1
                ELSE 0
              END AS trial_active
         FROM business_subscriptions bs
         JOIN subscription_plans sp ON sp.id = bs.plan_id
         LEFT JOIN business_trial_usage t ON t.business_id = bs.business_id
        WHERE bs.business_id = (
          SELECT COALESCE(billing_business_id, id)
            FROM businesses
           WHERE id = ?
        )
        ORDER BY bs.created_at DESC, bs.id DESC
        LIMIT 1`,
      [req.user.businessId],
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "No subscription was found for this business.",
      });
    }

    return res.json({
      success: true,
      data: {
        email_reminders_used: Number(rows[0].email_reminders_used) || 0,
        trial_active: Number(rows[0].trial_active) === 1,
        subscription_status: rows[0].subscription_status,
      },
    });
  } catch (error) {
    console.error("Reminder usage fetch error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch reminder usage.",
    });
  }
});

// GET /api/reminders?page=1&limit=20&channel=WHATSAPP
// History stays readable after a subscription ends.
router.get("/", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);
  const channel = req.query.channel || null;

  if (channel !== null && !["WHATSAPP", "EMAIL"].includes(channel)) {
    return res.status(400).json({
      success: false,
      message: "Invalid reminder channel.",
    });
  }

  try {
    const { rows, total } = await listReminders({
      businessId: req.user.businessId,
      channel,
      page,
      limit,
    });

    return res.json({
      success: true,
      data: rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    if (!error.expose) {
      console.error("Reminder history error:", error.message);
    }

    return res.status(error.expose ? error.status : 500).json({
      success: false,
      code: error.expose ? error.code : undefined,
      message: error.expose
        ? error.message
        : "Unable to load reminder history.",
    });
  }
});

function sendSettingsError(res, error) {
  if (!error.expose) {
    console.error("Automatic reminder settings error:", error.message);
  }

  return res.status(error.expose ? error.status : 500).json({
    success: false,
    code: error.expose ? error.code : undefined,
    message: error.expose
      ? error.message
      : "Unable to update automatic reminders.",
  });
}

// These work without an active subscription, so a shop can always turn
// automatic reminders off. The plan is checked before every send.

// GET /api/reminders/automatic
router.get("/automatic", async (req, res) => {
  try {
    const data = await getAutomaticSettings(req.user.businessId);

    return res.json({ success: true, data });
  } catch (error) {
    return sendSettingsError(res, error);
  }
});

// PUT /api/reminders/automatic
router.put("/automatic", async (req, res) => {
  try {
    await saveAutomaticSettings({
      businessId: req.user.businessId,
      userId: req.user.userId,
      input: req.body,
    });

    return res.json({ success: true });
  } catch (error) {
    return sendSettingsError(res, error);
  }
});

// PUT /api/reminders/automatic/customers/:customerId
router.put("/automatic/customers/:customerId", async (req, res) => {
  try {
    await setCustomerOptOut({
      businessId: req.user.businessId,
      userId: req.user.userId,
      customerId: Number(req.params.customerId),
      optedOut: req.body?.opted_out,
    });

    return res.json({ success: true });
  } catch (error) {
    return sendSettingsError(res, error);
  }
});

module.exports = router;
