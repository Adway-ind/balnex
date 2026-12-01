
const express = require("express");

const { requireAuth } = require("../middleware/authMiddleware");
const {
  requireActiveSubscription,
} = require("../middleware/subscriptionMiddleware");

const { askBalnexAgent } = require("../ai/agent");

const router = express.Router();

const { PLAN_FEATURES, planHasFeature } = require("../config/plans");

function requireAnalyticsPlan(req, res, next) {
  if (!planHasFeature(req.subscription, PLAN_FEATURES.ANALYTICS)) {
    return res.status(403).json({
      success: false,
      code: "ANALYTICS_PLAN_REQUIRED",
      message:
        "The AI assistant is available with Pro and Premium plans.",
    });
  }

  next();
}

// Apply authentication and subscription restrictions.
router.use(
  requireAuth,
  requireActiveSubscription,
  requireAnalyticsPlan
);

// POST /api/ai-agent/chat
router.post("/chat", async (req, res) => {
  const question = req.body?.message;

  if (
    typeof question !== "string" ||
    !question.trim() ||
    question.trim().length > 500
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a question of 1 to 500 characters.",
    });
  }

  try {
    // Always use the authenticated user's business ID.
    const businessId = req.user.businessId;

    const answer = await askBalnexAgent(
      businessId,
      question.trim()
    );

    return res.json({
      success: true,
      answer,
    });
  } catch (error) {
    console.error("Balnex AI agent error:", {
      message: error.message,
      businessId: req.user?.businessId,
    });

    return res.status(503).json({
      success: false,
      message:
        "The AI assistant is temporarily unavailable. Please try again.",
    });
  }
});

module.exports = router;
