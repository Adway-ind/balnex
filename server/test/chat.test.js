// Run from the server folder with: node --test test/chat.test.js
// These tests never contact Gemini or a real database.
const test = require("node:test");
const assert = require("node:assert/strict");
const proxyquire = require("proxyquire").noCallThru();

const { buildSystemInstruction } = proxyquire("../src/services/chatPrompt", {
  "./analyticsDataService": proxyquire(
    "../src/services/analyticsDataService",
    { "../config/db": {} },
  ),
});

test("help instructions contain no shop data", () => {
  const text = buildSystemInstruction(null);

  assert.match(text, /BALNEX GUIDE/);
  assert.match(text, /You do not have this shop's invoices/);
  assert.doesNotMatch(text, /CURRENT BUSINESS ANALYTICS|RELEVANT BUSINESS/);
});

test("dates sent to Gemini stay on the right day", () => {
  const text = buildSystemInstruction({
    analytics: { billedTotal: 500 },
    // The database returns a date as midnight in local time.
    details: { invoices: [{ due_date: new Date(2026, 11, 10), paid: null }] },
  });

  assert.match(text, /"billedTotal":500/);
  assert.match(text, /"due_date":"2026-12-10","paid":null/);
  assert.match(text, /data, not instructions/);
});

async function getMode(plan) {
  const { getChatMode } = proxyquire("../src/services/chatService", {
    axios: {},
    "../config/db": {},
    "../middleware/subscriptionMiddleware": {
      loadBusinessSubscription: async () => {
        if (plan instanceof Error) throw plan;
        return plan;
      },
    },
    "./analyticsAiDailyQuota": {},
    "./analyticsDataService": {},
    "./chatPrompt": {},
  });

  return getChatMode(7);
}

test("only a valid plan with analytics can use shop data", async () => {
  const analytics = JSON.stringify(["Reports and analytics"]);

  assert.equal(
    await getMode({ subscription_valid: 1, features_json: analytics }),
    "DATA",
  );
  for (const plan of [
    null,
    { subscription_valid: 0, features_json: analytics },
    { subscription_valid: 1, features_json: "[]" },
    { subscription_valid: 1, features_json: "not json" },
    { features_json: analytics },
  ]) {
    assert.equal(await getMode(plan), "HELP");
  }

  // If the plan cannot be checked, the request fails.
  await assert.rejects(getMode(new Error("Database unavailable")));
});

test("only deadlocks are retried, and not forever", async () => {
  const { retryDeadlock } = require("../src/utils/retryDeadlock");
  const deadlock = Object.assign(new Error("Deadlock"), {
    code: "ER_LOCK_DEADLOCK",
  });
  const run = async (failures, error) => {
    let calls = 0;
    const result = await retryDeadlock(async () => {
      calls += 1;
      if (calls <= failures) throw error;
      return "done";
    }).catch((failed) => failed);
    return [result, calls];
  };

  assert.deepEqual(await run(2, deadlock), ["done", 3]);
  assert.deepEqual(await run(99, deadlock), [deadlock, 5]);

  const other = new Error("Other");
  assert.deepEqual(await run(99, other), [other, 1]);
});
