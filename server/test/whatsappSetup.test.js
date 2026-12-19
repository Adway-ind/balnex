// Run from the server folder with: node --test test/whatsappSetup.test.js
// These tests never contact Meta or a real database.
const test = require("node:test");
const assert = require("node:assert/strict");
const proxyquire = require("proxyquire").noCallThru();

const db = { "../config/db": {} };
const template = proxyquire("../src/services/whatsappTemplateService", db);
const connection = proxyquire("../src/services/whatsappConnectionService", {
  ...db,
  "./whatsappTemplateService": {},
});
const { isWhatsAppTestShop } = require("../src/config/whatsappAccess");

function setTestShops(t, value) {
  const previous = process.env.WHATSAPP_TEST_BUSINESS_IDS;
  process.env.WHATSAPP_TEST_BUSINESS_IDS = value;
  t.after(() => {
    if (previous === undefined) delete process.env.WHATSAPP_TEST_BUSINESS_IDS;
    else process.env.WHATSAPP_TEST_BUSINESS_IDS = previous;
  });
}

const approved = (changes = {}) => ({
  status: "APPROVED",
  category: "UTILITY",
  parameter_format: "POSITIONAL",
  components: [{ type: "BODY", text: template.TEMPLATE_BODY }],
  ...changes,
});

test("only the exact approved Utility message can be used", () => {
  const state = (changes) => template.getTemplateState(approved(changes));
  const body = (text) => ({ components: [{ type: "BODY", text }] });

  assert.equal(state(), "APPROVED");
  assert.equal(state({ status: "PENDING" }), "PENDING");
  assert.equal(state({ status: "PAUSED" }), "PAUSED");
  assert.equal(state({ status: undefined }), "NEEDS_CHECK");
  assert.equal(state({ category: "MARKETING" }), "WRONG_CATEGORY");
  assert.equal(state({ category: undefined }), "WRONG_CATEGORY");

  // Swapped variables would put the wrong details in the message.
  assert.equal(
    state(
      body(
        template.TEMPLATE_BODY.replace("{{2}}", "{{x}}")
          .replace("{{3}}", "{{2}}")
          .replace("{{x}}", "{{3}}"),
      ),
    ),
    "CONTENT_MISMATCH",
  );
  assert.equal(state(body("Buy now {{1}}")), "CONTENT_MISMATCH");
  assert.equal(state({ components: undefined }), "CONTENT_MISMATCH");
  assert.equal(state({ parameter_format: "NAMED" }), "CONTENT_MISMATCH");
  assert.equal(
    state({
      components: [
        ...approved().components,
        { type: "BUTTONS", buttons: [{ type: "URL" }] },
      ],
    }),
    "CONTENT_MISMATCH",
  );
});

test("the PDF template needs a document header before the exact body", () => {
  const header = { type: "HEADER", format: "DOCUMENT" };
  const body = { type: "BODY", text: template.PDF_TEMPLATE_BODY };
  const state = (components) =>
    template.getTemplateState(approved({ components }), "PDF");

  assert.equal(state([header, body]), "APPROVED");
  assert.equal(state([body]), "CONTENT_MISMATCH");
  assert.equal(state([{ ...header, format: "IMAGE" }, body]), "CONTENT_MISMATCH");
  assert.equal(state([body, header]), "CONTENT_MISMATCH");
  assert.equal(
    state([header, { type: "BODY", text: template.TEMPLATE_BODY }]),
    "CONTENT_MISMATCH",
  );

  // The text template must not accept a PDF header, or the other way round.
  assert.equal(
    template.getTemplateState(approved({ components: [header, body] })),
    "CONTENT_MISMATCH",
  );
});

test("the PDF message tells the customer the invoice is attached", () => {
  const text = template.renderTemplate(
    ["Asha", "Sri Lakshmi Textiles", "INV-1", "₹5.00", "15 Jan 2027"],
    "PDF",
  );

  assert.match(
    text,
    /^Hello Asha, .* from Sri Lakshmi Textiles for invoice INV-1\. The balance due is ₹5\.00, due on 15 Jan 2027\. The invoice is attached\./,
  );
});

test("message details stay in the right order", () => {
  const text = template.renderTemplate([
    "Asha $&",
    "Shop $1",
    "INV-1",
    "₹500.00",
    "15 Jan 2027",
  ]);

  assert.match(
    text,
    /^Hello Asha \$&, .* from Shop \$1 for invoice INV-1\. The balance due is ₹500\.00, due on 15 Jan 2027\. /,
  );
  assert.equal(template.cleanText("  Asha\n\t  Textiles "), "Asha Textiles");
});

test("Balnex never guesses which number to use", () => {
  const phones = [{ id: "11111" }, { id: "22222" }];

  assert.equal(connection.choosePhone(phones, "22222").id, "22222");
  assert.equal(connection.choosePhone([phones[0]], "").id, "11111");
  assert.throws(() => connection.choosePhone(phones, ""), {
    code: "PHONE_NUMBER_UNCLEAR",
  });
  assert.throws(() => connection.choosePhone([], ""), {
    code: "PHONE_NUMBER_MISSING",
  });
  assert.throws(() => connection.choosePhone(phones, "33333"), {
    code: "PHONE_NUMBER_NOT_IN_WABA",
  });
});

test("only numbers that can send are accepted", () => {
  const method = connection.getConnectionMethod;
  const cloud = { platform_type: "CLOUD_API" };

  assert.equal(method({ ...cloud, is_on_biz_app: true }), "COEXISTENCE");
  assert.equal(method({ ...cloud, status: "CONNECTED" }), "CLOUD_API");
  assert.equal(method({ ...cloud, status: "PENDING" }), null);
  assert.equal(method({ is_on_biz_app: true, status: "CONNECTED" }), null);
  assert.equal(method({}), null);
});

test("only exact IDs on the list are test shops", (t) => {
  setTestShops(t, " 12, 34 ,x,0,05,-1, ");

  assert.equal(isWhatsAppTestShop(12), true);
  assert.equal(isWhatsAppTestShop("34"), true);
  for (const id of [1, 2, 123, 0, 5, "05", -1, "x", "", null, undefined]) {
    assert.equal(isWhatsAppTestShop(id), false, String(id));
  }

  delete process.env.WHATSAPP_TEST_BUSINESS_IDS;
  assert.equal(isWhatsAppTestShop(12), false);
});

test("test shops can use WhatsApp, but no other switched-off service", async (t) => {
  setTestShops(t, "7");

  // Every platform switch is off.
  const off = {
    "../config/db": {
      execute: async () => [[{ is_enabled: 0 }]],
      getConnection: async () => ({
        beginTransaction: async () => {},
        execute: async () => [[{ is_enabled: 0 }]],
        rollback: async () => {},
        release: () => {},
      }),
    },
  };
  const requireFeature = proxyquire(
    "../src/middleware/requirePlatformFeature",
    off,
  );
  const dispatch = proxyquire(
    "../src/middleware/platformFeatureDispatch",
    off,
  );

  const allowed = async (key, user) => {
    let passed = false;
    const res = { status: () => res, json: () => res };
    await requireFeature(key)({ user }, res, () => {
      passed = true;
    });
    return passed;
  };

  assert.equal(await allowed("WHATSAPP", { businessId: 7 }), true);
  assert.equal(await allowed("WHATSAPP", { businessId: 8 }), false);
  assert.equal(await allowed("WHATSAPP", undefined), false);
  assert.equal(await allowed("EMAIL", { businessId: 7 }), false);

  await (await dispatch("WHATSAPP", { businessId: 7 }))();
  for (const [key, options] of [
    ["WHATSAPP", { businessId: 8 }],
    ["WHATSAPP", undefined],
    ["EMAIL", { businessId: 7 }],
  ]) {
    await assert.rejects(dispatch(key, options), {
      code: "PLATFORM_FEATURE_DISABLED",
    });
  }
});
