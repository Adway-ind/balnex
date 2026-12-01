const express = require("express");
const { requireAuth } = require("../middleware/authMiddleware");
const {
  analyticsChatRateLimiter,
} = require("../middleware/analyticsAiRateLimiter");
const { getChat, resetChat, sendMessage } = require("../services/chatService");

const router = express.Router();

// Help is available on every plan. chatService checks the plan for every
// question before using any shop data.
router.use(requireAuth);

function sendError(res, error) {
  if (!error.expose) {
    // Never log questions, answers, shop data or the full Gemini error, which
    // includes the request and the API key.
    console.error("Chat error:", {
      message: error.message,
      code: error.code,
      providerStatus: error.response?.status,
    });
  }

  return res.status(error.expose ? error.status : 503).json({
    success: false,
    code: error.expose ? error.code : "CHAT_UNAVAILABLE",
    message: error.expose
      ? error.message
      : "The chat isn't available right now. Try again shortly.",
  });
}

const getOwner = (req) => ({
  businessId: req.user.businessId,
  userId: req.user.userId,
});

// GET /api/chat
router.get("/", async (req, res) => {
  try {
    return res.json({ success: true, ...(await getChat(getOwner(req))) });
  } catch (error) {
    return sendError(res, error);
  }
});

// POST /api/chat
// Body: { message, conversationId? }
// Earlier messages always come from the database, never from the browser.
router.post("/", analyticsChatRateLimiter, async (req, res) => {
  try {
    const result = await sendMessage({
      ...getOwner(req),
      message: req.body?.message,
      conversationId: req.body?.conversationId ?? null,
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

// POST /api/chat/reset
router.post("/reset", async (req, res) => {
  try {
    await resetChat(getOwner(req));

    return res.json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
