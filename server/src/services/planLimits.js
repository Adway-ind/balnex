const pool = require("../config/db");
const {
  LIMITS,
  LIMIT_KEYS,
  DEFAULT_LIMITS,
  DEFAULT_TRIAL_LIMITS,
  getHighestLimits,
  readLimits,
} = require("../config/planLimits");
const {
  getIndiaDay,
  getIndiaMonth,
  getNextIndiaDay,
} = require("../utils/indiaTime");

const WARNING_PERCENT = 80;

// The business that pays: an extra business's first business, or itself.
const BILLING_ID_SQL =
  "(SELECT COALESCE(billing_business_id, id) FROM businesses WHERE id = ?)";

// Every shop's emails use the same account, which has a daily limit. This stops
// reminders from using all of it, so password resets can still be sent. Set it
// well below the email provider's limit.
const DEFAULT_REMINDERS_PER_DAY = 300;

/** Load a shop's latest plan, or null if it doesn't have one. */
async function loadPlan(db, businessId) {
  const [rows] = await db.execute(
    `SELECT
       bs.id,
       bs.business_id,
       bs.status,
       bs.cancel_at_period_end,
       bs.trial_starts_at,
       bs.trial_ends_at,
       bs.current_period_ends_at,
       bs.kept_limits_json,
       sp.plan_key,
       sp.name AS plan_name,
       sp.monthly_invoice_limit,
       sp.features_json,
       sp.feature_codes_json,
       sp.limits_json,
       tps.limits_json AS trial_limits_json,
       tps.feature_codes_json AS trial_feature_codes_json,
       CASE
         WHEN bs.status = 'TRIALING'
          AND bs.trial_ends_at > CURRENT_TIMESTAMP
           THEN 1
         WHEN bs.status = 'ACTIVE'
          AND bs.current_period_ends_at > CURRENT_TIMESTAMP
           THEN 1
         ELSE 0
       END AS subscription_valid
     FROM business_subscriptions bs
     JOIN subscription_plans sp ON sp.id = bs.plan_id
     LEFT JOIN trial_plan_settings tps ON tps.id = 1
     WHERE bs.business_id = ${BILLING_ID_SQL}
     ORDER BY bs.created_at DESC, bs.id DESC
     LIMIT 1`,
    [Number(businessId)],
  );

  if (!rows[0]) return null;
  // An extra business uses its login's first business's plan. Usage is still
  // counted for the business itself.
  return {
    ...rows[0],
    business_id: Number(businessId),
    billing_business_id: Number(rows[0].business_id),
  };
}

/**
 * Lock a shop's plan, then load it. Use this in a transaction before
 * requireRoom, so two requests can't both take the last space.
 *
 * Call it before any SELECT in the transaction that doesn't lock rows. Those
 * make later counts use older data, which would miss what another request has
 * just added.
 */
async function lockPlan(connection, businessId) {
  const [rows] = await connection.execute(
    `SELECT id
       FROM business_subscriptions
      WHERE business_id = ${BILLING_ID_SQL}
      ORDER BY created_at DESC, id DESC
      LIMIT 1
      FOR UPDATE`,
    [businessId],
  );

  return rows.length ? loadPlan(connection, businessId) : null;
}

/** Return true if the new limits are on. Migration 012 turns them on. */
const areLimitsOn = (plan) => plan?.trial_limits_json != null;

const isTrial = (plan) => plan.status === "TRIALING";

/** Return the plan's own limits, without any that the shop has kept. */
function getPlanLimits(plan) {
  return {
    ...readLimits(plan.limits_json, DEFAULT_LIMITS),
    invoices:
      plan.monthly_invoice_limit == null
        ? null
        : Number(plan.monthly_invoice_limit),
  };
}

/** Return the old limits that a shop still keeps. */
function readKeptLimits(value, now) {
  try {
    const kept = JSON.parse(value ?? "[]");
    return Array.isArray(kept)
      ? kept.filter((item) => item?.limits && new Date(item.until) > now)
      : [];
  } catch {
    return [];
  }
}

/** Return the shop's limits. null means unlimited. */
function getLimits(plan, now = new Date()) {
  const limits = getPlanLimits(plan);

  if (!areLimitsOn(plan)) {
    // Before migration 012, invoices are the only limit here.
    // Before businesses per login, every login had one business.
    const before = { invoices: limits.invoices, businesses: 1 };
    return Object.fromEntries(
      LIMIT_KEYS.map((key) => [key, before[key] ?? null]),
    );
  }
  if (isTrial(plan)) {
    return readLimits(plan.trial_limits_json, DEFAULT_TRIAL_LIMITS);
  }

  if (plan.status !== "ACTIVE") return limits;

  return readKeptLimits(plan.kept_limits_json, now).reduce(
    // Anything missing here must not raise the plan's own limit.
    (highest, kept) => getHighestLimits(highest, readLimits(kept.limits, limits)),
    limits,
  );
}

/**
 * Before a plan's limits are lowered, save the old ones for shops that already
 * paid. They keep them until their paid time ends. Use this in the same
 * transaction as the change. Returns the number of shops.
 */
async function keepLoweredLimits(connection, { planId, before, after }) {
  const isLowered = LIMIT_KEYS.some(
    (key) =>
      after[key] !== null && (before[key] === null || after[key] < before[key]),
  );
  if (!isLowered) return 0;

  const [shops] = await connection.execute(
    `SELECT id, kept_limits_json, current_period_ends_at
       FROM business_subscriptions
      WHERE plan_id = ?
        AND status = 'ACTIVE'
        AND current_period_ends_at > CURRENT_TIMESTAMP
      ORDER BY id
      FOR UPDATE`,
    [planId],
  );
  const now = new Date();

  for (const shop of shops) {
    // Each change has its own end date, so an earlier one isn't extended.
    const kept = [
      ...readKeptLimits(shop.kept_limits_json, now),
      {
        limits: before,
        until: new Date(shop.current_period_ends_at).toISOString(),
      },
    ];

    await connection.execute(
      "UPDATE business_subscriptions SET kept_limits_json = ? WHERE id = ?",
      [JSON.stringify(kept), shop.id],
    );
  }

  return shops.length;
}

/** Return the time that a limit covers. `end` is null if it never resets. */
function getPeriod(plan, key, now = new Date()) {
  switch (LIMITS[key].period) {
    case "MONTH": {
      if (areLimitsOn(plan) && isTrial(plan)) {
        return {
          key: `trial:${plan.id}`,
          start: new Date(plan.trial_starts_at || 0),
          end: null,
        };
      }
      const { month, start, end } = getIndiaMonth(now);
      return { key: `month:${month}`, start, end };
    }
    case "DAY":
      return {
        key: `day:${getIndiaDay(now)}`,
        start: null,
        end: getNextIndiaDay(now),
      };
    default:
      return { key: null, start: null, end: null };
  }
}

/** Count what the shop has used in the current period. */
async function countUsage(db, plan, key, now = new Date()) {
  const businessId = Number(plan.business_id);
  const period = getPeriod(plan, key, now);
  const count = async (sql, params) => {
    const [rows] = await db.execute(sql, params);
    return Number(rows[0]?.used) || 0;
  };

  switch (key) {
    case "invoices":
      // Cancelled invoices count too. Otherwise, shops could cancel invoices
      // to get around the limit. Unix times work in any database time zone.
      // Balances brought in from Tally aren't new bills, so they don't count.
      return count(
        `SELECT COUNT(*) AS used
           FROM invoices
          WHERE business_id = ?
            AND invoice_type <> 'OPENING_BALANCE'
            AND created_at >= FROM_UNIXTIME(?)
            AND (? IS NULL OR created_at < FROM_UNIXTIME(?))`,
        [
          businessId,
          Math.floor(period.start / 1000),
          period.end && Math.floor(period.end / 1000),
          period.end && Math.floor(period.end / 1000),
        ],
      );
    case "businesses":
      // Every business on this login, the first one included.
      return count(
        `SELECT COUNT(*) AS used
           FROM businesses
          WHERE id = ? OR billing_business_id = ?`,
        [plan.billing_business_id, plan.billing_business_id],
      );
    case "customers":
      return count(
        `SELECT COUNT(*) AS used
           FROM customers
          WHERE business_id = ? AND deleted_at IS NULL`,
        [businessId],
      );
    case "items":
      return count(
        `SELECT
           (SELECT COUNT(*) FROM products
             WHERE business_id = ? AND is_active = 1)
         + (SELECT COUNT(*) FROM services
             WHERE business_id = ? AND is_active = 1
               AND deleted_at IS NULL) AS used`,
        [businessId, businessId],
      );
    case "chat_questions":
      return count(
        `SELECT request_count AS used
           FROM analytics_ai_daily_quotas
          WHERE business_id = ? AND usage_date = ?`,
        [businessId, getIndiaDay(now)],
      );
    default:
      return count(
        `SELECT used
           FROM plan_usage
          WHERE business_id = ? AND limit_key = ? AND period_key = ?`,
        [businessId, key, period.key],
      );
  }
}

const noPlanError = () =>
  Object.assign(new Error("No subscription was found for this business."), {
    status: 403,
    code: "SUBSCRIPTION_REQUIRED",
    expose: true,
    planLimit: {},
  });

/** The error for a limit that has been reached. It's safe to show. */
function limitError(plan, key, limit) {
  const { name, code, period } = LIMITS[key];
  const trial = areLimitsOn(plan) && isTrial(plan);
  const amount =
    limit === 1 && key === "businesses"
      ? "1 business"
      : `${limit.toLocaleString("en-IN")} ${name}`;
  const when = period === "MONTH" && !trial ? " each month" : "";

  return Object.assign(
    new Error(
      `Your ${trial ? "trial" : "plan"} includes up to ${amount}${when}, and you've reached that limit. ${
        trial ? "Choose a plan" : "Upgrade your plan"
      } to get more. Your saved records aren't affected.`,
    ),
    { status: 403, code, expose: true, planLimit: { key, limit } },
  );
}

/**
 * Throw an error if the shop has no space left. The plan must come from
 * lockPlan, in the same transaction as the change.
 */
async function requireRoom(connection, plan, key, now = new Date()) {
  if (!plan) throw noPlanError();

  const limit = getLimits(plan, now)[key];
  if (limit === null) return;

  const used = await countUsage(connection, plan, key, now);
  if (used >= limit) throw limitError(plan, key, limit);
}

/**
 * Run a change in a transaction, with the shop's plan locked. `work` gets the
 * connection, and a function that checks for space. Returns its result.
 */
async function withLockedPlan(businessId, work) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const plan = await lockPlan(connection, businessId);
    if (!plan) throw noPlanError();

    const result = await work(connection, (key) =>
      requireRoom(connection, plan, key),
    );
    await connection.commit();

    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

/** Reply to an error about a plan limit. Returns false for other errors. */
function replyToLimit(error, res) {
  if (!error.planLimit) return false;

  const { key, limit } = error.planLimit;

  res.status(error.status).json({
    success: false,
    code: error.code,
    message: error.message,
    ...(key && { limit_key: key, limit }),
  });
  return true;
}

/**
 * Add 1 to a saved count if it's below the limit. This is a single update, so
 * requests at the same time can't go over it. Returns a function that takes it
 * back, which only works once, or null if the limit has been reached.
 */
async function addUsage({ businessId, key, periodKey, limit }) {
  const row = [businessId, key, periodKey];

  await pool.execute(
    `INSERT INTO plan_usage (business_id, limit_key, period_key, used)
     VALUES (?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE used = used`,
    row,
  );

  const [result] = await pool.execute(
    `UPDATE plan_usage
        SET used = used + 1
      WHERE business_id = ? AND limit_key = ? AND period_key = ?
        AND (? IS NULL OR used < ?)`,
    [...row, limit, limit],
  );

  if (result.affectedRows !== 1) return null;

  let released = false;

  return async () => {
    if (released) return;
    released = true;

    try {
      await pool.execute(
        `UPDATE plan_usage
            SET used = used - 1
          WHERE business_id = ? AND limit_key = ? AND period_key = ?
            AND used > 0`,
        row,
      );
    } catch (error) {
      // The shop may lose one use, but its request must still get a reply.
      console.error("Plan usage release failed:", error.message);
    }
  };
}

/**
 * Use one of the shop's reminder emails or GSTIN checks. Call this just before
 * contacting the provider. Returns a function that gives it back, for when it
 * definitely wasn't used. Throws an error if the limit has been reached.
 */
async function useOne(plan, key, now = new Date()) {
  const limit = getLimits(plan, now)[key];
  const release = await addUsage({
    businessId: Number(plan.business_id),
    key,
    periodKey: getPeriod(plan, key, now).key,
    limit,
  });

  if (!release) throw limitError(plan, key, limit);
  return release;
}

function getRemindersPerDay() {
  const value = Number(process.env.REMINDER_EMAILS_PER_DAY);

  return Number.isSafeInteger(value) && value > 0
    ? value
    : DEFAULT_REMINDERS_PER_DAY;
}

/**
 * Use one of the shop's reminder emails, and one from the daily limit that all
 * shops share. Returns a function that gives both back.
 */
async function useReminderEmail(plan, now = new Date()) {
  const releaseShop = await useOne(plan, "reminder_emails", now);
  let releaseShared;

  try {
    releaseShared = await addUsage({
      businessId: 0,
      key: "all_reminder_emails",
      periodKey: `day:${getIndiaDay(now)}`,
      limit: getRemindersPerDay(),
    });
  } catch (error) {
    await releaseShop();
    throw error;
  }

  if (!releaseShared) {
    await releaseShop();
    console.error("The daily limit for reminder emails has been reached.");
    throw Object.assign(
      new Error("Balnex can't send any more reminder emails today. Try again tomorrow."),
      { status: 503, code: "EMAIL_DAILY_CAPACITY_REACHED", expose: true },
    );
  }

  return async () => {
    await releaseShop();
    await releaseShared();
  };
}

/** Return the shop's limits and usage, to show on the website and app. */
async function getUsage(plan, now = new Date()) {
  const on = areLimitsOn(plan);
  const limits = getLimits(plan, now);
  const keys = on ? LIMIT_KEYS : ["invoices"];

  return {
    limits_on: on,
    is_trial: isTrial(plan),
    limits: await Promise.all(
      keys.map(async (key) => {
        const limit = limits[key];
        const used = await countUsage(pool, plan, key, now);

        return {
          key,
          label: LIMITS[key].label,
          used,
          // null means unlimited.
          limit,
          resets_at: getPeriod(plan, key, now).end?.toISOString() ?? null,
          level:
            limit === null
              ? "OK"
              : used >= limit
                ? "FULL"
                : used * 100 >= limit * WARNING_PERCENT
                  ? "WARNING"
                  : "OK",
        };
      }),
    ),
  };
}

module.exports = {
  BILLING_ID_SQL,
  areLimitsOn,
  countUsage,
  getLimits,
  getPeriod,
  getPlanLimits,
  getUsage,
  keepLoweredLimits,
  loadPlan,
  lockPlan,
  replyToLimit,
  requireRoom,
  useOne,
  useReminderEmail,
  withLockedPlan,
};
