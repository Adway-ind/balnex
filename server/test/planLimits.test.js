// Run from the server folder with: node --test test/planLimits.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const proxyquire = require("proxyquire").noCallThru();
const {
  DEFAULT_LIMITS,
  DEFAULT_TRIAL_LIMITS,
  PLAN_LIMIT_KEYS,
  checkLimits,
  readLimits,
} = require("../src/config/planLimits");
const {
  FEATURE_CODES,
  PLAN_FEATURES,
  getFeatureCodes,
  getShopFeatures,
  planHasFeature,
} = require("../src/config/plans");
const {
  getIndiaDay,
  getIndiaMonth,
  getNextIndiaDay,
} = require("../src/utils/indiaTime");

// `execute` is only used by tests that need the database.
const load = (execute) =>
  proxyquire("../src/services/planLimits", {
    "../config/db": {
      execute: (...args) => {
        if (!execute) throw new Error("Unexpected query");
        return execute(...args);
      },
    },
  });
const { getLimits, getPeriod, replyToLimit, requireRoom, useReminderEmail } =
  load();

const now = new Date("2026-12-10T06:00:00Z");
const limits = (change) => ({
  customers: 10,
  items: 10,
  reminder_emails: 10,
  gstin_checks: 10,
  chat_questions: 10,
  ...change,
});

const plan = (change) => ({
  id: 15,
  business_id: 7,
  status: "ACTIVE",
  monthly_invoice_limit: 10,
  limits_json: JSON.stringify(limits()),
  // This is only set once the new limits are on.
  trial_limits_json: JSON.stringify(DEFAULT_TRIAL_LIMITS),
  kept_limits_json: null,
  ...change,
});

test("only invoices are limited until the new limits are on", () => {
  for (const status of ["ACTIVE", "TRIALING"]) {
    assert.deepEqual(getLimits(plan({ status, trial_limits_json: null }), now), {
      invoices: 10,
      customers: null,
      items: null,
      reminder_emails: null,
      gstin_checks: null,
      chat_questions: null,
      // Every login had one business before.
      businesses: 1,
    });
  }
});

test("trials use their own limits, whatever their plan", () => {
  assert.deepEqual(
    getLimits(plan({ status: "TRIALING", monthly_invoice_limit: null }), now),
    DEFAULT_TRIAL_LIMITS,
  );
});

test("missing or invalid limits use the lowest limits, never unlimited", () => {
  const { invoices: _invoices, ...lowest } = DEFAULT_LIMITS;

  for (const value of [null, "", "text", "[]", "{}", "5", '{"customers":"5"}']) {
    const { invoices, ...rest } = getLimits(plan({ limits_json: value }), now);

    assert.equal(invoices, 10);
    assert.deepEqual(rest, lowest, String(value));
  }

  // One invalid value doesn't affect the others.
  assert.deepEqual(readLimits({ customers: -1, items: 5, other: 9 }), {
    ...DEFAULT_LIMITS,
    items: 5,
  });
  // Only null is unlimited, and 0 allows none.
  assert.equal(readLimits({ customers: null }).customers, null);
  assert.equal(readLimits({ customers: 0 }).customers, 0);
});

// 012 is only added once it's time to turn the new limits on.
const TURN_ON_FILE = path.join(
  __dirname,
  "../migrations/012_turn_on_plan_limits.sql",
);
const turnOnTest = {
  skip: fs.existsSync(TURN_ON_FILE) ? false : "012 hasn't been added yet",
};

test("the file that turns limits on has the approved values", turnOnTest, () => {
  const sql = fs.readFileSync(TURN_ON_FILE, "utf8");
  const saved = [...sql.matchAll(/'(\{"(?:customers|invoices)".*?\})'/g)].map(
    ([, json]) => JSON.parse(json),
  );

  assert.deepEqual(saved.map(Object.values), [
    [250, 200, 50, 5, 20],
    [2000, 2000, 500, 50, 100],
    [10000, 10000, 1500, 200, 250],
    [20, 50, 50, 5, 3, 20],
  ]);
  // Migration 019 adds businesses per login: Basic 1, Pro 2, Premium 5.
  const businesses = [1, 2, 5];
  saved.slice(0, 3).forEach((planLimits, index) => {
    assert.equal(
      checkLimits({ ...planLimits, businesses: businesses[index] }, PLAN_LIMIT_KEYS),
      "",
    );
  });
  // The defaults are the lowest approved limits.
  assert.deepEqual(DEFAULT_LIMITS, { invoices: 100, ...saved[0], businesses: 1 });
  assert.deepEqual(DEFAULT_TRIAL_LIMITS, { ...saved[3], businesses: 1 });

  const codes = [...sql.matchAll(/'(\[(?:"[A-Z_]+",?)*\])'/g)].flatMap(
    ([, json]) => JSON.parse(json),
  );
  assert.ok(codes.length > 0);
  assert.ok(codes.every((code) => FEATURE_CODES.includes(code)));
  // This turns the limits on, so it must come after the plans are ready.
  assert.ok(
    sql.indexOf("INSERT IGNORE INTO trial_plan_settings") >
      sql.lastIndexOf("UPDATE subscription_plans"),
  );
});

test("each set of kept limits ends on its own date", () => {
  const kept = plan({
    kept_limits_json: JSON.stringify([
      { limits: limits({ customers: 50 }), until: "2026-12-20T00:00:00Z" },
      { limits: limits({ customers: 30 }), until: "2027-01-20T00:00:00Z" },
    ]),
  });
  const customersOn = (day) => getLimits(kept, new Date(day)).customers;

  assert.equal(customersOn("2026-12-19T23:59:59Z"), 50);
  assert.equal(customersOn("2026-12-20T00:00:00Z"), 30);
  assert.equal(customersOn("2027-01-20T00:00:00Z"), 10);

  for (const status of ["EXPIRED", "CANCELLED", "PAST_DUE"]) {
    assert.equal(getLimits({ ...kept, status }, now).customers, 10);
  }
  // Keeping a lower limit must not lower the plan's limit.
  const higher = { ...kept, limits_json: JSON.stringify(limits({ customers: 90 })) };
  assert.equal(getLimits(higher, now).customers, 90);
  // Unlimited is always the highest.
  const unlimited = plan({
    kept_limits_json: JSON.stringify([
      { limits: limits({ customers: null }), until: "2026-12-20T00:00:00Z" },
    ]),
  });
  assert.equal(getLimits(unlimited, now).customers, null);

  for (const value of ["text", "{}", "[null]", '[{"until":"2099-01-01"}]']) {
    const bad = plan({ kept_limits_json: value });
    assert.equal(getLimits(bad, now).customers, 10, value);
  }
});

test("months and days start at midnight in India", () => {
  const before = new Date("2026-12-31T18:29:59.999Z");
  const after = new Date("2026-12-31T18:30:00.000Z");

  assert.equal(getIndiaDay(before), "2026-12-31");
  assert.equal(getIndiaDay(after), "2027-01-01");
  assert.equal(getNextIndiaDay(before).getTime(), after.getTime());
  assert.equal(getIndiaMonth(before).end.getTime(), after.getTime());
  assert.equal(getIndiaMonth(after).start.getTime(), after.getTime());

  assert.equal(getPeriod(plan(), "gstin_checks", before).key, "month:2026-12");
  assert.equal(getPeriod(plan(), "gstin_checks", after).key, "month:2027-01");
  assert.equal(getPeriod(plan(), "chat_questions", after).key, "day:2027-01-01");
  assert.equal(getPeriod(plan(), "customers", after).end, null);
});

test("trial totals don't reset, but chat does", () => {
  const trial = plan({
    status: "TRIALING",
    trial_starts_at: new Date("2026-11-28T00:00:00Z"),
  });

  for (const day of ["2026-11-30T00:00:00Z", "2026-12-02T00:00:00Z"]) {
    assert.deepEqual(getPeriod(trial, "reminder_emails", new Date(day)), {
      key: "trial:15",
      start: trial.trial_starts_at,
      end: null,
    });
  }
  assert.equal(getPeriod(trial, "chat_questions", now).key, "day:2026-12-10");
});

test("access uses fixed codes, so renaming a feature doesn't change it", () => {
  const renamed = {
    features_json: '["Business customers"]',
    feature_codes_json: '["COMPANIES"]',
  };

  assert.equal(planHasFeature(renamed, PLAN_FEATURES.COMPANIES), true);
  assert.equal(planHasFeature(renamed, PLAN_FEATURES.ANALYTICS), false);
  // Once codes are saved, names alone don't give access.
  for (const codes of ["[]", "text", "{}", '["NOPE"]', '["constructor"]']) {
    const saved = {
      features_json: '["Company management"]',
      feature_codes_json: codes,
    };
    assert.equal(planHasFeature(saved, PLAN_FEATURES.COMPANIES), false, codes);
    assert.deepEqual(getFeatureCodes(saved), []);
  }
  // Plans without codes still use names.
  assert.deepEqual(getFeatureCodes({ features_json: '["company MANAGEMENT"]' }), [
    "COMPANIES",
  ]);
});

test("only trials use the trial's features", () => {
  const basic = {
    features_json: '["Dashboard"]',
    feature_codes_json: "[]",
    trial_feature_codes_json: '["COMPANIES","ANALYTICS"]',
  };
  const trial = { ...basic, status: "TRIALING" };

  assert.deepEqual(getFeatureCodes({ ...basic, status: "ACTIVE" }), []);
  assert.deepEqual(getFeatureCodes(trial).sort(), ["ANALYTICS", "COMPANIES"]);
  // Older websites and apps use names to check access.
  assert.deepEqual(getShopFeatures({ ...basic, status: "ACTIVE" }), [
    "Dashboard",
  ]);
  assert.deepEqual(getShopFeatures(trial).sort(), [
    "Company management",
    "Dashboard",
    "Reports and analytics",
  ]);
});

test("a full limit stops new records with a clear message", async () => {
  const connection = { execute: async () => [[{ used: 10 }]] };
  const check = (saved, key = "customers") =>
    requireRoom(connection, saved, key, now);
  const catchError = (work) => work.then(() => null, (error) => error);

  const error = await catchError(check(plan()));
  assert.equal(
    error.message,
    "Your plan includes up to 10 customers, and you've reached that limit. Upgrade your plan to get more. Your saved records aren't affected.",
  );

  const replies = [];
  const res = {
    status: (status) => ({ json: (body) => replies.push({ status, ...body }) }),
  };
  assert.equal(replyToLimit(error, res), true);
  assert.equal(replyToLimit(new Error("Something else"), res), false);
  assert.deepEqual(replies, [
    {
      status: 403,
      success: false,
      code: "CUSTOMER_LIMIT_REACHED",
      message: error.message,
      limit_key: "customers",
      limit: 10,
    },
  ]);

  assert.match((await catchError(check(plan(), "invoices"))).message, /each month/);
  assert.match(
    (
      await catchError(
        check(
          plan({
            status: "TRIALING",
            trial_limits_json: '{"customers":10}',
          }),
        ),
      )
    ).message,
    /^Your trial .* Choose a plan to get more/,
  );
  assert.equal(
    (await catchError(check(null))).code,
    "SUBSCRIPTION_REQUIRED",
  );

  // One space left, or no limit.
  await check(plan({ limits_json: JSON.stringify(limits({ customers: 11 })) }));
  await check(plan({ limits_json: JSON.stringify(limits({ customers: null })) }));
});

test("if the shared email limit can't be checked, the shop's email is given back", async () => {
  const used = { 7: 0, 0: 0 };
  const service = load(async (sql, [businessId]) => {
    if (sql.includes("INSERT INTO") && businessId === 0) {
      throw new Error("Database problem");
    }
    if (sql.includes("used + 1")) used[businessId] += 1;
    if (sql.includes("used - 1")) used[businessId] -= 1;
    return [{ affectedRows: 1 }];
  });

  await assert.rejects(service.useReminderEmail(plan(), now), /Database problem/);
  assert.deepEqual(used, { 7: 0, 0: 0 });
});

test("an email can only be given back once", async () => {
  const used = { 7: 0, 0: 0 };
  const service = load(async (sql, [businessId]) => {
    if (sql.includes("used + 1")) used[businessId] += 1;
    if (sql.includes("used - 1")) used[businessId] -= 1;
    return [{ affectedRows: 1 }];
  });

  const first = await service.useReminderEmail(plan(), now);
  await service.useReminderEmail(plan(), now);
  await first();
  await first();
  assert.deepEqual(used, { 7: 1, 0: 1 });
});

test("without a database, an email can't be used", async () => {
  await assert.rejects(useReminderEmail(plan(), now), /Unexpected query/);
});
