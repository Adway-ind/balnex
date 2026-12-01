const pool = require("../config/db");

// If these limits change, update the privacy policy too.
const ARCHIVED_DAYS = 30;
const OPEN_DAYS = 90;

// Limits one run. Any other old chats are deleted in later runs.
const MAX_PER_RUN = 1000;

// updated_at changes when a chat is used or archived. A chat that is replying
// was updated recently, so it can never match.
const EXPIRED = `(
  (is_archived = 1 AND updated_at < NOW() - INTERVAL ${ARCHIVED_DAYS} DAY)
  OR
  (is_archived = 0 AND updated_at < NOW() - INTERVAL ${OPEN_DAYS} DAY)
)`;

/**
 * Permanently delete old chats. The database also deletes their messages.
 *
 * Chats are found without locks, then deleted one at a time by ID. Each is
 * checked again as it is deleted, so a chat that has just been used is kept,
 * and other shops' chats are not blocked.
 */
async function deleteExpiredChats() {
  const [chats] = await pool.execute(
    `SELECT id
       FROM analytics_chat_conversations
      WHERE ${EXPIRED}
      ORDER BY updated_at, id
      LIMIT ${MAX_PER_RUN}`,
  );

  let deleted = 0;

  for (const { id } of chats) {
    const [result] = await pool.execute(
      `DELETE FROM analytics_chat_conversations WHERE id = ? AND ${EXPIRED}`,
      [id],
    );

    deleted += result.affectedRows;
  }

  return deleted;
}

module.exports = { deleteExpiredChats };
