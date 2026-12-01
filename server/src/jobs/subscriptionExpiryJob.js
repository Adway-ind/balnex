
const cron = require("node-cron");
const pool = require("../config/db");
const {
  sendSubscriptionReminderEmail,
} = require("../services/emailService");

// Finalize subscriptions whose trial or billing period has actually ended.
async function expireSubscriptions() {
  try {
    const [result] = await pool.execute(
      `UPDATE business_subscriptions
       SET status = CASE
             WHEN cancel_at_period_end = 1 THEN 'CANCELLED'
             ELSE 'EXPIRED'
           END,
           cancelled_at = CASE
             WHEN cancel_at_period_end = 1
               THEN COALESCE(cancelled_at, CURRENT_TIMESTAMP)
             ELSE cancelled_at
           END,
           cancel_at_period_end = 0,
           updated_at = CURRENT_TIMESTAMP
       WHERE (
         status = 'TRIALING'
         AND trial_ends_at IS NOT NULL
         AND trial_ends_at <= CURRENT_TIMESTAMP
       ) OR (
         status = 'ACTIVE'
         AND current_period_ends_at IS NOT NULL
         AND current_period_ends_at <= CURRENT_TIMESTAMP
       )`,
    );

    console.log(
      result.affectedRows > 0
        ? `[Subscription Expiry] Finalized ${result.affectedRows} subscription(s).`
        : "[Subscription Expiry] No subscriptions to finalize.",
    );
  } catch (error) {
    console.error("[Subscription Expiry] Failed:", error.message);
  }
}

// Reminders: trials, automatic renewals, and scheduled cancellations.
async function sendSubscriptionExpiryReminders() {
  try {
    const [subscriptions] = await pool.execute(
      `SELECT
         bs.id AS subscription_id,
         bs.status,
         bs.cancel_at_period_end,
         bs.trial_ends_at,
         bs.current_period_ends_at,
         b.name AS business_name,
         sp.name AS plan_name,
         (
           SELECT u.email
           FROM users u
           WHERE u.business_id = bs.business_id
             AND u.role = 'OWNER'
           ORDER BY u.id
           LIMIT 1
         ) AS owner_email
       FROM business_subscriptions bs
       JOIN businesses b ON b.id = bs.business_id
       JOIN subscription_plans sp ON sp.id = bs.plan_id
       WHERE (
         bs.status = 'TRIALING'
         AND bs.trial_ends_at >= DATE_ADD(CURDATE(), INTERVAL 3 DAY)
         AND bs.trial_ends_at < DATE_ADD(CURDATE(), INTERVAL 5 DAY)
       ) OR (
         bs.status = 'ACTIVE'
         AND bs.cancel_at_period_end = 0
         AND bs.current_period_ends_at >= DATE_ADD(CURDATE(), INTERVAL 3 DAY)
         AND bs.current_period_ends_at < DATE_ADD(CURDATE(), INTERVAL 5 DAY)
       ) OR (
         bs.status = 'ACTIVE'
         AND bs.cancel_at_period_end = 1
         AND bs.current_period_ends_at >= DATE_ADD(CURDATE(), INTERVAL 3 DAY)
         AND bs.current_period_ends_at < DATE_ADD(CURDATE(), INTERVAL 5 DAY)
       )`,
    );

    console.log(
      `[Subscription Reminder] Found ${subscriptions.length} eligible subscription(s).`,
    );

    for (const subscription of subscriptions) {
      const isTrial = subscription.status === "TRIALING";
      const isCancellation =
        subscription.status === "ACTIVE" &&
        Number(subscription.cancel_at_period_end) === 1;

      const reminderType = isTrial
        ? "TRIAL_EXPIRY"
        : isCancellation
          ? "CANCELLATION_EXPIRY"
          : "RENEWAL";

      const periodEnd = isTrial
        ? subscription.trial_ends_at
        : subscription.current_period_ends_at;

      if (!subscription.owner_email || !periodEnd) {
        console.warn(
          `[Subscription Reminder] Missing owner email or end date for subscription ${subscription.subscription_id}.`,
        );
        continue;
      }

      // Check whether this reminder has already been processed.
      const [existing] = await pool.execute(
        `SELECT id, status
         FROM subscription_reminder_logs
         WHERE subscription_id = ?
           AND reminder_type = ?
           AND period_end_at = ?
         LIMIT 1`,
        [subscription.subscription_id, reminderType, periodEnd],
      );

      if (existing.length && existing[0].status !== "FAILED") {
        console.log(
          `[Subscription Reminder] Skipping subscription ${subscription.subscription_id}; status=${existing[0].status}.`,
        );
        continue;
      }

      let logId;

      if (existing.length) {
        logId = existing[0].id;

        const [retry] = await pool.execute(
          `UPDATE subscription_reminder_logs
           SET status = 'PROCESSING',
               email_to = ?,
               error_message = NULL
           WHERE id = ? AND status = 'FAILED'`,
          [subscription.owner_email, logId],
        );

        if (retry.affectedRows !== 1) {
          continue;
        }
      } else {
        const [insert] = await pool.execute(
          `INSERT IGNORE INTO subscription_reminder_logs
             (subscription_id, reminder_type, period_end_at, email_to, status)
           VALUES (?, ?, ?, ?, 'PROCESSING')`,
          [
            subscription.subscription_id,
            reminderType,
            periodEnd,
            subscription.owner_email,
          ],
        );

        if (insert.affectedRows !== 1) {
          console.log(
            `[Subscription Reminder] Existing reminder claim found for subscription ${subscription.subscription_id}.`,
          );
          continue;
        }

        logId = insert.insertId;
      }

      try {
        const formattedDate = new Date(periodEnd).toLocaleDateString(
          "en-IN",
          {
            day: "numeric",
            month: "long",
            year: "numeric",
          },
        );

        const subject = isTrial
          ? "Your Balnex free trial ends soon"
          : isCancellation
            ? "Your Balnex access ends soon"
            : "Your Balnex subscription period ends soon";

        const message = isTrial
          ? "Your Balnex free trial is approaching its end date."
          : isCancellation
            ? "Your Balnex subscription is scheduled to end because cancellation has been requested. Your access is expected to end when the current subscription period finishes."
            : "Your current Balnex subscription period is approaching its end date.";

        const nextStep = isCancellation
          ? "If you wish to continue using Balnex, sign in and review your subscription options before your access ends."
          : "Please sign in to Balnex to review your subscription and renewal options.";

        await sendSubscriptionReminderEmail({
          to: subscription.owner_email,
          subject,
          text: [
            `Hello ${subscription.business_name},`,
            "",
            message,
            "",
            `Business: ${subscription.business_name}`,
            `Plan: ${subscription.plan_name}`,
            `End date: ${formattedDate}`,
            "",
            nextStep,
            "",
            "Regards,",
            "Balnex",
          ].join("\n"),
        });

        await pool.execute(
          `UPDATE subscription_reminder_logs
           SET status = 'SENT',
               sent_at = CURRENT_TIMESTAMP,
               error_message = NULL
           WHERE id = ?`,
          [logId],
        );

        console.log(
          `[Subscription Reminder] Sent ${reminderType} for subscription ${subscription.subscription_id}.`,
        );
      } catch (emailError) {
        try {
          await pool.execute(
            `UPDATE subscription_reminder_logs
             SET status = 'FAILED',
                 error_message = ?
             WHERE id = ?`,
            [String(emailError.message).slice(0, 1000), logId],
          );
        } catch (logError) {
          console.error(
            "[Subscription Reminder] Could not update failure log:",
            logError.message,
          );
        }

        console.error(
          `[Subscription Reminder] Failed for subscription ${subscription.subscription_id}:`,
          emailError.message,
        );
      }
    }
  } catch (error) {
    console.error("[Subscription Reminder] Job failed:", error.message);
  }
}

function startSubscriptionExpiryJob() {
  cron.schedule("0 * * * *", () => {
    void expireSubscriptions();
  });

  cron.schedule("0 9 * * *", () => {
    void sendSubscriptionExpiryReminders();
  });

  void expireSubscriptions();
  void sendSubscriptionExpiryReminders();

  console.log("[Subscription Expiry] Scheduler started.");
  console.log("[Subscription Reminder] Daily scheduler started.");
}

module.exports = {
  startSubscriptionExpiryJob,
  sendSubscriptionExpiryReminders,
  expireSubscriptions,
};
