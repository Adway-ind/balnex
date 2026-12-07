// Run from the server folder with:
//   node --test test/offers.test.js
// Every test uses a fake database. No real data or provider is contacted.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const {
  bestOffer,
  currentTheme,
  offerLabel,
  offerPrice,
  planOffer,
  readOffer,
} = require("../src/services/offers");

const PRO = { id: 2, monthly_price: 599, annual_price: 5990 };
const TODAY = "2026-12-07";

const offer = (fields) => ({
  id: 1,
  name: "Offer",
  description: null,
  discount_type: "PERCENT",
  discount_value: 20,
  plan_ids: null,
  billing_cycle: "ANY",
  starts_on: "2026-12-01",
  ends_on: "2026-12-10",
  festival_key: null,
  is_active: true,
  ...fields,
});

test("offer prices are rounded to whole rupees and never free", () => {
  assert.equal(offerPrice(599, offer({ discount_value: 20 })), 479);
  assert.equal(offerPrice(599, offer({ discount_type: "FLAT", discount_value: 100 })), 499);
  assert.equal(offerPrice(599, offer({ discount_type: "FLAT", discount_value: 599 })), null);
  assert.equal(offerPrice(0, offer({})), null);
});

test("an offer only applies on its dates, plans and billing cycle", () => {
  assert.equal(bestOffer([offer({})], PRO, "MONTHLY", TODAY).price, 479);
  // Both days are included.
  assert.ok(bestOffer([offer({ starts_on: TODAY, ends_on: TODAY })], PRO, "MONTHLY", TODAY));
  assert.equal(bestOffer([offer({ ends_on: "2026-12-06" })], PRO, "MONTHLY", TODAY), null);
  assert.equal(bestOffer([offer({ starts_on: "2026-12-08" })], PRO, "MONTHLY", TODAY), null);
  assert.equal(bestOffer([offer({ is_active: false })], PRO, "MONTHLY", TODAY), null);
  assert.equal(bestOffer([offer({ plan_ids: [1, 3] })], PRO, "MONTHLY", TODAY), null);
  assert.ok(bestOffer([offer({ plan_ids: [2] })], PRO, "MONTHLY", TODAY));
  assert.equal(bestOffer([offer({ billing_cycle: "ANNUAL" })], PRO, "MONTHLY", TODAY), null);
  assert.equal(bestOffer([offer({ billing_cycle: "ANNUAL" })], PRO, "ANNUAL", TODAY).price, 4792);
});

test("the lowest price wins when offers overlap", () => {
  const best = bestOffer(
    [
      offer({ id: 1, discount_value: 10 }),
      offer({ id: 2, discount_type: "FLAT", discount_value: 100 }),
      offer({ id: 3, discount_value: 25 }),
    ],
    PRO,
    "MONTHLY",
    TODAY,
  );
  assert.equal(best.offer.id, 3);
  assert.equal(best.price, 449);
});

test("plan lists show each billing cycle's offer price", () => {
  const shown = planOffer([offer({ billing_cycle: "MONTHLY", festival_key: "ONAM" })], PRO, TODAY);
  assert.equal(shown.monthly_price, 479);
  assert.equal(shown.annual_price, null);
  assert.equal(shown.festival_key, "ONAM");
  assert.equal(planOffer([], PRO, TODAY), null);
});

test("offer labels", () => {
  assert.equal(offerLabel(offer({})), "20% off");
  assert.equal(offerLabel(offer({ discount_type: "FLAT", discount_value: 150 })), "₹150 off");
});

test("database rows are read with their plan list and dates", () => {
  const read = readOffer({
    id: "4",
    name: "Diwali",
    discount_type: "FLAT",
    discount_value: "50.00",
    plan_ids_json: "[1,2]",
    billing_cycle: "ANY",
    starts_on: new Date(2026, 10, 1),
    ends_on: "2026-11-15",
    is_active: 1,
  });
  assert.deepEqual(read.plan_ids, [1, 2]);
  assert.equal(read.starts_on, "2026-11-01");
  assert.equal(read.discount_value, 50);
});

test("the website shows a forced festival, else the one on today", () => {
  const theme = (key, fields) => ({
    festival_key: key,
    is_enabled: true,
    is_forced: false,
    starts_on: null,
    ends_on: null,
    ...fields,
  });
  const christmas = theme("CHRISTMAS", { starts_on: "2026-12-01", ends_on: "2026-12-26" });
  const newYear = theme("NEW_YEAR", { starts_on: "2026-12-05", ends_on: "2027-01-02" });

  assert.equal(currentTheme([christmas], TODAY).festival_key, "CHRISTMAS");
  // The one that started latest wins.
  assert.equal(currentTheme([christmas, newYear], TODAY).festival_key, "NEW_YEAR");
  assert.equal(currentTheme([{ ...christmas, is_enabled: false }], TODAY), null);
  assert.equal(currentTheme([christmas, theme("ONAM", { is_forced: true })], TODAY).festival_key, "ONAM");
  assert.equal(currentTheme([theme("DIWALI", {})], TODAY), null);
});

/** The subscription API with a fake database, Razorpay and sign-in. */
async function startCheckout(t, offers) {
  process.env.RAZORPAY_KEY_ID = "test-key";
  process.env.RAZORPAY_KEY_SECRET = "test-key-secret";
  const saved = [];
  const ordered = [];

  const router = proxyquire("../src/routes/subscriptionPaymentRoutes", {
    razorpay: class {
      orders = {
        create: async (order) => {
          ordered.push(order);
          return { id: "order_1", amount: order.amount, currency: "INR" };
        },
      };
    },
    "../config/db": {
      execute: async (sql, params) => {
        if (sql.includes("FROM subscription_offers")) return [offers];
        if (sql.includes("FROM business_subscriptions")) {
          return [[{ id: 3, plan_id: 1, status: "TRIALING", display_order: 1 }]];
        }
        if (sql.includes("FROM subscription_plans")) {
          return [[{ id: 2, plan_key: "PRO", name: "Pro", monthly_price: 599, annual_price: 5990, currency: "INR", display_order: 2 }]];
        }
        if (sql.includes("INSERT INTO subscription_payments")) saved.push({ sql, params });
        return [{ affectedRows: 1 }];
      },
    },
    "../middleware/authMiddleware": {
      requireAuth: (req, res, next) => {
        req.user = { businessId: 7 };
        next();
      },
    },
    "../services/subscriptionActivationService": {
      activateSubscriptionPayment: async () => ({}),
      hasPaidTime: () => false,
    },
  });

  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());

  const post = async (body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { post, saved, ordered };
}

const liveRow = (fields) => ({
  id: 9,
  name: "Christmas offer",
  discount_type: "PERCENT",
  discount_value: 20,
  plan_ids_json: null,
  billing_cycle: "ANY",
  // Wide dates, so the test passes whatever today is.
  starts_on: "2000-01-01",
  ends_on: "2999-12-31",
  festival_key: "CHRISTMAS",
  is_active: 1,
  ...fields,
});

test("checkout charges the offer price and saves the offer", async (t) => {
  const { post, saved, ordered } = await startCheckout(t, [liveRow({})]);
  const { status, body } = await post({ planId: 2, billingCycle: "MONTHLY" });

  assert.equal(status, 200);
  assert.equal(ordered[0].amount, 47900);
  assert.equal(body.plan.amount, 479);
  assert.equal(body.plan.listAmount, 599);
  assert.match(saved[0].sql, /offer_id, list_amount/);
  assert.deepEqual(saved[0].params.slice(-2), [9, 599]);
  assert.equal(saved[0].params[4], 479);
});

test("checkout charges the full price without an offer", async (t) => {
  const { post, saved, ordered } = await startCheckout(t, [liveRow({ plan_ids_json: "[1]" })]);
  const { status, body } = await post({ planId: 2, billingCycle: "MONTHLY" });

  assert.equal(status, 200);
  assert.equal(ordered[0].amount, 59900);
  assert.equal(body.plan.offer, null);
  assert.doesNotMatch(saved[0].sql, /offer_id/);
  assert.equal(saved[0].params.length, 7);
});
