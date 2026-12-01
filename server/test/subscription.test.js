// Run from the server folder with: node --test test/subscription.test.js
// Every test uses a fake database. No real data or provider is contacted.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const SECRET = "test-webhook-secret";

function createFakePool(overrides = {}) {
  const row = {
    id: 1,
    business_id: 7,
    subscription_id: 3,
    plan_id: 2,
    billing_cycle: "MONTHLY",
    amount: 499,
    currency: "INR",
    payment_status: "PENDING",
    ...overrides,
  };
  const state = { row, activations: 0, released: 0, rollbacks: 0 };

  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {
      state.rollbacks += 1;
    },
    release: () => {
      state.released += 1;
    },
    execute: async (sql, params) => {
      if (sql.includes("FROM subscription_payments")) {
        const found =
          params[0] === "order_1" &&
          (params.length === 1 || params[1] === row.business_id);
        return [found ? [{ ...row }] : []];
      }
      if (sql.includes("FROM subscription_plans")) {
        return [[{ id: 2, name: "Premium" }]];
      }
      if (sql.includes("FROM business_subscriptions")) return [[{ id: 3 }]];
      if (sql.includes("UPDATE subscription_payments")) {
        row.payment_status = "PAID";
      }
      if (sql.includes("UPDATE business_subscriptions")) {
        state.activations += 1;
      }
      return [{ affectedRows: 1 }];
    },
  };

  return { pool: { getConnection: async () => connection }, state };
}

function loadService(pool) {
  return proxyquire("../src/services/subscriptionActivationService", {
    "../config/db": pool,
  });
}

const captured = {
  id: "pay_1",
  order_id: "order_1",
  status: "captured",
  amount: 49900,
  currency: "INR",
};

test("a repeated payment activates the plan only once", async () => {
  const { pool, state } = createFakePool();
  const { activateSubscriptionPayment } = loadService(pool);

  const first = await activateSubscriptionPayment({ payment: captured });
  const second = await activateSubscriptionPayment({
    payment: captured,
    businessId: 7,
  });

  assert.equal(first.alreadyProcessed, false);
  assert.equal(second.alreadyProcessed, true);
  assert.equal(state.activations, 1);
  assert.equal(state.released, 2);
});

test("wrong amounts, businesses and uncaptured payments are rejected", async () => {
  const { pool, state } = createFakePool();
  const { activateSubscriptionPayment } = loadService(pool);

  await assert.rejects(
    activateSubscriptionPayment({ payment: { ...captured, amount: 100 } }),
    { code: "PAYMENT_MISMATCH" },
  );
  await assert.rejects(
    activateSubscriptionPayment({ payment: captured, businessId: 8 }),
    { code: "PAYMENT_ORDER_NOT_FOUND" },
  );
  await assert.rejects(
    activateSubscriptionPayment({
      payment: { ...captured, status: "authorized" },
    }),
    { code: "PAYMENT_NOT_CAPTURED" },
  );

  assert.equal(state.activations, 0);
  assert.equal(state.rollbacks, 2);
  assert.equal(state.released, 2);
});

test("the Razorpay webhook requires a valid signature", async (t) => {
  const { pool, state } = createFakePool();
  const previous = process.env.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;

  const router = proxyquire("../src/routes/subscriptionPaymentRoutes", {
    razorpay: class {},
    "../config/db": pool,
    "../middleware/authMiddleware": {
      requireAuth: (req, res) => res.sendStatus(401),
    },
    "../services/subscriptionActivationService": loadService(pool),
  });

  const app = express();
  app.use(
    express.json({
      verify: (req, res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use("/api/subscriptions", router);

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));

  t.after(() => {
    server.close();
    if (previous === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = previous;
  });

  const send = async (payload, signature) => {
    const body = JSON.stringify(payload);
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/subscriptions/webhook/razorpay`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Razorpay-Signature":
            signature ??
            crypto.createHmac("sha256", SECRET).update(body).digest("hex"),
        },
        body,
      },
    );
    await response.text();
    return response.status;
  };

  const event = (payment) => ({
    event: "payment.captured",
    payload: { payment: { entity: payment } },
  });

  assert.equal(await send(event(captured), "00".repeat(32)), 401);
  assert.equal(state.activations, 0);

  // An order that is not saved yet asks Razorpay to retry.
  assert.equal(await send(event({ ...captured, order_id: "order_2" })), 500);

  assert.equal(await send(event(captured)), 200);
  assert.equal(await send(event(captured)), 200);
  assert.equal(state.activations, 1);
});

test("AI calls stay off unless released; other channels are unaffected", async (t) => {
  const previous = process.env.AI_CALLS_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_CALLS_ENABLED;
    else process.env.AI_CALLS_ENABLED = previous;
  });

  const requireFeature = proxyquire(
    "../src/middleware/requirePlatformFeature",
    {
      "../config/db": { execute: async () => [[{ is_enabled: 1 }]] },
      "../config/product": require("../src/config/product"),
    },
  );

  const allowed = async (key) => {
    let passed = false;
    const res = { status: () => res, json: () => res };
    await requireFeature(key)({}, res, () => {
      passed = true;
    });
    return passed;
  };

  delete process.env.AI_CALLS_ENABLED;
  assert.equal(await allowed("AI_CALLS"), false);
  assert.equal(await allowed("WHATSAPP"), true);
  assert.equal(await allowed("EMAIL"), true);

  process.env.AI_CALLS_ENABLED = "true";
  assert.equal(await allowed("AI_CALLS"), true);
});

test("AI calls are refused for cancelled invoices", async () => {
  let rolledBack = false;
  const connection = {
    beginTransaction: async () => {},
    rollback: async () => {
      rolledBack = true;
    },
    release: () => {},
    execute: async () => [[{ id: 1, customer_id: 2, status: "CANCELLED" }]],
  };
  const { reserveAiCall } = proxyquire("../src/services/aiUsageService", {
    "../config/db": { getConnection: async () => connection },
  });

  await assert.rejects(reserveAiCall({ businessId: 7, invoiceId: 1 }), {
    code: "INVOICE_CANCELLED",
  });
  assert.equal(rolledBack, true);
});

test("the trial lasts seven days", () => {
  assert.equal(require("../src/config/product").TRIAL_DAYS, 7);
});
