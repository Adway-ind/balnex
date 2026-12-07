// Subscription offers and festival themes.
//
// Offers and festivals run on India dates, both days included, so an offer
// that ends on 15 Nov still works all of 15 Nov in India.

const FESTIVALS = [
  "ONAM",
  "VISHU",
  "DIWALI",
  "CHRISTMAS",
  "NEW_YEAR",
  "REPUBLIC_DAY",
  "INDEPENDENCE_DAY",
];

const indiaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today in India, as YYYY-MM-DD. */
const indiaToday = (now = new Date()) => indiaDate.format(now);

/** A DATE column as YYYY-MM-DD, whether mysql2 gives a string or a Date. */
function toDay(value) {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // mysql2 makes DATE columns local midnight, so read the local date.
    const pad = (n) => String(n).padStart(2, "0");
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return null;
}

function readPlanIds(value) {
  if (value == null || value === "") return null;
  try {
    const ids = JSON.parse(value);
    return Array.isArray(ids) ? ids.map(Number) : null;
  } catch {
    return null;
  }
}

/** A database row as the offer the API sends. */
function readOffer(row) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || null,
    discount_type: row.discount_type,
    discount_value: Number(row.discount_value),
    plan_ids: readPlanIds(row.plan_ids_json),
    billing_cycle: row.billing_cycle || "ANY",
    starts_on: toDay(row.starts_on),
    ends_on: toDay(row.ends_on),
    festival_key: row.festival_key || null,
    is_active: Number(row.is_active) === 1,
  };
}

const isLive = (offer, today) =>
  offer.is_active &&
  offer.starts_on &&
  offer.ends_on &&
  offer.starts_on <= today &&
  today <= offer.ends_on;

/**
 * The price after an offer, in whole rupees, or null if the offer would make
 * the plan free or cost more.
 */
function offerPrice(price, offer) {
  const list = Number(price);
  if (!(list > 0)) return null;

  const value = Number(offer.discount_value);
  const lowered =
    offer.discount_type === "PERCENT" ? list * (1 - value / 100) : list - value;
  const rounded = Math.round(lowered);

  return rounded >= 1 && rounded < list ? rounded : null;
}

const appliesTo = (offer, planId, cycle) =>
  (!offer.plan_ids || offer.plan_ids.includes(Number(planId))) &&
  (offer.billing_cycle === "ANY" || offer.billing_cycle === cycle);

/**
 * The offer that gives a plan its lowest price today for one billing cycle,
 * as { offer, price }, or null.
 */
function bestOffer(offers, plan, cycle, today = indiaToday()) {
  const list = cycle === "ANNUAL" ? plan.annual_price : plan.monthly_price;
  let best = null;

  for (const offer of offers) {
    if (!isLive(offer, today) || !appliesTo(offer, plan.id, cycle)) continue;
    const price = offerPrice(list, offer);
    if (price != null && (!best || price < best.price)) best = { offer, price };
  }

  return best;
}

/** What a plan list shows about the plan's current offer, or null. */
function planOffer(offers, plan, today = indiaToday()) {
  const monthly = bestOffer(offers, plan, "MONTHLY", today);
  const annual = bestOffer(offers, plan, "ANNUAL", today);
  const shown = monthly?.offer || annual?.offer;
  if (!shown) return null;

  return {
    id: shown.id,
    name: shown.name,
    description: shown.description,
    discount_type: shown.discount_type,
    discount_value: shown.discount_value,
    festival_key: shown.festival_key,
    ends_on: shown.ends_on,
    monthly_price: monthly ? monthly.price : null,
    annual_price: annual ? annual.price : null,
  };
}

/** Short text for an offer, like "20% off" or "₹100 off". */
function offerLabel(offer) {
  const value = Number(offer.discount_value);
  const amount = Number.isInteger(value) ? value : value.toFixed(2);
  return offer.discount_type === "PERCENT" ? `${amount}% off` : `₹${amount} off`;
}

/**
 * The offers that are on today. If the table isn't there yet (migration 016
 * hasn't been run), there are none, so plans and checkout still work.
 */
async function loadLiveOffers(db, today = indiaToday()) {
  try {
    const [rows] = await db.execute(
      `SELECT id, name, description, discount_type, discount_value,
              plan_ids_json, billing_cycle, starts_on, ends_on,
              festival_key, is_active
         FROM subscription_offers
        WHERE is_active = 1 AND starts_on <= ? AND ends_on >= ?`,
      [today, today],
    );
    return Array.isArray(rows) ? rows.map(readOffer) : [];
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") {
      console.error("Load offers error:", error.message);
    }
    return [];
  }
}

/** A festival_themes row as the API sends it. */
function readTheme(row) {
  return {
    festival_key: row.festival_key,
    name: row.name,
    starts_on: toDay(row.starts_on),
    ends_on: toDay(row.ends_on),
    is_enabled: Number(row.is_enabled) === 1,
    is_forced: Number(row.is_forced) === 1,
    headline: row.headline,
    message: row.message || null,
  };
}

/**
 * The festival the website shows today, or null. A forced festival wins;
 * otherwise the one whose dates include today, the one that started latest
 * if two overlap.
 */
function currentTheme(themes, today = indiaToday()) {
  const on = themes.filter((theme) => theme.is_enabled);
  const forced = on.find((theme) => theme.is_forced);
  if (forced) return forced;

  return (
    on
      .filter(
        (theme) =>
          theme.starts_on &&
          theme.ends_on &&
          theme.starts_on <= today &&
          today <= theme.ends_on,
      )
      .sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0] || null
  );
}

module.exports = {
  FESTIVALS,
  bestOffer,
  currentTheme,
  indiaToday,
  isLive,
  loadLiveOffers,
  offerLabel,
  offerPrice,
  planOffer,
  readOffer,
  readTheme,
  toDay,
};
