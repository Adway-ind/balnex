// Run from the server folder with: node --test test/reminders.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const requireAuth = (req, res, next) => {
  req.user = { businessId: 7, userId: 9 };
  next();
};

async function startRoute(t, routeName, stubs) {
  const router = proxyquire(`../src/routes/${routeName}`, {
    "../config/db": stubs.pool || { execute: async () => [[]] },
    "../middleware/authMiddleware": { requireAuth },
    ...stubs.dependencies,
  });
  const app = express();
  app.use(express.json());
  app.use("/", router);

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());

  return `http://127.0.0.1:${server.address().port}`;
}

test("manual email reminder uses the authenticated shop and user", async (t) => {
  const calls = [];
  const url = await startRoute(t, "emailRoutes", {
    dependencies: {
      "../services/invoicePdfService": {},
      "../services/emailReminderService": {
        sendEmailReminder: async (details) => {
          calls.push(details);
          return { status: 200, body: { success: true } };
        },
      },
      "../services/pendingBalanceService": {},
      "../middleware/requirePlatformFeature": () => (req, res, next) => next(),
      "../services/invoicePdfData": {},
    },
  });

  const response = await fetch(`${url}/remind/5`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ show_pending: true }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    {
      businessId: 7,
      invoiceId: "5",
      userId: 9,
      showPending: true,
    },
  ]);
});

test("reminder usage exposes email trial usage only", async (t) => {
  const pool = {
    execute: async () => [
      [
        {
          email_reminders_used: 1,
          subscription_status: "TRIALING",
          trial_active: 1,
        },
      ],
    ],
  };
  const url = await startRoute(t, "reminderRoutes", {
    pool,
    dependencies: {
      "../services/reminderHistoryService": { listReminders: async () => ({}) },
      "../services/automaticReminderService": {},
    },
  });

  const response = await fetch(`${url}/usage`);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, {
    email_reminders_used: 1,
    trial_active: true,
    subscription_status: "TRIALING",
  });
});

test("history can still filter old WhatsApp records", async (t) => {
  const requests = [];
  const url = await startRoute(t, "reminderRoutes", {
    dependencies: {
      "../services/reminderHistoryService": {
        listReminders: async (options) => {
          requests.push(options);
          return { rows: [], total: 0 };
        },
      },
      "../services/automaticReminderService": {},
    },
  });

  const response = await fetch(`${url}/?channel=WHATSAPP`);
  assert.equal(response.status, 200);
  assert.deepEqual(requests, [
    { businessId: 7, channel: "WHATSAPP", page: 1, limit: 20 },
  ]);

  const invalid = await fetch(`${url}/?channel=SMS`);
  assert.equal(invalid.status, 400);
});
