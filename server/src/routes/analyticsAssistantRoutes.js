const express = require("express");

const { requireAuth } = require("../middleware/authMiddleware");
const {
  requireActiveSubscription,
} = require("../middleware/subscriptionMiddleware");

const { loadAnalytics } = require("../services/analyticsDataService");

const router = express.Router();

const { PLAN_FEATURES, planHasFeature } = require("../config/plans");

function requireAnalyticsPlan(req, res, next) {
  if (!planHasFeature(req.subscription, PLAN_FEATURES.ANALYTICS)) {
    return res.status(403).json({
      success: false,

      code: "ANALYTICS_PLAN_REQUIRED",

      message:
        "Your plan doesn't include Reports and analytics.",
    });
  }

  return next();
}

router.use(requireAuth, requireActiveSubscription, requireAnalyticsPlan);

const QUESTION_REGISTRY = [
  {
    id: "financial_overview",

    category: "Financial",

    title: "Financial overview",

    description: "View billed, collected and outstanding amounts.",

    icon: "wallet",
  },

  {
    id: "total_collected",

    category: "Payments",

    title: "Total collected",

    description: "See total payments received.",

    icon: "credit-card",
  },

  {
    id: "monthly_collection",

    category: "Payments",

    title: "This month's collection",

    description: "See payments received this month.",

    icon: "calendar-days",
  },

  {
    id: "outstanding_amount",

    category: "Financial",

    title: "Outstanding amount",

    description: "See how much customers still owe.",

    icon: "hand-coins",
  },

  {
    id: "overdue_invoices",

    category: "Invoices",

    title: "Overdue invoices",

    description: "Check overdue invoice count and amount.",

    icon: "clock-alert",
  },

  {
    id: "invoice_status",

    category: "Invoices",

    title: "Invoice status",

    description: "Review paid, partially paid and unpaid invoices.",

    icon: "file-check",
  },

  {
    id: "top_customer",

    category: "Customers",

    title: "Top customer",

    description: "Find your highest-billed customer.",

    icon: "users",
  },

  {
    id: "six_month_trend",

    category: "Performance",

    title: "Six-month performance",

    description: "Compare monthly billing and collections.",

    icon: "chart-no-axes-combined",
  },
];

function formatCurrency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",

    currency: "INR",

    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function resolveAnalyticsQuestion(questionId, analytics) {
  switch (questionId) {
    case "financial_overview":
      return {
        title: "Financial overview",

        answer: [
          `Total billed: ${formatCurrency(analytics.billedTotal)}`,

          `Total collected: ${formatCurrency(analytics.collectedTotal)}`,

          `Outstanding: ${formatCurrency(analytics.outstandingTotal)}`,

          `Overdue: ${formatCurrency(analytics.overdueTotal)}`,
        ].join("\n"),

        data: {
          billed: analytics.billedTotal,

          collected: analytics.collectedTotal,

          outstanding: analytics.outstandingTotal,

          overdue: analytics.overdueTotal,
        },
      };

    case "total_collected":
      return {
        title: "Total collected",

        answer: `You have collected ${formatCurrency(analytics.collectedTotal)} across ${analytics.totalInvoices} invoices.`,

        data: {
          collected: analytics.collectedTotal,

          invoiceCount: analytics.totalInvoices,
        },
      };

    case "monthly_collection":
      return {
        title: "This month's collection",

        answer: `You have collected ${formatCurrency(analytics.currentMonth.collected)} this month.`,

        data: analytics.currentMonth,
      };

    case "outstanding_amount":
      return {
        title: "Outstanding amount",

        answer: `Your total outstanding amount is ${formatCurrency(analytics.outstandingTotal)}.`,

        data: {
          outstanding: analytics.outstandingTotal,

          unpaidInvoices: analytics.unpaidCount,

          partiallyPaidInvoices: analytics.partialCount,
        },
      };

    case "overdue_invoices":
      return {
        title: "Overdue invoices",

        answer: `${analytics.overdueCount} invoices are overdue, with a combined outstanding balance of ${formatCurrency(analytics.overdueTotal)}.`,

        data: {
          overdueCount: analytics.overdueCount,

          overdueAmount: analytics.overdueTotal,
        },
      };

    case "invoice_status":
      return {
        title: "Invoice status",

        answer: [
          `Total invoices: ${analytics.totalInvoices}`,

          `Paid: ${analytics.paidCount}`,

          `Partially paid: ${analytics.partialCount}`,

          `Unpaid: ${analytics.unpaidCount}`,
        ].join("\n"),

        data: {
          total: analytics.totalInvoices,

          paid: analytics.paidCount,

          partiallyPaid: analytics.partialCount,

          unpaid: analytics.unpaidCount,
        },
      };

    case "top_customer":
      if (!analytics.topCustomer) {
        return {
          title: "Top customer",

          answer: "There is no customer invoice activity available yet.",

          data: null,
        };
      }

      return {
        title: "Top customer",

        answer: `${analytics.topCustomer.name} is your highest-billed customer, with ${formatCurrency(analytics.topCustomer.billed)} billed.`,

        data: analytics.topCustomer,
      };

    case "six_month_trend":
      return {
        title: "Six-month performance",

        answer: analytics.monthly

          .map(
            (month) =>
              `${month.label}: Billed ${formatCurrency(month.billed)}, Collected ${formatCurrency(month.collected)}`,
          )

          .join("\n"),

        data: analytics.monthly,
      };

    default:
      return null;
  }
}

router.get("/summary", async (req, res) => {
  try {
    const analytics = await loadAnalytics(req.user.businessId);

    return res.json({ success: true, analytics });
  } catch (error) {
    console.error("Analytics assistant summary error:", error.message);

    return res.status(500).json({
      success: false,

      message: "Unable to generate your analytics report.",
    });
  }
});

router.get("/questions", (req, res) => {
  return res.json({
    success: true,

    questions: QUESTION_REGISTRY,
  });
});

router.post("/question", async (req, res) => {
  const questionId = req.body?.questionId;

  if (
    typeof questionId !== "string" ||
    !QUESTION_REGISTRY.some((question) => question.id === questionId)
  ) {
    return res.status(400).json({
      success: false,

      code: "INVALID_QUESTION",

      message: "Please select a valid predefined question.",
    });
  }

  try {
    const analytics = await loadAnalytics(req.user.businessId);

    const result = resolveAnalyticsQuestion(questionId, analytics);

    if (!result) {
      return res.status(400).json({
        success: false,

        message: "This question is not supported.",
      });
    }

    return res.json({
      success: true,

      questionId,

      title: result.title,

      answer: result.answer,

      data: result.data,

      generatedAt: analytics.generatedAt,
    });
  } catch (error) {
    console.error("Predefined analytics question error:", {
      message: error.message,

      businessId: req.user.businessId,
    });

    return res.status(500).json({
      success: false,

      message: "Unable to retrieve this business insight.",
    });
  }
});

module.exports = router;
