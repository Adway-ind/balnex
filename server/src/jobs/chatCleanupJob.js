const cron = require("node-cron");
const { deleteExpiredChats } = require("../services/chatCleanupService");

async function runChatCleanup() {
  try {
    const deleted = await deleteExpiredChats();

    console.log(`[Chat Cleanup] Deleted ${deleted} old chat(s).`);
  } catch (error) {
    console.error("[Chat Cleanup] Failed:", error.message);
  }
}

/**
 * Delete old chats at 3:30 a.m. India time each day. This is permanent, so it
 * is off unless CHAT_CLEANUP_ENABLED is exactly "true". Starting the server
 * never deletes anything. If the server is off at 3:30 a.m., cleanup waits
 * until the next day.
 */
function startChatCleanupJob() {
  if (process.env.CHAT_CLEANUP_ENABLED !== "true") {
    console.log("[Chat Cleanup] Off.");
    return;
  }

  cron.schedule("30 3 * * *", runChatCleanup, { timezone: "Asia/Kolkata" });
  console.log("[Chat Cleanup] Scheduled for 3:30 a.m. India time.");
}

module.exports = { startChatCleanupJob };
