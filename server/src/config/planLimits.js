// Each plan's values are saved in the database and can be changed by an admin.
//
// `period` is when the count starts again. Without one, it's the number the
// shop has now. In a trial, monthly limits are for the whole trial.
const LIMITS = {
  invoices: {
    label: "Invoices",
    name: "invoices",
    period: "MONTH",
    code: "INVOICE_LIMIT_REACHED",
  },
  customers: {
    label: "Customers",
    name: "customers",
    period: null,
    code: "CUSTOMER_LIMIT_REACHED",
  },
  // Products and services share one limit.
  items: {
    label: "Products and services",
    name: "products and services",
    period: null,
    code: "ITEM_LIMIT_REACHED",
  },
  reminder_emails: {
    label: "Reminder emails",
    name: "reminder emails",
    period: "MONTH",
    code: "REMINDER_EMAIL_LIMIT_REACHED",
  },
  gstin_checks: {
    label: "GSTIN checks",
    name: "GSTIN checks",
    period: "MONTH",
    code: "GSTIN_CHECK_LIMIT_REACHED",
  },
  chat_questions: {
    label: "Chat questions",
    name: "chat questions",
    period: "DAY",
    code: "CHAT_DAILY_LIMIT_REACHED",
  },
  // How many businesses one login can have. They share one subscription.
  businesses: {
    label: "Businesses per login",
    name: "businesses",
    period: null,
    code: "BUSINESS_LIMIT_REACHED",
  },
};

const LIMIT_KEYS = Object.keys(LIMITS);

// Used if a value is missing or invalid, such as for a new plan. These are the
// lowest approved limits, so a mistake never gives unlimited use.
const DEFAULT_LIMITS = {
  invoices: 100,
  customers: 250,
  items: 200,
  reminder_emails: 50,
  gstin_checks: 5,
  chat_questions: 20,
  businesses: 1,
};

const DEFAULT_TRIAL_LIMITS = {
  invoices: 20,
  customers: 50,
  items: 50,
  reminder_emails: 5,
  gstin_checks: 3,
  chat_questions: 20,
  businesses: 1,
};

const MAX_LIMIT = 2147483647;

// null means unlimited.
const isLimit = (value) =>
  value === null ||
  (Number.isSafeInteger(value) && value >= 0 && value <= MAX_LIMIT);

/** Read saved limits. Any that are missing or invalid use the defaults. */
function readLimits(value, defaults = DEFAULT_LIMITS) {
  let saved = value;

  if (typeof value === "string") {
    try {
      saved = JSON.parse(value);
    } catch {
      saved = null;
    }
  }

  const source =
    saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};

  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [
      key,
      Object.hasOwn(source, key) && isLimit(source[key])
        ? source[key]
        : fallback,
    ]),
  );
}

/** Return the higher limit. null is unlimited, so it's always the highest. */
const getHigher = (a, b) => (a === null || b === null ? null : Math.max(a, b));

/** Return the higher value for each limit. */
const getHighestLimits = (first, second) =>
  Object.fromEntries(
    LIMIT_KEYS.map((key) => [key, getHigher(first[key], second[key])]),
  );

/** Return a problem with limits sent by an admin, or "" if they're valid. */
function checkLimits(limits, keys) {
  if (!limits || typeof limits !== "object" || Array.isArray(limits)) {
    return "limits must be an object.";
  }
  if (Object.keys(limits).some((key) => !keys.includes(key))) {
    return `limits can only include: ${keys.join(", ")}.`;
  }

  // Require them all, so that a missing value can't change a limit by mistake.
  const invalid = keys.find(
    (key) => !Object.hasOwn(limits, key) || !isLimit(limits[key]),
  );

  return invalid
    ? `${LIMITS[invalid].label}: enter a whole number from 0, or null for unlimited.`
    : "";
}

module.exports = {
  LIMITS,
  LIMIT_KEYS,
  // Invoices are saved in monthly_invoice_limit instead.
  PLAN_LIMIT_KEYS: LIMIT_KEYS.filter((key) => key !== "invoices"),
  DEFAULT_LIMITS,
  DEFAULT_TRIAL_LIMITS,
  checkLimits,
  getHighestLimits,
  readLimits,
};
