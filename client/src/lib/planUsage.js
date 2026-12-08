// Text for plan limits, and what to show. The API always decides what's
// allowed. The app has the same rules in src/lib/planUsage.ts.

const TEXT = {
  invoices: { label: "Invoices", one: "invoice", many: "invoices", action: "create" },
  customers: {
    label: "Customers and companies",
    one: "customer or company",
    many: "customers and companies",
    free: "Delete",
  },
  items: {
    label: "Products and services",
    one: "product or service",
    many: "products and services",
    free: "Deactivate",
  },
  reminder_emails: {
    label: "Reminder emails",
    one: "reminder email",
    many: "reminder emails",
    action: "send",
  },
  gstin_checks: {
    label: "GSTIN checks",
    one: "GSTIN check",
    many: "GSTIN checks",
    action: "do",
  },
  chat_questions: {
    label: "Chat questions",
    one: "chat question",
    many: "chat questions",
    action: "ask",
  },
  // A total, like customers, but businesses can't be deleted to free a space.
  // Using all of them is normal, so it never shows a warning.
  businesses: {
    label: "Businesses per login",
    one: "business",
    many: "businesses",
    action: "add",
    total: true,
    quiet: true,
  },
};

/** True for limits that count what the shop has now, not each month. */
const isTotal = (key) => Boolean(TEXT[key].free || TEXT[key].total);

const MONTHS = [
  "January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December",
];

// Older APIs don't send access codes, so check these names instead.
const ACCESS_NAMES = {
  ANALYTICS: "reports and analytics",
  COMPANIES: "company management",
};

/** Return true if the plan's access includes the code. Check its dates too. */
export function hasAccess(subscription, code) {
  if (Array.isArray(subscription?.access)) {
    return subscription.access.includes(code);
  }
  return (subscription?.features || []).some(
    (name) => String(name).trim().toLowerCase() === ACCESS_NAMES[code],
  );
}

export const formatLimit = (limit) =>
  limit == null ? "Unlimited" : Number(limit).toLocaleString("en-IN");

/** The name for this number, such as "invoice" or "invoices". */
const getName = (key, count) => TEXT[key][count === 1 ? "one" : "many"];

// Trials have totals that don't reset, but only once the new limits are on.
const isTrialTotal = (usage) => usage.limits_on && usage.is_trial;

function getPeriod(item, usage) {
  if (isTotal(item.key)) return "";
  if (item.key === "chat_questions") return "today";
  return isTrialTotal(usage) ? "in your trial" : "this month";
}

/** When the limit resets, such as "1 January", or "" if it doesn't. */
function getReset(item) {
  if (!item.resets_at) return "";
  if (item.key === "chat_questions") return "midnight, India time";

  // India is always 5 hours 30 minutes ahead of UTC.
  const date = new Date(new Date(item.resets_at).getTime() + 330 * 60 * 1000);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

const getFreeText = (item) => {
  const count = item.used - item.limit + 1;
  return `${TEXT[item.key].free} ${count === 1 ? "one" : formatLimit(count)} to add another.`;
};

/** True for limits that are fine to use up, such as businesses. */
export const isQuietLimit = (key) => Boolean(TEXT[key]?.quiet);

/** Leave out limits that this version doesn't know. */
export const getItems = (usage) =>
  (usage?.limits || []).filter((item) => TEXT[item.key]);

/** Return what to show for one limit on the plan page. */
export function describeUsage(item, usage) {
  const { label, action, free } = TEXT[item.key];
  const period = getPeriod(item, usage);
  const reset = getReset(item);
  const result = {
    label: period && period !== "in your trial" ? `${label} ${period}` : label,
    used: formatLimit(item.used),
    limit: formatLimit(item.limit),
    // Using every business is normal, so it isn't shown as a problem.
    level: TEXT[item.key].quiet ? "OK" : item.level,
    percent: 0,
  };

  if (item.limit === null) return { ...result, note: "No limit" };
  if (item.limit === 0) {
    return {
      ...result,
      level: "NONE",
      note: `Not included in your ${usage.is_trial ? "trial" : "plan"}`,
    };
  }

  const percent = Math.min(100, (item.used / item.limit) * 100);

  if (item.level === "FULL") {
    const note = free
      ? getFreeText(item)
      : TEXT[item.key].total
        ? `Upgrade your plan to ${action} more.`
        : reset
        ? `You can ${action} more from ${reset}.`
        : `Choose a plan to ${action} more.`;
    return {
      ...result,
      percent,
      note:
        item.key === "reminder_emails"
          ? `${note} This includes automatic emails.`
          : note,
    };
  }

  const left = `${formatLimit(item.limit - item.used)} left`;
  return {
    ...result,
    percent,
    note: reset
      ? `${left} until ${reset}`
      : isTotal(item.key)
        ? left
        : `${left} in your trial`,
  };
}

const getPlanLimit = (plan, key) =>
  plan.limits
    ? plan.limits[key]
    : key === "invoices"
      ? plan.monthly_invoice_limit
      : undefined;

/** Return the limits to show for a plan. Until they're on, show invoices. */
export const getPlanLimits = (plan) =>
  (plan.limits ? Object.keys(TEXT) : ["invoices"])
    .filter((key) => getPlanLimit(plan, key) !== undefined)
    .map((key) => ({
      key,
      label:
        key === "chat_questions"
          ? `${TEXT[key].label} each day`
          : isTotal(key)
            ? TEXT[key].label
            : `${TEXT[key].label} each month`,
      value: formatLimit(getPlanLimit(plan, key)),
    }));

/** Return the next plan that includes more of this, or undefined. */
export function getNextPlan(item, subscription, plans) {
  if (!subscription || item.limit === null) return undefined;

  return [...(plans || [])]
    .sort((a, b) => Number(a.display_order) - Number(b.display_order))
    .find((plan) => {
      const limit = getPlanLimit(plan, item.key);
      return (
        Number(plan.display_order) > Number(subscription.display_order) &&
        limit !== undefined &&
        (limit === null || Number(limit) > item.limit)
      );
    });
}

/**
 * Return the message for a limit that has been reached. `active` is whether
 * the shop's plan or trial is running.
 */
export function describeLimit(item, { usage, subscription, plans, active }) {
  const { many, action, free } = TEXT[item.key];
  const trial = usage.is_trial;
  const reset = getReset(item);
  const choose = trial || !active;
  const next = choose ? undefined : getNextPlan(item, subscription, plans);
  const text = [];
  let title;

  if (item.limit === 0) {
    title = `Your ${trial ? "trial" : "plan"} doesn't include ${many}`;
  } else if (isTotal(item.key)) {
    title = `You have ${formatLimit(item.used)} ${getName(item.key, item.used)}. Your ${trial ? "trial" : "plan"} includes up to ${formatLimit(item.limit)}.`;
    if (free) text.push(getFreeText(item));
  } else {
    title = `You've used ${item.limit === 1 ? "your" : "all"} ${formatLimit(item.limit)} ${getName(item.key, item.limit)} ${getPeriod(item, usage)}`;
    if (reset) text.push(`You can ${action} more from ${reset}.`);
  }

  if (choose) {
    text.push("Choose a plan to get more.");
  } else if (next) {
    text.push(
      `${next.name} includes ${formatLimit(getPlanLimit(next, item.key)).toLowerCase()}${
        isTotal(item.key) ? "" : item.key === "chat_questions" ? " a day" : " a month"
      }.`,
    );
  } else if (subscription && plans) {
    text.push("If you need more, contact Balnex Support.");
  }

  if (item.key === "reminder_emails") {
    text.push("Automatic emails use this limit too.");
  }

  return {
    title,
    text: text.join(" "),
    safe:
      item.key === "invoices"
        ? "You can still see your invoices and record payments."
        : "Your saved records are safe.",
    action: choose ? "Choose a plan" : next ? `See ${next.name}` : "",
    next,
  };
}

/** Return the warning for a limit that's almost used. */
export function describeWarning(item, usage) {
  const left = item.limit - item.used;
  const name = getName(item.key, left);
  const period = getPeriod(item, usage);
  const reset = getReset(item);
  const used = `${formatLimit(item.used)} of ${formatLimit(item.limit)}`;

  return {
    title: isTotal(item.key)
      ? `You can add ${formatLimit(left)} more ${name}`
      : `You have ${formatLimit(left)} ${name} left ${period}`,
    text: `${isTotal(item.key) ? "You have" : "You've used"} ${used}.${
      reset
        ? ` Your limit resets ${item.key === "chat_questions" ? "at" : "on"} ${reset}.`
        : ""
    }`,
  };
}

/**
 * Identify a warning, so it can be hidden. The ID changes when the limit is
 * reached, after a reset, and when the plan or limit changes.
 */
export const getWarningId = (item, subscription) =>
  [
    subscription?.subscription_id,
    subscription?.plan_id,
    subscription?.status,
    item.key,
    item.level,
    item.limit,
    item.resets_at || "",
  ].join("|");

/** Return the most urgent limit that isn't hidden, or undefined. */
export function getMostUrgent(usage, subscription, hidden = []) {
  const items = getItems(usage).filter(
    (item) =>
      item.limit &&
      !TEXT[item.key].quiet &&
      !hidden.includes(getWarningId(item, subscription)),
  );

  return (
    items.find((item) => item.level === "FULL") ||
    items.find((item) => item.level === "WARNING")
  );
}
