// Run from the server folder with: node --test test/plans.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PLAN_FEATURES,
  planHasFeature,
  getAiCallAllowance,
  getVisibleFeatures,
} = require("../src/config/plans");

const plan = (...features) => ({ features_json: JSON.stringify(features) });

test("access follows the features saved for a plan", () => {
  const saved = plan("  whatsapp PAYMENT-reminders ");

  assert.equal(planHasFeature(saved, PLAN_FEATURES.WHATSAPP), true);
  assert.equal(planHasFeature(saved, PLAN_FEATURES.ANALYTICS), false);
});

test("similar feature names do not give access", () => {
  const saved = plan(
    "Basic email payment reminders",
    "Advanced business analytics",
  );

  assert.equal(planHasFeature(saved, PLAN_FEATURES.AUTOMATIC_REMINDERS), false);
  assert.equal(planHasFeature(saved, PLAN_FEATURES.ANALYTICS), false);
});

test("missing or invalid feature lists give no access", () => {
  for (const saved of [
    null,
    undefined,
    {},
    { features_json: null },
    { features_json: "not json" },
    { features_json: '{"WhatsApp payment reminders":true}' },
    { features_json: [null, 5] },
  ]) {
    assert.equal(planHasFeature(saved, PLAN_FEATURES.WHATSAPP), false);
  }
});

test("AI call allowances go up with each plan", () => {
  const { AI_CALLS, AI_PAY_PER_CALL } = PLAN_FEATURES;

  assert.deepEqual(getAiCallAllowance(plan()), {
    included: 0,
    payPerCall: false,
  });
  assert.deepEqual(getAiCallAllowance(plan(AI_CALLS)), {
    included: 10,
    payPerCall: false,
  });
  assert.deepEqual(getAiCallAllowance(plan(AI_CALLS, AI_PAY_PER_CALL)), {
    included: 25,
    payPerCall: true,
  });
  assert.equal(getAiCallAllowance(plan(AI_PAY_PER_CALL)).included, 0);
});

test("AI call features are hidden until released", (t) => {
  const previous = process.env.AI_CALLS_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_CALLS_ENABLED;
    else process.env.AI_CALLS_ENABLED = previous;
  });

  const all = [
    PLAN_FEATURES.WHATSAPP,
    PLAN_FEATURES.AI_CALLS,
    PLAN_FEATURES.AI_PAY_PER_CALL,
  ];

  delete process.env.AI_CALLS_ENABLED;
  assert.deepEqual(
    getVisibleFeatures(JSON.stringify(all), { showWhatsApp: true }),
    [PLAN_FEATURES.WHATSAPP],
  );

  process.env.AI_CALLS_ENABLED = "true";
  assert.deepEqual(getVisibleFeatures(all, { showWhatsApp: true }), all);
});

test("hiding WhatsApp from a list does not change access", () => {
  const saved = plan("Company management", PLAN_FEATURES.WHATSAPP);

  for (const options of [undefined, {}, { showWhatsApp: false }]) {
    assert.deepEqual(getVisibleFeatures(saved.features_json, options), [
      "Company management",
    ]);
  }
  assert.equal(planHasFeature(saved, PLAN_FEATURES.WHATSAPP), true);
});
