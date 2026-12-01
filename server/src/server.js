
const path = require("path");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env"),
});

const app = require("./app");
const pool = require("./config/db");

const {
  startSubscriptionExpiryJob,
} = require("./jobs/subscriptionExpiryJob");

const {
  startSarvamWebhookRecoveryJob,
} = require("./jobs/sarvamWebhookRecoveryJob");

const {
  startAutomaticReminderJob,
} = require("./jobs/automaticReminderJob");

const { startChatCleanupJob } = require("./jobs/chatCleanupJob");

const PORT = process.env.PORT || 5000;

async function startServer() {
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.ping();

    console.log("DB connected successfully");

    startSubscriptionExpiryJob();

    if (process.env.DISABLE_SARVAM_RECOVERY !== "true") {
      startSarvamWebhookRecoveryJob();
    }

    // Set this on test servers that use a copy of real customer data.
    if (process.env.DISABLE_AUTOMATIC_REMINDERS !== "true") {
      startAutomaticReminderJob();
    }

    startChatCleanupJob();

    app.listen(PORT, () => {
      console.log(`Balnex API running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error);
    process.exitCode = 1;
  } finally {
    if (connection) {
      connection.release();
    }
  }
}

startServer();
