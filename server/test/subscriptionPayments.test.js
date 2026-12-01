// Run from the server folder with:
//   node --test test/subscriptionPayments.test.js
// Every test uses a fake database. No real data or provider is contacted.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const DAY_MS = 24 * 60 * 60 * 1000;
const BASIC = 1;
const PRO = 2;
const PREMIUM = 3;

const PLANS = [
  { id: BASIC, name: "Basic", display_order: 1 },
  { id: PRO, name: "Pro", display_order: 2 },
  { id: PREMIUM, name: "Premium", display_order: 3 },
];

const fromNow = (days) => {
  const date = new Date(Date.now() + days * DAY_MS);
  date.setMilliseconds(0);
  return date;
};

/**
 * A fake database with one shop. `orders` are its checkouts, as
 * [order ID, plan, billing cycle]. Rolling back restores the saved rows.
 * `reviewStatus` is what happens when the REVIEW status is saved.
 */
function createShop({ subscription, orders, reviewStatus = "saved" }) {
  const db = {
    subscription: {
      id: 3,
      business_id: 7,
      plan_id: PRO,
      status: "ACTIVE",
      billing_cycle: "MONTHLY",
      current_period_starts_at: fromNow(-10),
      current_period_ends_at: fromNow(20),
      cancel_at_period_end: 0,
      ...subscription,
    },
    payments: orders.map(([orderId, planId, cycle = "MONTHLY"], index) => ({
      id: index + 1,
      business_id: 7,
      subscription_id: 3,
      plan_id: planId,
      billing_cycle: cycle,
      amount: 499,
      currency: "INR",
      payment_status: "PENDING",
      provider_order_id: orderId,
    })),
  };
  let backup = null;
  const locks = [];

  const connection = {
    beginTransaction: async () => {
      backup = structuredClone(db);
    },
    commit: async () => {
      backup = null;
    },
    rollback: async () => {
      if (backup) Object.assign(db, backup);
      backup = null;
    },
    release: () => {},
    execute: async (sql, params) => {
      if (sql.includes("FOR UPDATE")) {
        locks.push(sql.match(/FROM (\w+)/)[1]);
      }
      if (sql.startsWith("SELECT payment_status")) {
        const row = db.payments.find((item) => item.id === params[0]);
        return [[{ payment_status: row.payment_status }]];
      }
      if (sql.includes("FROM subscription_payments")) {
        return [
          db.payments
            .filter(
              (item) =>
                item.provider_order_id === params[0] &&
                (params.length === 1 || item.business_id === params[1]),
            )
            .map((item) => ({ ...item })),
        ];
      }
      if (sql.includes("FROM subscription_plans")) {
        return [PLANS.filter((plan) => params.includes(plan.id))];
      }
      if (sql.includes("FROM business_subscriptions")) {
        return [[{ ...db.subscription }]];
      }
      if (sql.includes("UPDATE subscription_payments")) {
        const row = db.payments.find((item) => item.id === params.at(-1));
        const isReview = sql.includes("'REVIEW'");

        if (isReview && reviewStatus === "rejected") {
          throw Object.assign(new Error("Data truncated"), {
            code: "WARN_DATA_TRUNCATED",
          });
        }
        row.payment_status = !isReview
          ? "PAID"
          : reviewStatus === "saved"
            ? "REVIEW"
            : "";
        [row.provider_payment_id, row.provider_reference, row.paid_at] = params;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("UPDATE business_subscriptions")) {
        const [planId, cycle, start, end] = params;
        Object.assign(db.subscription, {
          plan_id: planId,
          billing_cycle: cycle,
          status: "ACTIVE",
          current_period_starts_at: start,
          current_period_ends_at: end,
          cancel_at_period_end: 0,
        });
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  const pool = { getConnection: async () => connection };
  const service = proxyquire("../src/services/subscriptionActivationService", {
    "../config/db": pool,
  });

  return {
    db,
    locks,
    pool,
    service,
    pay: (orderId) =>
      service.activateSubscriptionPayment({ payment: captured(orderId) }),
  };
}

const captured = (orderId) => ({
  id: `pay_${orderId}`,
  order_id: orderId,
  status: "captured",
  amount: 49900,
  currency: "INR",
});

const { addBillingPeriod } = createShop({ orders: [] }).service;

// Held payments are logged for Balnex. Keep the test results easy to read.
test.beforeEach((t) => {
  t.mock.method(console, "warn", () => {});
});

test("paying for the same plan adds time after its end date", async () => {
  const { db, pay } = createShop({ orders: [["again", PRO]] });
  const { current_period_starts_at: start, current_period_ends_at: end } =
    db.subscription;

  const result = await pay("again");

  assert.equal(result.payment.addedTime, true);
  assert.equal(db.subscription.plan_id, PRO);
  assert.deepEqual(db.subscription.current_period_starts_at, start);
  assert.deepEqual(
    db.subscription.current_period_ends_at,
    addBillingPeriod(end, "MONTHLY"),
  );
  assert.equal(db.payments[0].payment_status, "PAID");
});

test("two checkouts opened during a trial both count", async () => {
  const { db, pay } = createShop({
    subscription: { status: "TRIALING" },
    orders: [
      ["first", PRO],
      ["second", PRO, "ANNUAL"],
    ],
  });

  const first = await pay("first");
  assert.equal(first.payment.addedTime, false);

  await pay("second");
  assert.deepEqual(
    db.subscription.current_period_ends_at,
    addBillingPeriod(first.payment.periodEndsAt, "ANNUAL"),
  );
});

test("the same payment is only used once", async () => {
  const { db, pay } = createShop({ orders: [["again", PRO]] });

  await pay("again");
  const end = db.subscription.current_period_ends_at;
  const repeat = await pay("again");

  assert.deepEqual(repeat, { alreadyProcessed: true, needsReview: false });
  assert.deepEqual(db.subscription.current_period_ends_at, end);
});

test("a lower plan is held for review and changes nothing", async () => {
  const { db, pay } = createShop({
    subscription: { plan_id: PREMIUM, cancel_at_period_end: 1 },
    orders: [["old", PRO, "ANNUAL"]],
  });
  const before = structuredClone(db.subscription);

  assert.deepEqual(await pay("old"), {
    alreadyProcessed: false,
    needsReview: true,
  });
  assert.deepEqual(db.subscription, before);
  assert.equal(db.payments[0].payment_status, "REVIEW");
  // Balnex needs this to find the payment in Razorpay.
  assert.equal(db.payments[0].provider_payment_id, "pay_old");
  assert.ok(db.payments[0].paid_at instanceof Date);

  // The webhook and website can both send the same payment.
  assert.deepEqual(await pay("old"), {
    alreadyProcessed: true,
    needsReview: true,
  });
  assert.deepEqual(db.subscription, before);
});

test("an old Pro checkout can't replace a newer Premium plan", async () => {
  const { db, pay } = createShop({
    subscription: { status: "TRIALING" },
    orders: [
      ["old-pro", PRO],
      ["premium", PREMIUM],
    ],
  });

  await pay("premium");
  const result = await pay("old-pro");

  assert.equal(result.needsReview, true);
  assert.equal(db.subscription.plan_id, PREMIUM);
});

test("an upgrade still starts now and replaces the old period", async () => {
  const { db, pay } = createShop({
    subscription: { current_period_ends_at: fromNow(300) },
    orders: [["upgrade", PREMIUM]],
  });

  const { payment } = await pay("upgrade");

  assert.equal(payment.addedTime, false);
  assert.equal(db.subscription.plan_id, PREMIUM);
  assert.ok(Math.abs(payment.periodStartsAt - Date.now()) < 5000);
  assert.deepEqual(
    db.subscription.current_period_ends_at,
    addBillingPeriod(payment.periodStartsAt, "MONTHLY"),
  );
});

test("without paid time left, any plan starts now", async () => {
  for (const subscription of [
    { status: "TRIALING" },
    { status: "EXPIRED" },
    { status: "CANCELLED" },
    { status: "PAST_DUE" },
    // Its end date has passed, but the hourly job hasn't run yet.
    { status: "ACTIVE", current_period_ends_at: fromNow(-1) },
    { status: "ACTIVE", current_period_ends_at: null },
  ]) {
    for (const planId of [BASIC, PREMIUM]) {
      const { db, pay } = createShop({
        subscription: { plan_id: PREMIUM, ...subscription },
        orders: [["new", planId]],
      });

      const { needsReview, payment } = await pay("new");

      assert.equal(needsReview, false);
      assert.equal(payment.addedTime, false);
      assert.equal(db.subscription.status, "ACTIVE");
      assert.equal(db.subscription.plan_id, planId);
      assert.ok(Math.abs(payment.periodStartsAt - Date.now()) < 5000);
    }
  }
});

test("if REVIEW can't be saved, nothing changes and it can be retried", async () => {
  for (const reviewStatus of ["blank", "rejected"]) {
    const { db, pay } = createShop({
      subscription: { plan_id: PREMIUM },
      orders: [["old", PRO]],
      reviewStatus,
    });
    const before = structuredClone(db);

    await assert.rejects(pay("old"), {
      status: 503,
      code: "PAYMENT_REVIEW_NOT_READY",
    });
    assert.deepEqual(db, before);
  }
});

test("the subscription is locked before choosing what to do", async () => {
  const { locks, pay } = createShop({ orders: [["again", PRO]] });

  await pay("again");
  assert.deepEqual(locks, ["subscription_payments", "business_subscriptions"]);
});

test("plans bought at month-end finish on the last day of a shorter month", () => {
  const end = (year, month, day, cycle) => {
    const date = addBillingPeriod(new Date(year, month - 1, day, 10), cycle);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  };

  assert.deepEqual(end(2027, 1, 31, "MONTHLY"), [2027, 2, 28]);
  assert.deepEqual(end(2028, 1, 31, "MONTHLY"), [2028, 2, 29]);
  assert.deepEqual(end(2027, 3, 31, "MONTHLY"), [2027, 4, 30]);
  assert.deepEqual(end(2026, 12, 31, "MONTHLY"), [2027, 1, 31]);
  assert.deepEqual(end(2027, 1, 15, "MONTHLY"), [2027, 2, 15]);
  assert.deepEqual(end(2028, 2, 29, "ANNUAL"), [2029, 2, 28]);
  assert.deepEqual(end(2027, 5, 10, "ANNUAL"), [2028, 5, 10]);
});

async function startApi(t, shop, { razorpay = class {}, execute } = {}) {
  const env = {
    RAZORPAY_WEBHOOK_SECRET: "test-webhook-secret",
    RAZORPAY_KEY_ID: "test-key",
    RAZORPAY_KEY_SECRET: "test-key-secret",
  };
  const previous = {};
  for (const [name, value] of Object.entries(env)) {
    previous[name] = process.env[name];
    process.env[name] = value;
  }

  const router = proxyquire("../src/routes/subscriptionPaymentRoutes", {
    razorpay,
    "../config/db": { ...shop.pool, execute },
    "../middleware/authMiddleware": {
      requireAuth: (req, res, next) => {
        req.user = { businessId: 7 };
        next();
      },
    },
    "../services/subscriptionActivationService": shop.service,
  });
  const app = express();
  app.use(
    express.json({
      verify: (req, res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(router);

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));

  t.after(() => {
    server.close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  return async (path, body, headers = {}) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      },
    );
    const text = await response.text();
    return {
      status: response.status,
      body: text.startsWith("{") ? JSON.parse(text) : text,
    };
  };
}

const sign = (secret, text) =>
  crypto.createHmac("sha256", secret).update(text).digest("hex");

test("the website is told that a held payment isn't a success", async (t) => {
  const shop = createShop({
    subscription: { plan_id: PREMIUM },
    orders: [["old", PRO]],
  });
  const post = await startApi(t, shop, {
    razorpay: class {
      payments = { fetch: async () => captured("old") };
    },
  });
  const details = {
    razorpay_order_id: "old",
    razorpay_payment_id: "pay_old",
    razorpay_signature: sign("test-key-secret", "old|pay_old"),
  };

  // The second request is the same as when the webhook arrives first.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { status, body } = await post("/verify-payment", details);

    assert.equal(status, 202);
    assert.equal(body.success, false);
    assert.equal(body.code, "PAYMENT_NEEDS_REVIEW");
    assert.match(body.message, /Don't pay again/);
  }
});

test("Razorpay only retries a held payment if it wasn't saved", async (t) => {
  t.mock.method(console, "error", () => {});

  for (const [reviewStatus, expected] of [
    ["saved", 200],
    ["blank", 500],
    ["rejected", 500],
  ]) {
    await t.test(reviewStatus, async (t2) => {
      const shop = createShop({
        subscription: { plan_id: PREMIUM },
        orders: [["old", PRO]],
        reviewStatus,
      });
      const post = await startApi(t2, shop);
      const event = {
        event: "payment.captured",
        payload: { payment: { entity: captured("old") } },
      };
      const { status } = await post("/webhook/razorpay", event, {
        "X-Razorpay-Signature": sign(
          "test-webhook-secret",
          JSON.stringify(event),
        ),
      });

      assert.equal(status, expected);
    });
  }
});

test("checkout and payment use the same rule for paid time", async (t) => {
  const cases = [
    // An old trial date must not allow a lower plan while paid time is left.
    [{ status: "ACTIVE", trial_ends_at: fromNow(-30) }, BASIC, 400],
    [{ status: "ACTIVE", trial_ends_at: fromNow(-30) }, PRO, 400],
    [{ status: "ACTIVE" }, PREMIUM, 200],
    [{ status: "TRIALING" }, BASIC, 200],
    [{ status: "EXPIRED" }, BASIC, 200],
    [{ status: "ACTIVE", current_period_ends_at: fromNow(-1) }, PRO, 200],
  ];

  for (const [subscription, planId, expected] of cases) {
    const name = `${JSON.stringify(subscription)} to plan ${planId}`;

    await t.test(name, async (t2) => {
      const shop = createShop({ subscription, orders: [] });
      const plan = PLANS.find((item) => item.id === planId);
      const post = await startApi(t2, shop, {
        razorpay: class {
          orders = { create: async () => ({ id: "order_new", amount: 49900 }) };
        },
        execute: async (sql) => {
          if (sql.includes("FROM business_subscriptions")) {
            return [[{ ...shop.db.subscription, display_order: 2 }]];
          }
          if (sql.includes("FROM subscription_plans")) {
            return [
              [{ ...plan, monthly_price: 499, annual_price: 4990, currency: "INR" }],
            ];
          }
          return [{ affectedRows: 1 }];
        },
      });

      const { status } = await post("/checkout", {
        planId,
        billingCycle: "MONTHLY",
      });
      assert.equal(status, expected);
    });
  }
});
