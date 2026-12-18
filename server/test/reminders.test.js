// Run from the server folder with: node --test test/reminders.test.js
// Every test uses a fake database and fake providers. Nothing is sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const APP_SECRET = "test-app-secret";
const KEY = Buffer.alloc(32, 1);

function encryptToken() {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const text = Buffer.concat([cipher.update("test-token"), cipher.final()]);

  return {
    access_token_ciphertext: text.toString("base64"),
    access_token_iv: iv.toString("base64"),
    access_token_auth_tag: cipher.getAuthTag().toString("base64"),
  };
}

const requireAuth = (req, res, next) => {
  req.user = { businessId: 7, userId: 9 };
  next();
};

// Runs a real route with a fake database, history service and provider.
async function startApp(
  t,
  {
    route,
    history = {},
    stubs = {},
    env = {},
    templateError = null,
    // { uploadError? }: Meta has approved the shop's PDF template.
    pdf = null,
  },
) {
  const calls = { started: [], finished: [], refunds: 0, uploads: [] };

  const pool = {
    execute: async (sql) => {
      if (sql.includes("FROM business_whatsapp_connections")) {
        return [
          [{ status: "ACTIVE", phone_number_id: "phone_1", ...encryptToken() }],
        ];
      }
      if (sql.includes("FROM business_subscriptions")) {
        return [
          [
            {
              status: "TRIALING",
              plan_key: "BASIC",
              subscription_valid: 1,
              trial_active: 1,
            },
          ],
        ];
      }
      if (sql.includes("UPDATE business_trial_usage")) {
        if (/- 1/.test(sql)) calls.refunds += 1;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("FROM invoice_items")) {
        return [
          [
            {
              description: "Test item",
              quantity: 1,
              unit_price: 500,
              taxable_amount: 500,
              tax_rate: 0,
              tax_amount: 0,
              line_total: 500,
            },
          ],
        ];
      }
      if (sql.includes("FROM invoices")) {
        return [
          [
            {
              id: 5,
              invoice_id: 5,
              customer_id: 2,
              invoice_number: "BLX7-0001",
              status: "UNPAID",
              total_amount: 500,
              total_paid: 100,
              outstanding_balance: 400,
              invoice_date: "2026-11-01",
              due_date: "2026-11-15",
              business_name: "Test Shop",
              customer_name: "Test Customer",
              customer_phone: "919999999999",
              customer_email: "customer@example.test",
              whatsapp_consent: 1,
            },
          ],
        ];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  const previous = {};
  for (const [name, value] of Object.entries(env)) {
    previous[name] = process.env[name];
    process.env[name] = value;
  }

  const historyStub = {
    startReminder: async (details) => {
      calls.started.push(details);
      return 42;
    },
    finishReminder: async (id, status, details) => {
      if (id) calls.finished.push({ id, status, ...details });
      return true;
    },
    createCallbackData: (id) => `balnex-reminder:${id}`,
    applyWhatsAppStatuses: async () => 0,
    ...history,
  };

  // The routes use these shared senders, so test them together.
  const senderStubs = {
    "../config/db": pool,
    "../middleware/platformFeatureDispatch": async () => async () => {},
    "./reminderHistoryService": historyStub,
    "./whatsappTemplateService": {
      cleanText: String,
      renderTemplate: (values) => values.join(" "),
      requireReadyTemplate: async () => {
        if (templateError) throw templateError;
        return { kind: "TEXT", name: "payment_reminder", language: "en" };
      },
      findReadyPdfTemplate: async () =>
        pdf && { kind: "PDF", name: "payment_reminder_pdf", language: "en" },
    },
    "./emailService": stubs["../services/emailService"] || {},
  };

  const whatsappSenderStubs = {
    ...senderStubs,
    "./whatsappMedia": {
      uploadMessagePdf: async (details) => {
        calls.uploads.push(details);
        if (pdf?.uploadError) throw pdf.uploadError;
        return "media_1";
      },
    },
    "./invoicePdfService": {
      createInvoicePdf: async () => Buffer.from("%PDF-test"),
    },
    "./invoicePdfData": {
      loadInvoiceForPdf: async () => ({
        invoice: { invoice_number: "BLX7-0001" },
        items: [],
      }),
      pdfFileName: () => "invoice-BLX7-0001.pdf",
    },
  };

  const router = proxyquire(`../src/routes/${route}`, {
    "../config/db": pool,
    "../middleware/authMiddleware": { requireAuth },
    "../middleware/requirePlatformFeature": () => (req, res, next) => next(),
    "../middleware/platformFeatureDispatch": async () => async () => {},
    "../services/reminderHistoryService": historyStub,
    "../services/automaticReminderService": {},
    "../services/whatsappConnectionService": {
      applyAccountUpdates: async () => {},
    },
    "../services/whatsappTemplateService": {
      TEMPLATE_BODY: "",
      applyTemplateUpdates: async () => {},
    },
    "../services/emailReminderService": proxyquire(
      "../src/services/emailReminderService",
      senderStubs,
    ),
    "../services/whatsappReminderService": proxyquire(
      "../src/services/whatsappReminderService",
      whatsappSenderStubs,
    ),
    ...stubs,
  });

  const app = express();
  app.use(
    express.json({
      verify: (req, res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use("/", router);

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));

  t.after(() => {
    server.close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  return { url: `http://127.0.0.1:${server.address().port}`, calls };
}

const whatsappEnv = {
  WHATSAPP_TEMPLATE_NAME: "payment_reminder",
  WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY.toString("base64"),
  META_APP_SECRET: APP_SECRET,
};

// Replace calls to Meta, but let the tests reach their own local server.
function fakeMeta(t, reply) {
  const realFetch = global.fetch;
  const sent = [];

  global.fetch = async (url, options) => {
    if (String(url).startsWith("http://127.0.0.1")) {
      return realFetch(url, options);
    }
    sent.push(JSON.parse(options.body));
    return reply();
  };
  t.after(() => {
    global.fetch = realFetch;
  });

  return sent;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status });

test("a sent WhatsApp reminder is saved and can be tracked", async (t) => {
  const { url, calls } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
  });
  const sent = fakeMeta(t, () => json({ messages: [{ id: "wamid.1" }] }));

  const response = await fetch(`${url}/remind/5`, { method: "POST" });

  assert.equal(response.status, 201);
  assert.equal((await response.json()).data.log_id, 42);
  assert.equal(sent[0].biz_opaque_callback_data, "balnex-reminder:42");

  // Each shop sends in its own name, with the invoice's due date.
  assert.deepEqual(
    sent[0].template.components[0].parameters.map((p) => p.text),
    ["Test Customer", "Test Shop", "BLX7-0001", "₹400.00", "15 Nov 2026"],
  );
  assert.deepEqual(calls.started[0], {
    businessId: 7,
    invoiceId: 5,
    channel: "WHATSAPP",
    recipient: "919999999999",
    outstandingAmount: 400,
    providerAccountId: "phone_1",
    userId: 9,
    schedule: null,
  });
  assert.deepEqual(calls.finished, [
    { id: 42, status: "SENT", providerMessageId: "wamid.1" },
  ]);
});

test("an approved PDF template sends the invoice PDF with the reminder", async (t) => {
  const { url, calls } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
    pdf: {},
  });
  const sent = fakeMeta(t, () => json({ messages: [{ id: "wamid.2" }] }));

  const response = await fetch(`${url}/remind/5`, { method: "POST" });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.data.pdf_attached, true);
  assert.equal(calls.uploads[0].phoneNumberId, "phone_1");
  assert.equal(calls.uploads[0].fileName, "invoice-BLX7-0001.pdf");
  assert.equal(sent[0].template.name, "payment_reminder_pdf");
  assert.deepEqual(sent[0].template.components[0], {
    type: "header",
    parameters: [
      {
        type: "document",
        document: { id: "media_1", filename: "invoice-BLX7-0001.pdf" },
      },
    ],
  });
  assert.equal(sent[0].template.components[1].type, "body");
});

test("a PDF that can't be uploaded still sends the text reminder", async (t) => {
  const { url, calls } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
    pdf: { uploadError: new Error("Upload failed") },
  });
  const sent = fakeMeta(t, () => json({ messages: [{ id: "wamid.3" }] }));

  const response = await fetch(`${url}/remind/5`, { method: "POST" });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.data.pdf_attached, false);
  assert.equal(calls.uploads.length, 1);
  assert.equal(sent[0].template.name, "payment_reminder");
  assert.deepEqual(
    sent[0].template.components.map((component) => component.type),
    ["body"],
  );
  assert.equal(calls.refunds, 0);
});

test("WhatsApp rejections, server errors and timeouts are told apart", async (t) => {
  const { url, calls } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
  });
  let reply;
  fakeMeta(t, () => reply());

  const outcome = async (nextReply) => {
    reply = nextReply;
    calls.finished.length = 0;
    await fetch(`${url}/remind/5`, { method: "POST" });
    return calls.finished[0].status;
  };

  const rejected = () => json({ error: { message: "Rejected" } }, 400);
  const unavailable = () => json({ error: { message: "Unavailable" } }, 500);

  assert.equal(await outcome(rejected), "FAILED");
  assert.equal(await outcome(unavailable), "UNCERTAIN");
  assert.equal(
    await outcome(() => {
      throw new Error("timeout");
    }),
    "UNCERTAIN",
  );

  // Accepted, but the reply could not be read: keep the trial credit used.
  const refundsBefore = calls.refunds;
  assert.equal(
    await outcome(() => new Response("not json", { status: 200 })),
    "UNCERTAIN",
  );
  assert.equal(calls.refunds, refundsBefore);
});

test("a duplicate is blocked before sending and the credit is returned", async (t) => {
  const { url, calls } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
    history: {
      startReminder: async () => {
        throw Object.assign(new Error("Already sent recently."), {
          status: 409,
          code: "REMINDER_RECENTLY_SENT",
          expose: true,
        });
      },
    },
  });
  const sent = fakeMeta(t, () => json({}));

  const response = await fetch(`${url}/remind/5`, { method: "POST" });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.equal(body.code, "REMINDER_RECENTLY_SENT");
  assert.equal(body.message, "Already sent recently.");
  assert.equal(sent.length, 0);
  assert.equal(calls.refunds, 1);
});

test("the WhatsApp webhook checks signatures and retries failures", async (t) => {
  let received = 0;
  let failure = null;
  const { url } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
    history: {
      applyWhatsAppStatuses: async () => {
        received += 1;
        if (failure) throw failure;
      },
    },
  });

  const send = async (signature) => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [],
    });
    const valid = `sha256=${crypto
      .createHmac("sha256", APP_SECRET)
      .update(body)
      .digest("hex")}`;
    const response = await fetch(`${url}/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Hub-Signature-256": signature || valid,
      },
      body,
    });
    await response.text();
    return response.status;
  };

  assert.equal(await send("sha256=wrong"), 401);
  assert.equal(received, 0);
  assert.equal(await send(), 200);

  failure = new Error("Database unavailable");
  assert.equal(await send(), 500);

  // Retrying cannot help until the migration has been run.
  failure = Object.assign(new Error("No table"), { code: "ER_NO_SUCH_TABLE" });
  assert.equal(await send(), 200);
});

test("email outcomes are saved", async (t) => {
  let sendEmail;
  const { url, calls } = await startApp(t, {
    route: "emailRoutes",
    stubs: {
      "../services/emailService": { sendInvoiceEmail: () => sendEmail() },
    },
  });

  const outcome = async (nextSend) => {
    sendEmail = nextSend;
    calls.finished.length = 0;
    const response = await fetch(`${url}/remind/5`, { method: "POST" });
    await response.text();
    return [response.status, calls.finished[0].status];
  };

  assert.deepEqual(await outcome(async () => ({ messageId: "<1@test>" })), [
    200,
    "SENT",
  ]);
  assert.equal(calls.finished[0].providerMessageId, "<1@test>");
  assert.equal(calls.started[0].channel, "EMAIL");
  assert.equal(calls.started[0].recipient, "customer@example.test");

  assert.deepEqual(
    await outcome(async () => {
      throw Object.assign(new Error("Rejected"), { responseCode: 550 });
    }),
    [500, "FAILED"],
  );
  assert.deepEqual(
    await outcome(async () => {
      throw Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" });
    }),
    [500, "UNCERTAIN"],
  );
});

test("history is limited to the signed-in business", async (t) => {
  const requests = [];
  const { url } = await startApp(t, {
    route: "reminderRoutes",
    history: {
      listReminders: async (options) => {
        requests.push(options);
        return { rows: [], total: 21 };
      },
    },
  });

  const response = await fetch(`${url}/?businessId=99&channel=EMAIL&page=2`);

  assert.equal(response.status, 200);
  assert.equal((await response.json()).pagination.totalPages, 2);
  assert.deepEqual(requests, [
    { businessId: 7, channel: "EMAIL", page: 2, limit: 20 },
  ]);

  const invalid = await fetch(`${url}/?channel=SMS`);
  await invalid.text();
  assert.equal(invalid.status, 400);
});

test("a template that isn't ready stops the send and uses no credit", async (t) => {
  const { url, calls } = await startApp(t, {
    route: "whatsappRoutes",
    env: whatsappEnv,
    templateError: Object.assign(new Error("Not ready."), {
      status: 409,
      code: "WHATSAPP_TEMPLATE_NOT_READY",
      expose: true,
    }),
  });
  const sent = fakeMeta(t, () => json({}));

  const response = await fetch(`${url}/remind/5`, { method: "POST" });

  assert.equal(response.status, 409);
  assert.equal((await response.json()).message, "Not ready.");
  assert.equal(sent.length, 0);
  assert.equal(calls.started.length, 0);
  assert.equal(calls.refunds, 0);
});

test("due dates read the same whichever way MySQL returns them", () => {
  const { formatDueDate } = proxyquire(
    "../src/services/whatsappReminderService",
    {
      "../config/db": {},
      "../middleware/platformFeatureDispatch": async () => async () => {},
      "./reminderHistoryService": {},
      "./whatsappTemplateService": {},
      "./whatsappMedia": {},
      "./invoicePdfService": {},
      "./invoicePdfData": {},
    },
  );

  assert.equal(formatDueDate("2027-01-15"), "15 Jan 2027");
  assert.equal(formatDueDate(new Date(2027, 0, 5)), "5 Jan 2027");
  assert.equal(formatDueDate(null), null);
  assert.equal(formatDueDate("not a date"), null);
});
