// Run from the server folder with:
//   node --test test/automaticReminders.test.js
// Every test uses a fake database and fake senders. Nothing is sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const proxyquire = require("proxyquire").noCallThru();

const ON = {
  is_enabled: 1,
  email_enabled: 1,
  whatsapp_enabled: 0,
  days_before: 3,
  on_due_date: 1,
  days_after: 7,
};

// 11:30 a.m. in India.
const DAYTIME = new Date("2026-12-10T06:00:00Z");

const PRO_FEATURES = JSON.stringify([
  "Automated email reminders",
  "WhatsApp payment reminders",
]);

function load({
  shops = [],
  invoices = () => [],
  features,
  subscription = {
    status: "ACTIVE",
    subscription_valid: 1,
    features_json: PRO_FEATURES,
  },
} = {}) {
  const queries = [];
  const pool = {
    execute: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes("FROM platform_feature_controls")) {
        return [
          (features || ["EMAIL", "WHATSAPP"]).map((feature_key) => ({
            feature_key,
          })),
        ];
      }
      if (sql.includes("FROM automatic_reminder_settings")) return [shops];
      if (sql.includes("FROM invoices")) {
        return [invoices(params).map((id) => ({ id }))];
      }
      return [{ affectedRows: 1 }];
    },
  };

  return {
    queries,
    service: proxyquire("../src/services/automaticReminderService", {
      "../config/db": pool,
      "./reminderHistoryService": { AUTOMATIC_GAP_HOURS: 12 },
      "../middleware/subscriptionMiddleware": {
        loadBusinessSubscription: async () => subscription,
      },
    }),
  };
}

function fakeSenders(reply = () => ({ status: 200, body: {} })) {
  const calls = [];
  const sender = (channel) => async (details) => {
    calls.push({ channel, ...details });
    return reply(details, channel);
  };

  return {
    calls,
    senders: { EMAIL: sender("EMAIL"), WHATSAPP: sender("WHATSAPP") },
  };
}

test("dates and sending hours use India time", () => {
  const { service } = load();
  const at = (time) => new Date(`2026-12-10T${time}Z`);

  // 12:30 a.m. in India is already the next day.
  assert.deepEqual(service.getIndiaTime(at("19:00:00")), {
    date: "2026-12-11",
    hour: 0,
  });
  assert.equal(service.isSendingTime(at("04:29:59")), false);
  assert.equal(service.isSendingTime(at("04:30:00")), true);
  assert.equal(service.isSendingTime(at("12:29:59")), true);
  assert.equal(service.isSendingTime(at("12:30:00")), false);
});

test("only exact due dates are used, with a stable key for each stage", () => {
  const { service } = load();

  assert.deepEqual(service.getStages(ON, "2026-12-30"), [
    { dueDate: "2027-01-02", scheduleKey: "2027-01-02:BEFORE" },
    { dueDate: "2026-12-30", scheduleKey: "2026-12-30:DUE" },
    { dueDate: "2026-12-23", scheduleKey: "2026-12-23:AFTER" },
  ]);

  // Changing the number of days keeps the key for the same due date.
  const [before] = service.getStages({ ...ON, days_before: 5 }, "2026-12-28");
  assert.equal(before.scheduleKey, "2027-01-02:BEFORE");

  assert.deepEqual(
    service.getStages(
      { days_before: null, on_due_date: false, days_after: null },
      "2026-12-30",
    ),
    [],
  );
});

test("nothing is checked or sent outside sending hours", async () => {
  const { service, queries } = load({ shops: [{ business_id: 7, ...ON }] });
  const { senders, calls } = fakeSenders();

  await service.sendDueReminders({
    senders,
    now: () => new Date("2026-12-10T20:00:00Z"),
  });

  assert.equal(queries.length, 0);
  assert.equal(calls.length, 0);
});

test("a long run stops when sending hours end", async () => {
  const { service } = load({
    shops: [{ business_id: 7, ...ON }],
    invoices: () => [1, 2, 3],
  });
  const { senders, calls } = fakeSenders();

  await service.sendDueReminders({
    senders,
    now: () =>
      calls.length ? new Date("2026-12-10T12:30:00Z") : DAYTIME,
  });

  assert.equal(calls.length, 1);
});

test("only chosen and available channels are used", async () => {
  const run = async (shop, features) => {
    const { service } = load({
      shops: [{ business_id: 7, ...ON, ...shop }],
      features,
      invoices: ([, dueDate]) => (dueDate === "2026-12-10" ? [5] : []),
    });
    const { senders, calls } = fakeSenders();
    await service.sendDueReminders({ senders, now: () => DAYTIME });
    return calls;
  };

  assert.deepEqual(await run({}), [
    {
      channel: "EMAIL",
      businessId: 7,
      invoiceId: 5,
      schedule: { key: "2026-12-10:DUE" },
    },
  ]);

  const both = await run({ whatsapp_enabled: 1 });
  assert.deepEqual(
    both.map((call) => call.channel),
    ["EMAIL", "WHATSAPP"],
  );

  // The platform admin has turned email off.
  assert.deepEqual(await run({}, ["WHATSAPP"]), []);
});

test("a plan problem stops only that shop", async () => {
  const { service } = load({
    shops: [
      { business_id: 7, ...ON },
      { business_id: 8, ...ON },
    ],
    invoices: ([, dueDate]) => (dueDate === "2026-12-10" ? [1, 2] : []),
  });
  const { senders, calls } = fakeSenders(({ businessId }) =>
    businessId === 7
      ? { status: 403, body: { code: "EMAIL_SUBSCRIPTION_INACTIVE" } }
      : { status: 200, body: {} },
  );

  const summary = await service.sendDueReminders({
    senders,
    now: () => DAYTIME,
  });

  assert.deepEqual(
    calls.map((call) => call.businessId),
    [7, 8, 8],
  );
  assert.deepEqual(summary, { sent: 2, notSent: 1 });
});

test("repeated provider failures pause only that channel", async () => {
  const { service } = load({
    shops: [
      { business_id: 7, ...ON, whatsapp_enabled: 1 },
      { business_id: 8, ...ON },
    ],
    invoices: ([, dueDate]) =>
      dueDate === "2026-12-10" ? [1, 2, 3, 4, 5] : [],
  });
  const { senders, calls } = fakeSenders((details, channel) => ({
    status: channel === "EMAIL" ? 500 : 201,
    body: {},
  }));

  await service.sendDueReminders({ senders, now: () => DAYTIME });

  const count = (channel) =>
    calls.filter((call) => call.channel === channel).length;
  assert.equal(count("EMAIL"), 3);
  assert.equal(count("WHATSAPP"), 5);
});

test("one shop cannot send more than 50 per channel in a run", async () => {
  const { service } = load({
    shops: [{ business_id: 7, ...ON }],
    invoices: () => Array.from({ length: 50 }, (_, index) => index + 1),
  });
  const { senders, calls } = fakeSenders();

  await service.sendDueReminders({ senders, now: () => DAYTIME });

  assert.equal(calls.length, 50);
});

test("invalid settings are rejected", async () => {
  const { service, queries } = load();
  const valid = {
    is_enabled: true,
    email_enabled: true,
    whatsapp_enabled: false,
    days_before: 3,
    on_due_date: true,
    days_after: null,
  };
  const save = (changes) =>
    service.saveAutomaticSettings({
      businessId: 7,
      userId: 9,
      input: { ...valid, ...changes },
    });

  await assert.rejects(save({ is_enabled: "yes" }), {
    code: "INVALID_SETTINGS",
  });
  for (const days of [0, 31, 1.5, "", "3", undefined]) {
    await assert.rejects(save({ days_before: days }), {
      code: "INVALID_SCHEDULE",
    });
  }
  await assert.rejects(save({ email_enabled: false }), {
    code: "CHANNEL_REQUIRED",
  });
  await assert.rejects(save({ days_before: null, on_due_date: false }), {
    code: "SCHEDULE_REQUIRED",
  });
  assert.equal(queries.length, 0);

  await save({});

  // A shop can always turn reminders off.
  await save({ is_enabled: false, email_enabled: false });
  assert.equal(queries.length, 2);
});

test("only a suitable plan or trial can turn automatic reminders on", async () => {
  const save = (subscription, changes = {}) =>
    load({ subscription }).service.saveAutomaticSettings({
      businessId: 7,
      userId: 9,
      input: {
        is_enabled: true,
        email_enabled: true,
        whatsapp_enabled: false,
        days_before: 3,
        on_due_date: true,
        days_after: 7,
        ...changes,
      },
    });
  const plan = (features, extra = {}) => ({
    status: "ACTIVE",
    subscription_valid: 1,
    features_json: JSON.stringify(features),
    ...extra,
  });
  const basic = ["Basic email payment reminders"];

  await assert.rejects(save(plan(basic)), {
    code: "AUTOMATIC_REMINDERS_UPGRADE_REQUIRED",
  });
  await assert.rejects(
    save(plan(["Automated email reminders"]), { whatsapp_enabled: true }),
    { code: "WHATSAPP_UPGRADE_REQUIRED" },
  );
  await assert.rejects(save(null), { code: "SUBSCRIPTION_INACTIVE" });
  await assert.rejects(save(plan(basic, { subscription_valid: 0 })), {
    code: "SUBSCRIPTION_INACTIVE",
  });

  await save(plan(basic, { status: "TRIALING" }), { whatsapp_enabled: true });
  await save(plan(JSON.parse(PRO_FEATURES)), { whatsapp_enabled: true });

  // Turning reminders off never needs a plan.
  await save(null, { is_enabled: false });
  await save(plan(basic), { is_enabled: false });
});
