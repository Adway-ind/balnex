// Run from the server folder with: node --test test/plans.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FEATURE_CODES,
  PLAN_FEATURES,
  getFeatureCodes,
  getShopFeatures,
  getVisibleFeatures,
  planHasFeature,
} = require("../src/config/plans");

const plan = (...features) => ({ features_json: JSON.stringify(features) });

test("access follows the features saved for a plan", () => {
  const saved = plan(PLAN_FEATURES.AUTOMATIC_REMINDERS);

  assert.equal(
    planHasFeature(saved, PLAN_FEATURES.AUTOMATIC_REMINDERS),
    true,
  );
  assert.equal(planHasFeature(saved, PLAN_FEATURES.ANALYTICS), false);
  assert.equal(planHasFeature(saved, "WhatsApp payment reminders"), false);
  assert.equal(planHasFeature(saved, "AI voice payment reminders"), false);
});

test("similar feature names do not give access", () => {
  const saved = plan("Basic email payment reminders", "Advanced business analytics");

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
    assert.equal(planHasFeature(saved, PLAN_FEATURES.AUTOMATIC_REMINDERS), false);
  }
});

test("retired provider features are hidden from plans", () => {
  const retired = [
    "WhatsApp payment reminders",
    "AI voice payment reminders",
    "AI pay per call",
  ];

  assert.deepEqual(getVisibleFeatures(retired), []);
  assert.deepEqual(
    getVisibleFeatures([
      PLAN_FEATURES.ANALYTICS,
      PLAN_FEATURES.AUTOMATIC_REMINDERS,
      ...retired,
    ]),
    [PLAN_FEATURES.ANALYTICS, PLAN_FEATURES.AUTOMATIC_REMINDERS],
  );
});

test("shop feature codes include only supported features", () => {
  assert.deepEqual(
    FEATURE_CODES,
    ["ANALYTICS", "AUTOMATIC_REMINDERS", "COMPANIES"],
  );
  assert.deepEqual(
    getFeatureCodes(plan(PLAN_FEATURES.AUTOMATIC_REMINDERS)),
    ["AUTOMATIC_REMINDERS"],
  );
  assert.deepEqual(
    getShopFeatures({
      status: "ACTIVE",
      features_json: JSON.stringify([
        PLAN_FEATURES.AUTOMATIC_REMINDERS,
        "WhatsApp payment reminders",
      ]),
    }),
    [PLAN_FEATURES.AUTOMATIC_REMINDERS],
  );
});
