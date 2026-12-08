const { randomUUID } = require("crypto");
const axios = require("axios");
const pool = require("../config/db");
const { PLAN_FEATURES, planHasFeature } = require("../config/plans");
const { DEFAULT_LIMITS } = require("../config/planLimits");
const {
  loadBusinessSubscription,
} = require("../middleware/subscriptionMiddleware");
const { consumeDailyGeminiQuota } = require("./analyticsAiDailyQuota");
const {
  loadAnalytics,
  loadDetailedBusinessContext,
} = require("./analyticsDataService");
const { buildSystemInstruction } = require("./chatPrompt");
const { retryDeadlock } = require("../utils/retryDeadlock");
const { areLimitsOn, getLimits } = require("./planLimits");

const MAX_QUESTION_LENGTH = 500;
const MAX_ANSWER_LENGTH = 12000;

// Earlier messages sent to Gemini, and those shown when the chat opens.
const HISTORY_FOR_AI = 10;
const HISTORY_TO_SHOW = 40;

// Used until the plan limits are on. Help chats are available on every plan, so
// their daily limit is lower.
const DAILY_LIMITS = { HELP: 20, DATA: 100 };

// A reply takes less time than this. An older one was interrupted, for example
// by a server restart, so it must not keep the chat busy.
const GEMINI_TIMEOUT_MS = 45000;
const BUSY_MINUTES = 3;

// `expose` marks messages that are safe to show to the user.
function chatError(status, code, message) {
  return Object.assign(new Error(message), { status, code, expose: true });
}

// Before migration 006, help and shop data chats cannot be kept apart.
function toChatError(error) {
  return error.code === "ER_BAD_FIELD_ERROR"
    ? chatError(
        503,
        "CHAT_NOT_READY",
        "The chat isn't ready yet. Run the shared chat migration.",
      )
    : error;
}

/**
 * Decide what this shop's chat can use. This is checked for every request.
 * Only a valid plan that includes analytics gets DATA. If the plan cannot be
 * checked, the request fails.
 */
async function getChatAccess(businessId) {
  const plan = await loadBusinessSubscription(businessId);
  const isValid = Boolean(plan) && Number(plan.subscription_valid) === 1;
  const mode =
    isValid && planHasFeature(plan, PLAN_FEATURES.ANALYTICS) ? "DATA" : "HELP";

  if (!plan || !areLimitsOn(plan)) return { mode, limit: DAILY_LIMITS[mode] };

  return {
    mode,
    // Help chats still work after a plan ends, with the lowest limit. null is
    // unlimited.
    limit: isValid
      ? (getLimits(plan).chat_questions ?? Number.MAX_SAFE_INTEGER)
      : DEFAULT_LIMITS.chat_questions,
  };
}

const getChatMode = async (businessId) =>
  (await getChatAccess(businessId)).mode;

// Always filter by mode, so a help chat never loads messages with shop data.
async function findActiveChat(db, { businessId, userId, mode }) {
  const [rows] = await db.execute(
    `SELECT id, public_id,
            is_processing = 1
              AND updated_at > NOW() - INTERVAL ${BUSY_MINUTES} MINUTE AS busy
       FROM analytics_chat_conversations
      WHERE business_id = ?
        AND user_id = ?
        AND chat_mode = ?
        AND is_archived = 0
      ORDER BY id DESC
      LIMIT 1`,
    [businessId, userId, mode],
  );

  return rows[0] || null;
}

async function loadMessages(chatId, { businessId, userId }, limit) {
  const [rows] = await pool.execute(
    `SELECT role, content
       FROM analytics_chat_messages
      WHERE conversation_id = ? AND business_id = ? AND user_id = ?
      ORDER BY id DESC
      LIMIT ${limit}`,
    [chatId, businessId, userId],
  );

  return rows.reverse();
}

async function getChat({ businessId, userId }) {
  try {
    const mode = await getChatMode(businessId);
    const owner = { businessId, userId, mode };
    const chat = await findActiveChat(pool, owner);

    return {
      mode,
      conversationId: chat?.public_id || null,
      messages: chat ? await loadMessages(chat.id, owner, HISTORY_TO_SHOW) : [],
    };
  } catch (error) {
    throw toChatError(error);
  }
}

/**
 * Run a transaction while holding the user's row lock. This stops a user's
 * requests from creating two chats, starting two replies, or clearing a chat
 * that has just started replying.
 *
 * Chat rows don't need locks of their own. Locking a search with no results
 * also blocks other shops, which can cause deadlocks.
 */
function withUserLock({ businessId, userId }, run) {
  return retryDeadlock(async () => {
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();
      // This must come first, so later reads include earlier requests.
      await connection.execute(
        // The login was already checked, and may be in an extra business.
        "SELECT id FROM users WHERE id = ? FOR UPDATE",
        [userId],
      );

      const result = await run(connection);

      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      // Never hold a connection while waiting for Gemini.
      connection.release();
    }
  });
}

// Start a new chat. Both types are cleared, so no old chat can come back if
// the shop's plan changes.
async function resetChat({ businessId, userId }) {
  try {
    await withUserLock({ businessId, userId }, async (connection) => {
      const [busy] = await connection.execute(
        `SELECT 1
           FROM analytics_chat_conversations
          WHERE business_id = ?
            AND user_id = ?
            AND chat_mode IN ('HELP', 'DATA')
            AND is_archived = 0
            AND is_processing = 1
            AND updated_at > NOW() - INTERVAL ${BUSY_MINUTES} MINUTE
          LIMIT 1`,
        [businessId, userId],
      );

      if (busy.length) {
        throw chatError(
          409,
          "CONVERSATION_BUSY",
          "Wait for the current reply, then start a new chat.",
        );
      }

      await connection.execute(
        `UPDATE analytics_chat_conversations
            SET is_archived = 1, is_processing = 0
          WHERE business_id = ? AND user_id = ? AND is_archived = 0`,
        [businessId, userId],
      );
    });
  } catch (error) {
    throw toChatError(error);
  }
}

// Open the chat and mark it as busy.
function claimChat(owner, conversationId) {
  const { businessId, userId, mode } = owner;

  return withUserLock(owner, async (connection) => {
    let chat = await findActiveChat(connection, owner);

    // The chat was cleared in another tab, or the shop's plan has changed.
    if (conversationId && chat?.public_id !== conversationId) {
      throw chatError(
        409,
        "CONVERSATION_ENDED",
        "This chat has ended or your plan has changed. Send your question again.",
      );
    }

    if (chat && Number(chat.busy) === 1) {
      throw chatError(
        409,
        "CONVERSATION_BUSY",
        "Balnex is still answering your last question.",
      );
    }

    if (!chat) {
      const publicId = randomUUID();
      const [created] = await connection.execute(
        `INSERT INTO analytics_chat_conversations
           (public_id, business_id, user_id, chat_mode)
         VALUES (?, ?, ?, ?)`,
        [publicId, businessId, userId, mode],
      );
      chat = { id: created.insertId, public_id: publicId };
    }

    const [claimed] = await connection.execute(
      `UPDATE analytics_chat_conversations
          SET is_processing = 1, updated_at = NOW()
        WHERE id = ?`,
      [chat.id],
    );

    // Cleanup may have just deleted this old chat. Stop before using Gemini.
    if (claimed.affectedRows !== 1) {
      throw chatError(
        409,
        "CONVERSATION_ENDED",
        "This chat has ended. Send your question again.",
      );
    }

    return chat;
  });
}

async function askGemini({ apiKey, model, systemInstruction, contents }) {
  const response = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig: { temperature: 0.2, maxOutputTokens: 800 },
    },
    {
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      timeout: GEMINI_TIMEOUT_MS,
    },
  );

  return (response.data?.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || "")
    .join("")
    .trim();
}

async function sendMessage({
  businessId,
  userId,
  message,
  conversationId = null,
}) {
  const question = typeof message === "string" ? message.trim() : "";

  if (!question || question.length > MAX_QUESTION_LENGTH) {
    throw chatError(
      400,
      "INVALID_QUESTION",
      `Enter a question of up to ${MAX_QUESTION_LENGTH} characters.`,
    );
  }

  if (conversationId !== null && typeof conversationId !== "string") {
    throw chatError(400, "INVALID_CONVERSATION", "Invalid chat.");
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

  if (!apiKey || !/^[a-zA-Z0-9.-]+$/.test(model)) {
    console.error("Gemini is not configured correctly.");
    throw chatError(503, "CHAT_NOT_CONFIGURED", "The chat isn't available.");
  }

  let chat = null;

  try {
    const { mode, limit } = await getChatAccess(businessId);
    const owner = { businessId, userId, mode };

    chat = await claimChat(owner, conversationId);

    // Count the request before loading any data or contacting Gemini.
    const quota = await consumeDailyGeminiQuota(businessId, limit);

    if (!quota.allowed) {
      throw chatError(
        429,
        "CHAT_DAILY_LIMIT_REACHED",
        `Your shop has reached its limit of ${quota.limit} chat questions for today. Try again after midnight, India time.`,
      );
    }

    const history = await loadMessages(chat.id, owner, HISTORY_FOR_AI);

    // Gemini needs the first message to be from the user.
    while (history[0]?.role === "model") history.shift();

    // Shop data is loaded only here, after the plan check above.
    const shopData =
      mode === "DATA"
        ? {
            analytics: await loadAnalytics(businessId),
            details: await loadDetailedBusinessContext(businessId, question),
          }
        : null;

    const answer = (
      await askGemini({
        apiKey,
        model,
        systemInstruction: buildSystemInstruction(shopData),
        contents: [...history, { role: "user", content: question }].map(
          ({ role, content }) => ({ role, parts: [{ text: content }] }),
        ),
      })
    ).slice(0, MAX_ANSWER_LENGTH);

    if (!answer) throw new Error("Gemini returned an empty answer");

    // Save both together, so a failed question does not stay in the history.
    await pool.execute(
      `INSERT INTO analytics_chat_messages
         (conversation_id, business_id, user_id, role, content)
       VALUES (?, ?, ?, 'user', ?), (?, ?, ?, 'model', ?)`,
      [
        chat.id,
        businessId,
        userId,
        question,
        chat.id,
        businessId,
        userId,
        answer,
      ],
    );

    return { mode, conversationId: chat.public_id, answer };
  } catch (error) {
    throw toChatError(error);
  } finally {
    if (chat) {
      await pool
        .execute(
          `UPDATE analytics_chat_conversations
              SET is_processing = 0
            WHERE id = ?`,
          [chat.id],
        )
        .catch((error) => {
          console.error("Unable to finish chat request:", error.message);
        });
    }
  }
}

module.exports = { getChatMode, getChat, resetChat, sendMessage };
