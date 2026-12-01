const cron = require("node-cron");
const {
  sendDueReminders,
  isMissingMigration,
} = require("../services/automaticReminderService");
const { sendEmailReminder } = require("../services/emailReminderService");
const {
  sendWhatsAppReminder,
} = require("../services/whatsappReminderService");

let isRunning = false;
let warnedAboutMigration = false;

async function runAutomaticReminders() {
  // Skip this run if the last one is still going. If two servers run this
  // job, the database still stops a scheduled reminder being tried twice.
  if (isRunning) return;

  isRunning = true;

  try {
    const summary = await sendDueReminders({
      senders: { EMAIL: sendEmailReminder, WHATSAPP: sendWhatsAppReminder },
    });

    if (summary.sent || summary.notSent) {
      console.log("[Automatic Reminders] Run finished:", summary);
    }
  } catch (error) {
    if (!isMissingMigration(error)) {
      console.error("[Automatic Reminders] Run failed:", error.message);
    } else if (!warnedAboutMigration) {
      warnedAboutMigration = true;
      console.warn(
        "[Automatic Reminders] Waiting for migration 002_automatic_reminders.sql.",
      );
    }
  } finally {
    isRunning = false;
  }
}

// Checks every 15 minutes. The service limits sending to India daytime hours,
// and nothing is sent just because the server started.
function startAutomaticReminderJob() {
  cron.schedule("*/15 * * * *", () => {
    void runAutomaticReminders();
  });

  console.log("[Automatic Reminders] Scheduler started.");
}

module.exports = { startAutomaticReminderJob, runAutomaticReminders };
