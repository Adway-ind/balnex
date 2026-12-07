// Subscription offers and festival themes, for the admin panel.
//
//   /api/platform-admin/offers            offers on plan prices
//   /api/platform-admin/festival-themes   the main website's festival looks
//
// Seeing them needs plans.read. Changing them needs plans.update or
// plans.manage, like plan prices.

const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");
const {
  FESTIVALS,
  currentTheme,
  indiaToday,
  readOffer,
  readTheme,
} = require("../services/offers");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CYCLES = ["ANY", "MONTHLY", "ANNUAL"];

function requireEditor(req, res, next) {
  const permissions = req.platformAdmin?.permissions || [];
  if (!["plans.update", "plans.manage"].some((key) => permissions.includes(key))) {
    return res.status(403).json({
      success: false,
      message: "You do not have permission to perform this action.",
    });
  }
  next();
}

const isDay = (value) =>
  typeof value === "string" &&
  DAY.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const text = (value) => (typeof value === "string" ? value.trim() : "");

function audit(req, actionKey, targetType, targetId, metadata) {
  return writeAdminAuditLog({
    adminId: req.platformAdmin.id,
    actionKey,
    targetType,
    targetId,
    req,
    metadata,
  }).catch((error) => console.error("Offer audit log error:", error.message));
}

function missingTables(error, res) {
  if (error.code !== "ER_NO_SUCH_TABLE" && error.code !== "ER_BAD_FIELD_ERROR") {
    return false;
  }
  res.status(503).json({
    success: false,
    message:
      "Offers and festival themes aren't set up in the database yet. Run migration 016_offers_and_festival_themes.sql.",
  });
  return true;
}

/** "LIVE", "SCHEDULED", "ENDED" or "OFF". */
function offerStatus(offer, today) {
  if (!offer.is_active) return "OFF";
  if (offer.ends_on < today) return "ENDED";
  if (offer.starts_on > today) return "SCHEDULED";
  return "LIVE";
}

/** Check an offer from the admin panel. Returns { errors, offer }. */
function checkOffer(body, planIds) {
  const errors = [];
  const name = text(body.name);
  const description = text(body.description);
  const type = String(body.discount_type || "").toUpperCase();
  const value = Number(body.discount_value);
  const cycle = String(body.billing_cycle || "ANY").toUpperCase();
  const festival = body.festival_key ? String(body.festival_key).toUpperCase() : null;
  const plans = body.plan_ids == null ? null : body.plan_ids;

  if (name.length < 2 || name.length > 80) errors.push("Give the offer a name of 2 to 80 characters.");
  if (description.length > 240) errors.push("Keep the description to 240 characters.");
  if (!["PERCENT", "FLAT"].includes(type)) errors.push("Choose a percentage or a rupee discount.");
  if (type === "PERCENT" && !(value >= 1 && value <= 90)) {
    errors.push("A percentage discount must be between 1% and 90%.");
  }
  if (type === "FLAT" && !(value >= 1 && value <= 100000)) {
    errors.push("A rupee discount must be between ₹1 and ₹1,00,000.");
  }
  if (!Number.isFinite(value) || Math.round(value * 100) !== value * 100) {
    errors.push("Use at most two decimal places for the discount.");
  }
  if (!CYCLES.includes(cycle)) errors.push("Choose monthly, yearly or both.");
  if (!isDay(body.starts_on) || !isDay(body.ends_on)) {
    errors.push("Choose a start and an end date.");
  } else if (body.ends_on < body.starts_on) {
    errors.push("The end date can't be before the start date.");
  }
  if (festival && !FESTIVALS.includes(festival)) errors.push("Choose one of the listed festivals.");
  if (
    plans !== null &&
    (!Array.isArray(plans) ||
      !plans.length ||
      new Set(plans).size !== plans.length ||
      !plans.every((id) => planIds.includes(Number(id))))
  ) {
    errors.push("Choose at least one plan, or all plans.");
  }

  return {
    errors,
    offer: {
      name,
      description: description || null,
      discount_type: type,
      discount_value: value,
      plan_ids_json: plans === null ? null : JSON.stringify(plans.map(Number).sort((a, b) => a - b)),
      billing_cycle: cycle,
      starts_on: body.starts_on,
      ends_on: body.ends_on,
      festival_key: festival,
      is_active: body.is_active === false ? 0 : 1,
    },
  };
}

async function loadPlans() {
  const [rows] = await pool.execute(
    `SELECT id, plan_key, name, monthly_price, annual_price, currency, is_active
       FROM subscription_plans
      ORDER BY display_order ASC, id ASC`,
  );
  return rows.map((plan) => ({
    id: Number(plan.id),
    plan_key: plan.plan_key,
    name: plan.name,
    monthly_price: Number(plan.monthly_price),
    annual_price: Number(plan.annual_price),
    currency: plan.currency || "INR",
    is_active: Number(plan.is_active) === 1,
  }));
}

async function loadThemes() {
  const [rows] = await pool.execute(
    `SELECT festival_key, name, starts_on, ends_on, is_enabled, is_forced,
            headline, message
       FROM festival_themes`,
  );
  return rows
    .map(readTheme)
    .sort((a, b) => FESTIVALS.indexOf(a.festival_key) - FESTIVALS.indexOf(b.festival_key));
}

// =====================================================
// OFFERS
// =====================================================

const offers = express.Router();
offers.use(requirePlatformAdmin);

// GET /api/platform-admin/offers
offers.get("/", requireAdminPermission("plans.read"), async (req, res) => {
  try {
    const today = indiaToday();
    const [[rows], plans, themes, [uses]] = await Promise.all([
      pool.execute(
        `SELECT id, name, description, discount_type, discount_value,
                plan_ids_json, billing_cycle, starts_on, ends_on,
                festival_key, is_active, created_at
           FROM subscription_offers
          ORDER BY starts_on DESC, id DESC`,
      ),
      loadPlans(),
      loadThemes(),
      pool.execute(
        `SELECT offer_id, COUNT(*) AS count, COALESCE(SUM(list_amount - amount), 0) AS discount
           FROM subscription_payments
          WHERE offer_id IS NOT NULL AND payment_status = 'PAID'
          GROUP BY offer_id`,
      ),
    ]);
    const used = new Map(uses.map((row) => [Number(row.offer_id), row]));

    return res.json({
      success: true,
      today,
      plans,
      festivals: themes.map(({ festival_key, name }) => ({ festival_key, name })),
      offers: rows.map((row) => {
        const offer = readOffer(row);
        const use = used.get(offer.id);
        return {
          ...offer,
          status: offerStatus(offer, today),
          paid_count: use ? Number(use.count) : 0,
          discount_given: use ? Number(use.discount) : 0,
        };
      }),
    });
  } catch (error) {
    if (missingTables(error, res)) return;
    console.error("Load offers error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load offers." });
  }
});

// POST /api/platform-admin/offers
offers.post("/", requireEditor, async (req, res) => {
  try {
    const plans = await loadPlans();
    const { errors, offer } = checkOffer(req.body || {}, plans.map((plan) => plan.id));
    if (errors.length) {
      return res.status(400).json({ success: false, message: errors[0], errors });
    }

    const [result] = await pool.execute(
      `INSERT INTO subscription_offers
         (name, description, discount_type, discount_value, plan_ids_json,
          billing_cycle, starts_on, ends_on, festival_key, is_active,
          created_by_admin_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        offer.name,
        offer.description,
        offer.discount_type,
        offer.discount_value,
        offer.plan_ids_json,
        offer.billing_cycle,
        offer.starts_on,
        offer.ends_on,
        offer.festival_key,
        offer.is_active,
        req.platformAdmin.id,
      ],
    );

    await audit(req, "offers.create", "subscription_offer", result.insertId, offer);
    return res.status(201).json({ success: true, message: "Offer saved.", id: result.insertId });
  } catch (error) {
    if (missingTables(error, res)) return;
    console.error("Create offer error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to save the offer." });
  }
});

// PATCH /api/platform-admin/offers/:id
offers.patch("/:id", requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "Invalid offer." });
  }

  try {
    const plans = await loadPlans();
    const { errors, offer } = checkOffer(req.body || {}, plans.map((plan) => plan.id));
    if (errors.length) {
      return res.status(400).json({ success: false, message: errors[0], errors });
    }

    const [result] = await pool.execute(
      `UPDATE subscription_offers
          SET name = ?, description = ?, discount_type = ?, discount_value = ?,
              plan_ids_json = ?, billing_cycle = ?, starts_on = ?, ends_on = ?,
              festival_key = ?, is_active = ?
        WHERE id = ?`,
      [
        offer.name,
        offer.description,
        offer.discount_type,
        offer.discount_value,
        offer.plan_ids_json,
        offer.billing_cycle,
        offer.starts_on,
        offer.ends_on,
        offer.festival_key,
        offer.is_active,
        id,
      ],
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: "Offer not found." });
    }

    await audit(req, "offers.update", "subscription_offer", id, offer);
    return res.json({ success: true, message: "Offer updated." });
  } catch (error) {
    if (missingTables(error, res)) return;
    console.error("Update offer error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to update the offer." });
  }
});

// PATCH /api/platform-admin/offers/:id/status   { is_active }
offers.patch("/:id/status", requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  const active = req.body?.is_active;
  if (!Number.isSafeInteger(id) || id <= 0 || typeof active !== "boolean") {
    return res.status(400).json({ success: false, message: "Send a valid offer and is_active." });
  }

  try {
    const [result] = await pool.execute(
      "UPDATE subscription_offers SET is_active = ? WHERE id = ?",
      [active ? 1 : 0, id],
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: "Offer not found." });
    }

    await audit(req, active ? "offers.activate" : "offers.deactivate", "subscription_offer", id, {
      is_active: active,
    });
    return res.json({ success: true, message: active ? "Offer turned on." : "Offer turned off." });
  } catch (error) {
    if (missingTables(error, res)) return;
    console.error("Offer status error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to change the offer." });
  }
});

// DELETE /api/platform-admin/offers/:id
// Only for offers nobody has paid with. Others are turned off instead, so
// payment history keeps its offer.
offers.delete("/:id", requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: "Invalid offer." });
  }

  try {
    const [[use]] = await pool.execute(
      "SELECT COUNT(*) AS count FROM subscription_payments WHERE offer_id = ?",
      [id],
    );
    if (Number(use.count) > 0) {
      return res.status(409).json({
        success: false,
        message: "Shops have used this offer, so it can't be deleted. Turn it off instead.",
      });
    }

    const [result] = await pool.execute("DELETE FROM subscription_offers WHERE id = ?", [id]);
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: "Offer not found." });
    }

    await audit(req, "offers.delete", "subscription_offer", id, null);
    return res.json({ success: true, message: "Offer deleted." });
  } catch (error) {
    if (missingTables(error, res)) return;
    console.error("Delete offer error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to delete the offer." });
  }
});

// =====================================================
// FESTIVAL THEMES
// =====================================================

const themes = express.Router();
themes.use(requirePlatformAdmin);

// GET /api/platform-admin/festival-themes
themes.get("/", requireAdminPermission("plans.read"), async (req, res) => {
  try {
    const today = indiaToday();
    const list = await loadThemes();
    const current = currentTheme(list, today);
    return res.json({
      success: true,
      today,
      current: current ? current.festival_key : null,
      themes: list,
    });
  } catch (error) {
    if (missingTables(error, res)) return;
    console.error("Load festival themes error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load festival themes." });
  }
});

// PATCH /api/platform-admin/festival-themes/:key
// { starts_on, ends_on, is_enabled, is_forced, headline, message }
themes.patch("/:key", requireEditor, async (req, res) => {
  const key = String(req.params.key || "").toUpperCase();
  const body = req.body || {};
  const headline = text(body.headline);
  const message = text(body.message);
  const startsOn = body.starts_on || null;
  const endsOn = body.ends_on || null;
  const errors = [];

  if (!FESTIVALS.includes(key)) {
    return res.status(404).json({ success: false, message: "Festival not found." });
  }
  if (typeof body.is_enabled !== "boolean" || typeof body.is_forced !== "boolean") {
    errors.push("Send is_enabled and is_forced as true or false.");
  }
  if (headline.length < 2 || headline.length > 120) errors.push("Write a headline of 2 to 120 characters.");
  if (message.length > 240) errors.push("Keep the message to 240 characters.");
  if ((startsOn && !isDay(startsOn)) || (endsOn && !isDay(endsOn))) errors.push("Use valid dates.");
  if (Boolean(startsOn) !== Boolean(endsOn)) errors.push("Choose both dates, or neither.");
  if (startsOn && endsOn && endsOn < startsOn) errors.push("The end date can't be before the start date.");
  if (body.is_enabled && !body.is_forced && !startsOn) {
    errors.push("Choose dates for this festival, or show it now.");
  }
  if (errors.length) {
    return res.status(400).json({ success: false, message: errors[0], errors });
  }

  const forced = body.is_enabled && body.is_forced;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Only one festival can be forced on.
    if (forced) {
      await connection.execute(
        "UPDATE festival_themes SET is_forced = 0 WHERE festival_key <> ?",
        [key],
      );
    }
    const [result] = await connection.execute(
      `UPDATE festival_themes
          SET starts_on = ?, ends_on = ?, is_enabled = ?, is_forced = ?,
              headline = ?, message = ?, updated_by_admin_id = ?
        WHERE festival_key = ?`,
      [
        startsOn,
        endsOn,
        body.is_enabled ? 1 : 0,
        forced ? 1 : 0,
        headline,
        message || null,
        req.platformAdmin.id,
        key,
      ],
    );
    if (!result.affectedRows) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Festival not found." });
    }
    await connection.commit();

    await audit(req, "festival_themes.update", "festival_theme", key, {
      starts_on: startsOn,
      ends_on: endsOn,
      is_enabled: body.is_enabled,
      is_forced: forced,
    });
    return res.json({ success: true, message: "Festival theme saved." });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (missingTables(error, res)) return;
    console.error("Save festival theme error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to save the festival theme." });
  } finally {
    if (connection) connection.release();
  }
});

module.exports = { offers, themes };
