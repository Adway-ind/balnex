/**
 * More than one business per login.
 *
 * A login's first business (users.business_id) pays. Each extra business
 * points to it in billing_business_id and uses its plan. Every business keeps
 * its own customers, invoices and settings, and its own limits. The plan's
 * "businesses" limit sets how many a login can have.
 *
 * GET  /api/businesses             the login's businesses
 * POST /api/businesses             add a business
 * POST /api/businesses/:id/switch  a new sign-in token for that business
 */
const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const {
  requireActiveSubscription,
} = require("../middleware/subscriptionMiddleware");
const {
  claimRequest,
  commitRequest,
  protectRequest,
  replyIfSaved,
  saveReply,
} = require("../middleware/requestKey");
const {
  countUsage,
  getLimits,
  loadPlan,
  lockPlan,
  replyToLimit,
  requireRoom,
} = require("../services/planLimits");
const { getStateName } = require("../services/gst/shopState");
const { createToken } = require("./authRoutes");

const router = express.Router();
router.use(requireAuth);

const NAME_MAX = 150;

const sendError = (res, status, message, extra = {}) =>
  res.status(status).json({ success: false, message, ...extra });

// Only the owner can add or open businesses. Staff logins aren't built yet,
// but this keeps them out when they are.
function requireOwner(req, res, next) {
  if (req.user.role !== "OWNER") {
    return sendError(res, 403, "Only the owner can manage businesses.");
  }
  return next();
}

async function listBusinesses(db, homeBusinessId) {
  const [rows] = await db.execute(
    `SELECT id, name, state_code, state_name, account_status,
            billing_business_id IS NULL AS is_main, created_at
       FROM businesses
      WHERE id = ? OR billing_business_id = ?
      ORDER BY id = ? DESC, id`,
    [homeBusinessId, homeBusinessId, homeBusinessId],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    state_code: row.state_code,
    state_name: row.state_name,
    account_status: row.account_status,
    is_main: Boolean(Number(row.is_main)),
    created_at: row.created_at,
  }));
}

/** Read and check a new business's details. */
function readBusiness(body) {
  const name = String(body?.name ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { error: "Enter the business name." };
  if (name.length > NAME_MAX) {
    return { error: `The business name can be up to ${NAME_MAX} characters.` };
  }

  const stateCode = String(body?.state_code ?? "").trim();
  if (stateCode && !getStateName(stateCode)) {
    return { error: "Choose a valid state." };
  }

  return {
    name,
    stateCode: stateCode || null,
    stateName: stateCode ? getStateName(stateCode) : null,
  };
}

router.get("/", async (req, res) => {
  try {
    const [businesses, plan] = await Promise.all([
      listBusinesses(pool, req.user.homeBusinessId),
      loadPlan(pool, req.user.businessId),
    ]);
    const limit = plan ? getLimits(plan).businesses : 1;

    res.setHeader("Cache-Control", "private, no-store");
    return res.json({
      success: true,
      data: {
        current_id: req.user.businessId,
        businesses: businesses.map((business) => ({
          ...business,
          is_current: business.id === req.user.businessId,
        })),
        // null means unlimited.
        limit,
        used: plan ? await countUsage(pool, plan, "businesses") : businesses.length,
        plan_valid: Boolean(plan && Number(plan.subscription_valid)),
      },
    });
  } catch (error) {
    console.error("List businesses error:", error.message);
    return sendError(res, 500, "Unable to load your businesses.");
  }
});

router.post(
  "/",
  requireOwner,
  protectRequest("BUSINESS_ADD"),
  requireActiveSubscription,
  async (req, res) => {
    const data = readBusiness(req.body);
    if (data.error) return sendError(res, 400, data.error);

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await claimRequest(conn, req);

      // The plan is the first business's, so two requests from any business
      // on this login wait for each other here.
      const plan = await lockPlan(conn, req.user.homeBusinessId);
      await requireRoom(conn, plan, "businesses");

      const [result] = await conn.execute(
        `INSERT INTO businesses (name, state_code, state_name, billing_business_id)
         VALUES (?, ?, ?, ?)`,
        [data.name, data.stateCode, data.stateName, req.user.homeBusinessId],
      );
      const id = Number(result.insertId);

      const reply = {
        success: true,
        message: `${data.name} has been added.`,
        data: {
          id,
          name: data.name,
          state_code: data.stateCode,
          state_name: data.stateName,
          is_main: false,
        },
      };
      await saveReply(conn, req, reply);
      await commitRequest(conn, req);
      return res.status(201).json(reply);
    } catch (error) {
      await conn.rollback().catch(() => {});
      if (await replyIfSaved(error, req, res)) return undefined;
      if (replyToLimit(error, res)) return undefined;
      if (error.code === "ER_BAD_FIELD_ERROR") {
        return sendError(res, 503, "Adding businesses isn't ready yet. Run migration 019.");
      }
      console.error("Add business error:", error.message);
      return sendError(res, 500, "Unable to add the business. Nothing was saved.");
    } finally {
      conn.release();
    }
  },
);

router.post("/:id/switch", requireOwner, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return sendError(res, 400, "Choose a business.");
  }

  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.name, u.email, u.role, u.token_version,
              u.business_id AS home_business_id,
              b.id AS business_id, b.name AS business_name, b.account_status
         FROM users u
         JOIN businesses b
           ON b.id = ?
          AND (b.id = u.business_id OR b.billing_business_id = u.business_id)
        WHERE u.id = ?
        LIMIT 1`,
      [id, req.user.userId],
    );
    const row = rows[0];
    if (!row) return sendError(res, 404, "This business isn't on your login.");
    if (row.account_status !== "ACTIVE") {
      return sendError(res, 403, "This business is suspended. Please contact Balnex support.", {
        code: "BUSINESS_ACCOUNT_SUSPENDED",
      });
    }

    const user = {
      id: Number(row.id),
      businessId: Number(row.business_id),
      homeBusinessId: Number(row.home_business_id),
      name: row.name,
      email: row.email,
      role: row.role,
      token_version: Number(row.token_version),
    };
    res.setHeader("Cache-Control", "private, no-store");
    return res.json({
      success: true,
      message: `Switched to ${row.business_name}.`,
      token: createToken(user),
      user,
      business: { id: user.businessId, name: row.business_name },
    });
  } catch (error) {
    console.error("Switch business error:", error.message);
    return sendError(res, 500, "Unable to switch business.");
  }
});

module.exports = router;
