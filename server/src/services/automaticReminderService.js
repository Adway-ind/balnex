const pool = require("../config/db");
const { isFeatureReleased } = require("../config/product");
const { isWhatsAppTestShop } = require("../config/whatsappAccess");
const { PLAN_FEATURES, planHasFeature } = require("../config/plans");
const {
  loadBusinessSubscription,
} = require("../middleware/subscriptionMiddleware");
const { AUTOMATIC_GAP_HOURS } = require("./reminderHistoryService");

// Sending hours in India: from 10:00 up to, but not including, 18:00.
const START_HOUR = 10;
const END_HOUR = 18;

// New invoices get no automatic reminders. This stops a sale that is due the
// same day from triggering one minutes after it is made.
const MIN_INVOICE_AGE_HOURS = 12;

// Keeps one large shop from delaying the others. The rest go in the next run.
const MAX_PER_SHOP_CHANNEL = 50;

// Pause a channel until the next run after this many failures in a row.
const MAX_FAILURES_IN_A_ROW = 3;

const DEFAULT_SETTINGS = {
  is_enabled: false,
  email_enabled: true,
  whatsapp_enabled: false,
  days_before: 3,
  on_due_date: true,
  days_after: 7,
};

// These apply to the whole shop, so its other invoices would fail too.
const SHOP_LEVEL_CODES = new Set([
  "SUBSCRIPTION_REQUIRED",
  "SUBSCRIPTION_INACTIVE",
  "EMAIL_SUBSCRIPTION_INACTIVE",
  "REMINDER_EMAIL_LIMIT_REACHED",
  "TRIAL_EMAIL_LIMIT_REACHED",
  "TRIAL_WHATSAPP_LIMIT_REACHED",
  "WHATSAPP_UPGRADE_REQUIRED",
  "AUTOMATIC_REMINDERS_UPGRADE_REQUIRED",
  "WHATSAPP_NOT_CONNECTED",
  "WHATSAPP_TOKEN_EXPIRED",
  "WHATSAPP_CONNECTION_INCOMPLETE",
  "WHATSAPP_SETUP_NOT_READY",
  "WHATSAPP_TEMPLATE_NOT_READY",
  "WHATSAPP_TEMPLATE_CHANGED",
  "WHATSAPP_TEMPLATE_CHECK_FAILED",
]);

function isMissingMigration(error) {
  return ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(error.code);
}

function settingsError(status, code, message) {
  return Object.assign(new Error(message), { status, code, expose: true });
}

function toSettingsError(error) {
  return isMissingMigration(error)
    ? settingsError(
        503,
        "AUTOMATIC_REMINDERS_NOT_READY",
        "Automatic reminders are not set up yet. Run the automatic reminders migration.",
      )
    : error;
}

// India has no daylight saving time, so its offset is always +05:30.
function getIndiaTime(now) {
  const india = new Date(now.getTime() + 330 * 60 * 1000);

  return {
    date: india.toISOString().slice(0, 10),
    hour: india.getUTCHours(),
  };
}

function isSendingTime(now) {
  const { hour } = getIndiaTime(now);

  return hour >= START_HOUR && hour < END_HOUR;
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);

  return result.toISOString().slice(0, 10);
}

/**
 * The due dates that need a reminder today. Only exact matches count, so
 * turning reminders on, or a server outage, never sends a backlog.
 */
function getStages(settings, today) {
  const stages = [];

  if (settings.days_before) {
    stages.push(["BEFORE", addDays(today, settings.days_before)]);
  }
  if (settings.on_due_date) stages.push(["DUE", today]);
  if (settings.days_after) {
    stages.push(["AFTER", addDays(today, -settings.days_after)]);
  }

  // The number of days is not part of the key. Changing the schedule cannot
  // send the same stage twice for the same due date.
  return stages.map(([stage, dueDate]) => ({
    dueDate,
    scheduleKey: `${dueDate}:${stage}`,
  }));
}

function toSettings(row) {
  return {
    is_enabled: Number(row.is_enabled) === 1,
    email_enabled: Number(row.email_enabled) === 1,
    whatsapp_enabled: Number(row.whatsapp_enabled) === 1,
    days_before: row.days_before === null ? null : Number(row.days_before),
    on_due_date: Number(row.on_due_date) === 1,
    days_after: row.days_after === null ? null : Number(row.days_after),
  };
}

async function getAutomaticSettings(businessId) {
  try {
    const [rows] = await pool.execute(
      "SELECT * FROM automatic_reminder_settings WHERE business_id = ?",
      [businessId],
    );
    const [optOuts] = await pool.execute(
      `SELECT customer_id
         FROM automatic_reminder_opt_outs
        WHERE business_id = ?`,
      [businessId],
    );

    return {
      settings: rows[0] ? toSettings(rows[0]) : { ...DEFAULT_SETTINGS },
      opted_out_customer_ids: optOuts.map((row) => Number(row.customer_id)),
    };
  } catch (error) {
    throw toSettingsError(error);
  }
}

function validateSettings(input) {
  const flags = [
    "is_enabled",
    "email_enabled",
    "whatsapp_enabled",
    "on_due_date",
  ];

  if (flags.some((name) => typeof input?.[name] !== "boolean")) {
    throw settingsError(400, "INVALID_SETTINGS", "Invalid reminder settings.");
  }

  for (const [name, max] of [
    ["days_before", 30],
    ["days_after", 60],
  ]) {
    const value = input[name];

    if (
      value !== null &&
      (!Number.isInteger(value) || value < 1 || value > max)
    ) {
      throw settingsError(
        400,
        "INVALID_SCHEDULE",
        "Use 1 to 30 days before the due date and 1 to 60 days after it.",
      );
    }
  }

  if (input.is_enabled && !input.email_enabled && !input.whatsapp_enabled) {
    throw settingsError(
      400,
      "CHANNEL_REQUIRED",
      "Choose email, WhatsApp or both.",
    );
  }

  if (
    input.is_enabled &&
    !input.days_before &&
    !input.on_due_date &&
    !input.days_after
  ) {
    throw settingsError(
      400,
      "SCHEDULE_REQUIRED",
      "Choose at least one time to send reminders.",
    );
  }
}

// A shop can always turn reminders off, whatever its plan.
async function requireAutomaticReminderPlan(businessId, input) {
  if (!input.is_enabled) return;

  const plan = await loadBusinessSubscription(businessId);

  if (!plan || !Number(plan.subscription_valid)) {
    throw settingsError(
      403,
      "SUBSCRIPTION_INACTIVE",
      "You need an active plan or trial to turn on automatic reminders.",
    );
  }

  // Trials can try every channel, within the trial limits.
  if (plan.status === "TRIALING") return;

  if (!planHasFeature(plan, PLAN_FEATURES.AUTOMATIC_REMINDERS)) {
    throw settingsError(
      403,
      "AUTOMATIC_REMINDERS_UPGRADE_REQUIRED",
      "Your plan doesn't include automatic reminders. Upgrade to turn them on.",
    );
  }

  if (
    input.whatsapp_enabled &&
    !planHasFeature(plan, PLAN_FEATURES.WHATSAPP)
  ) {
    throw settingsError(
      403,
      "WHATSAPP_UPGRADE_REQUIRED",
      "Your plan doesn't include WhatsApp reminders. Upgrade, or choose email only.",
    );
  }
}

async function saveAutomaticSettings({ businessId, userId, input }) {
  validateSettings(input);
  await requireAutomaticReminderPlan(businessId, input);

  try {
    await pool.execute(
      `INSERT INTO automatic_reminder_settings
         (business_id, is_enabled, email_enabled, whatsapp_enabled,
          days_before, on_due_date, days_after, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         is_enabled = VALUES(is_enabled),
         email_enabled = VALUES(email_enabled),
         whatsapp_enabled = VALUES(whatsapp_enabled),
         days_before = VALUES(days_before),
         on_due_date = VALUES(on_due_date),
         days_after = VALUES(days_after),
         updated_by = VALUES(updated_by)`,
      [
        businessId,
        input.is_enabled ? 1 : 0,
        input.email_enabled ? 1 : 0,
        input.whatsapp_enabled ? 1 : 0,
        input.days_before,
        input.on_due_date ? 1 : 0,
        input.days_after,
        userId,
      ],
    );
  } catch (error) {
    throw toSettingsError(error);
  }
}

async function setCustomerOptOut({ businessId, customerId, userId, optedOut }) {
  if (
    !Number.isSafeInteger(customerId) ||
    customerId <= 0 ||
    typeof optedOut !== "boolean"
  ) {
    throw settingsError(400, "INVALID_CUSTOMER", "Invalid customer setting.");
  }

  try {
    const [customers] = await pool.execute(
      `SELECT id
         FROM customers
        WHERE id = ? AND business_id = ? AND deleted_at IS NULL`,
      [customerId, businessId],
    );

    if (!customers.length) {
      throw settingsError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
    }

    if (optedOut) {
      await pool.execute(
        `INSERT INTO automatic_reminder_opt_outs
           (business_id, customer_id, created_by)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id)`,
        [businessId, customerId, userId],
      );
    } else {
      await pool.execute(
        `DELETE FROM automatic_reminder_opt_outs
          WHERE business_id = ? AND customer_id = ?`,
        [businessId, customerId],
      );
    }
  } catch (error) {
    throw toSettingsError(error);
  }
}

// Find invoices to try. The sender checks everything again before sending.
async function findInvoices({ businessId, channel, stage }) {
  const channelRule =
    channel === "EMAIL"
      ? "c.email IS NOT NULL AND c.email <> ''"
      : "c.whatsapp_consent = 1 AND c.phone IS NOT NULL AND c.phone <> ''";

  const [rows] = await pool.execute(
    `SELECT i.id
       FROM invoices i
       JOIN customers c
         ON c.id = i.customer_id
        AND c.business_id = i.business_id
        AND c.deleted_at IS NULL
      WHERE i.business_id = ?
        AND i.due_date = ?
        AND i.status IN ('UNPAID', 'PARTIAL')
        AND i.created_at <=
            CURRENT_TIMESTAMP - INTERVAL ${MIN_INVOICE_AGE_HOURS} HOUR
        AND ${channelRule}
        AND NOT EXISTS (
          SELECT 1
            FROM automatic_reminder_opt_outs o
           WHERE o.business_id = i.business_id
             AND o.customer_id = i.customer_id
        )
        AND NOT EXISTS (
          SELECT 1
            FROM payment_reminders r
           WHERE r.invoice_id = i.id
             AND r.channel = ?
             AND (
               r.schedule_key = ?
               OR (
                 r.status <> 'FAILED'
                 AND r.created_at >
                     CURRENT_TIMESTAMP - INTERVAL ${AUTOMATIC_GAP_HOURS} HOUR
               )
             )
        )
      ORDER BY i.id
      LIMIT ${MAX_PER_SHOP_CHANNEL}`,
    [businessId, stage.dueDate, channel, stage.scheduleKey],
  );

  return rows.map((row) => Number(row.id));
}

/**
 * Send the automatic reminders that are due now.
 *
 * `senders` has an EMAIL and a WHATSAPP function. Each returns
 * { status, body }, and must pass `schedule` to startReminder.
 */
async function sendDueReminders({ senders, now = () => new Date() }) {
  const summary = { sent: 0, notSent: 0 };

  if (!isSendingTime(now())) return summary;

  const { date: today } = getIndiaTime(now());

  const [features] = await pool.execute(
    `SELECT feature_key
       FROM platform_feature_controls
      WHERE is_enabled = 1 AND feature_key IN ('EMAIL', 'WHATSAPP')`,
  );
  const available = new Set(
    features.map((row) => row.feature_key).filter(isFeatureReleased),
  );

  const [shops] = await pool.execute(
    `SELECT s.*
       FROM automatic_reminder_settings s
       JOIN businesses b
         ON b.id = s.business_id
        AND b.account_status = 'ACTIVE'
      WHERE s.is_enabled = 1
      ORDER BY s.business_id`,
  );

  const failures = { EMAIL: 0, WHATSAPP: 0 };

  for (const shop of shops) {
    const settings = toSettings(shop);
    const channels = [
      settings.email_enabled && "EMAIL",
      settings.whatsapp_enabled && "WHATSAPP",
    ].filter(
      (channel) =>
        channel &&
        (available.has(channel) ||
          (channel === "WHATSAPP" && isWhatsAppTestShop(shop.business_id))),
    );

    for (const channel of channels) {
      let remaining = MAX_PER_SHOP_CHANNEL;
      let shopBlocked = false;

      for (const stage of getStages(settings, today)) {
        const invoiceIds = await findInvoices({
          businessId: shop.business_id,
          channel,
          stage,
        });

        for (const invoiceId of invoiceIds) {
          if (
            shopBlocked ||
            remaining <= 0 ||
            failures[channel] >= MAX_FAILURES_IN_A_ROW
          ) {
            break;
          }

          // A long run must not continue past the sending hours.
          if (!isSendingTime(now())) return summary;

          remaining -= 1;

          const result = await senders[channel]({
            businessId: shop.business_id,
            invoiceId,
            schedule: { key: stage.scheduleKey },
          });

          if (result.status < 300) {
            summary.sent += 1;
            failures[channel] = 0;
            continue;
          }

          summary.notSent += 1;

          if (SHOP_LEVEL_CODES.has(result.body?.code)) {
            shopBlocked = true;
          } else if (result.status >= 500) {
            failures[channel] += 1;
          }

          console.warn("[Automatic Reminders] Not sent:", {
            businessId: shop.business_id,
            invoiceId,
            channel,
            status: result.status,
            code: result.body?.code,
          });
        }
      }
    }
  }

  return summary;
}

module.exports = {
  getIndiaTime,
  isSendingTime,
  getStages,
  isMissingMigration,
  getAutomaticSettings,
  saveAutomaticSettings,
  setCustomerOptOut,
  sendDueReminders,
};
