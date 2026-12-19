// Run from the server folder with: node --test test/invoiceGst.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();
const {
  calculateInvoiceTotals,
} = require("../src/services/gst/invoiceTotals");

const paise = (rupees) => Math.round(rupees * 100);

const taxed = (unitPrice, taxRate, quantity = 1) => ({
  quantity,
  unitPrice,
  taxRate,
  taxTreatment: "TAXABLE",
});

const calculate = (lines, taxType = "INTRA_STATE", discount = 0) =>
  calculateInvoiceTotals({ lines, discount, taxType });

// Random numbers that are the same in every run.
function createRandom(seed) {
  let state = seed;
  return (max) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state % max;
  };
}

test("CGST and SGST are each half of the GST before rounding", () => {
  for (const [price, rate, half] of [
    [100, 18, 9],
    // GST is 2.135, so each half is 1.0675.
    [42.7, 5, 1.07],
    // GST is 5.01, so each half is exactly 2.505 and is rounded up.
    [100.2, 5, 2.51],
    // GST is 5.005. Rounding it to 5.01 before halving would give 2.51.
    [100.1, 5, 2.5],
    [0.01, 18, 0],
    [1, 0.25, 0],
    [9999999999.99, 18, 900000000],
  ]) {
    const { lines, ...totals } = calculate([taxed(price, rate)]);

    assert.equal(lines[0].cgstAmount, half, `${price} at ${rate}%`);
    assert.equal(lines[0].sgstAmount, half);
    assert.equal(lines[0].igstAmount, 0);
    assert.equal(paise(lines[0].tax), 2 * paise(half));
    assert.equal(paise(totals.taxTotal), 2 * paise(half));
  }
});

test("every line up to 2,000 rupees has equal halves, within 1 paisa", () => {
  for (const rate of [0.25, 3, 5, 12, 18, 28, 40]) {
    const lines = [];
    for (let price = 1; price <= 200000; price += 1) {
      lines.push(taxed(price / 100, rate));
    }

    calculate(lines).lines.forEach((line, index) => {
      // In hundredths of a paisa, so that the exact GST is a whole number.
      const exact = (index + 1) * (rate * 100);
      const difference = Math.abs(paise(line.tax) * 10000 - exact);

      if (line.cgstAmount !== line.sgstAmount || difference > 10000) {
        assert.fail(`${(index + 1) / 100} at ${rate}%: ${JSON.stringify(line)}`);
      }
    });
  }
});

test("IGST is rounded once, with an exact half rounded up", () => {
  for (const [price, rate, igst] of [
    [42.7, 5, 2.14],
    [100.5, 5, 5.03],
    [100.2, 5, 5.01],
    [100, 18, 18],
  ]) {
    const { lines, taxTotal } = calculate([taxed(price, rate)], "INTER_STATE");

    assert.equal(lines[0].igstAmount, igst);
    assert.equal(lines[0].cgstAmount + lines[0].sgstAmount, 0);
    assert.equal(taxTotal, igst);
  }
});

test("each line can add up to 1 paisa, so several lines can add more", () => {
  // Every line must have equal halves, so the differences can add up.
  const { cgstTotal, sgstTotal, taxTotal } = calculate(
    Array(5).fill(taxed(100.2, 5)),
  );

  assert.equal(cgstTotal, 12.55);
  assert.equal(sgstTotal, 12.55);
  // The exact GST is 25.05.
  assert.equal(taxTotal, 25.1);
});

test("quantity times price is exact", () => {
  for (const [quantity, price, gross] of [
    [0.15, 0.1, 0.02],
    [1.15, 1.1, 1.27],
    [0.35, 0.1, 0.04],
    [2.5, 33.33, 83.33],
    // Items sold by weight or length have 3 decimal places.
    [0.125, 80, 10],
    [2.375, 33.33, 79.16],
    [0.005, 3, 0.02],
    [1.333, 0.01, 0.01],
    [0.001, 0.01, 0],
  ]) {
    assert.equal(
      calculate([taxed(price, 0, quantity)]).lines[0].gross,
      gross,
      `${quantity} x ${price}`,
    );
  }
});

test("untaxed lines never have GST and aren't in the taxable value", () => {
  const { lines, ...totals } = calculate(
    [
      taxed(100, 18),
      { quantity: 1, unitPrice: 50, taxRate: 0, taxTreatment: "EXEMPT" },
      // Even if a rate is sent by mistake.
      { quantity: 1, unitPrice: 50, taxRate: 18, taxTreatment: "NIL_RATED" },
    ],
    "INTRA_STATE",
    20,
  );

  assert.deepEqual(
    lines.map((line) => line.tax),
    [16.2, 0, 0],
  );
  assert.equal(totals.taxableValue, 90);
  assert.equal(totals.afterDiscount, 180);
  assert.equal(totals.total, 196.2);

  // Invoices without GST.
  assert.equal(calculate([taxed(100, 18)], "NONE").taxTotal, 0);
  assert.equal(calculate([taxed(100, 18)], null).taxTotal, 0);
});

test("a free last line can't make the taxable amount negative", () => {
  // Rounding each share on its own gives 0.02 + 0.02 + 0.02 for a 0.05
  // discount. That used to leave -0.01 for the free line.
  const { lines } = calculate(
    [taxed(1, 18), taxed(1, 18), taxed(1, 18), taxed(0, 18)],
    "INTRA_STATE",
    0.05,
  );

  assert.deepEqual(
    lines.map((line) => line.invoiceLineDiscount),
    [0.02, 0.01, 0.02, 0],
  );
  assert.equal(lines[3].taxable, 0);
});

test("a discount can't be below zero or more than the subtotal", () => {
  assert.equal(calculate([taxed(10, 18)], "INTRA_STATE", 10).total, 0);

  for (const discount of [10.01, -0.01]) {
    assert.throws(
      () => calculate([taxed(10, 18)], "INTRA_STATE", discount),
      /discount cannot exceed/,
    );
  }
});

test("random invoices always add up", () => {
  const random = createRandom(20261201);
  const rates = [0.25, 3, 5, 12, 18, 28, 40];

  for (let run = 0; run < 5000; run += 1) {
    const input = Array.from({ length: 1 + random(12) }, () => ({
      quantity: random(5000) / 100,
      unitPrice: random(run % 2 ? 500 : 5000000) / 100,
      taxRate: rates[random(rates.length)],
      taxTreatment: random(5) ? "TAXABLE" : "EXEMPT",
    }));
    const { subtotal } = calculate(input);
    const discount = random(paise(subtotal) + 1) / 100;

    for (const taxType of ["INTRA_STATE", "INTER_STATE"]) {
      const { lines, ...totals } = calculate(input, taxType, discount);
      const sum = (key) =>
        lines.reduce((total, line) => total + paise(line[key]), 0);

      assert.equal(sum("gross"), paise(totals.subtotal));
      assert.equal(sum("invoiceLineDiscount"), paise(discount));
      assert.equal(sum("cgstAmount"), paise(totals.cgstTotal));
      assert.equal(sum("sgstAmount"), paise(totals.sgstTotal));
      assert.equal(sum("igstAmount"), paise(totals.igstTotal));
      assert.equal(sum("tax"), paise(totals.taxTotal));
      assert.equal(sum("lineTotal"), paise(totals.total));
      assert.equal(totals.cgstTotal, totals.sgstTotal);
      assert.equal(
        paise(totals.total),
        paise(subtotal) - paise(discount) + paise(totals.taxTotal),
      );

      for (const line of lines) {
        assert.equal(line.cgstAmount, line.sgstAmount);
        assert.ok(line.invoiceLineDiscount >= 0 && line.taxable >= 0);
        assert.equal(
          paise(line.tax),
          paise(line.cgstAmount) +
            paise(line.sgstAmount) +
            paise(line.igstAmount),
        );
      }
    }
  }
});

// The API tests use a shop in Tamil Nadu (33).

const PRODUCTS = {
  1: { id: 1, supply_type: "GOODS", gst_rate: 5, is_active: 1 },
  2: { id: 2, supply_type: "GOODS", gst_rate: 18, is_active: 1 },
};
const SERVICES = {
  5: { id: 5, supply_type: "SERVICE", service_category: "GENERAL" },
  6: { id: 6, supply_type: null, service_category: null },
};
const CUSTOMERS = {
  1: { id: 1, state_code: "33", billing_address: "Chennai" },
  2: { id: 2, state_code: "29", billing_address: "Bengaluru" },
  3: { id: 3, state_code: null },
  4: { id: 4, state_code: "33", gstin: "33X", gst_verification_status: "NO" },
};

const pick = (rows, ids) => ids.map((id) => rows[id]).filter(Boolean);

/**
 * Return the values saved by an INSERT, by column name. Columns with a fixed
 * value, such as 'UNPAID' or NOW(), are left out.
 */
function readInsert(sql, params) {
  const [, columns, values] = sql.match(/\(([^)]*)\)\s*VALUES\s*\(([\s\S]*)\)/);
  const names = columns.split(",").map((name) => name.trim());
  const marks = values.split(",").map((value) => value.trim());
  const saved = {};
  let next = 0;

  assert.equal(names.length, marks.length);
  names.forEach((name, index) => {
    if (marks[index] === "?") saved[name] = params[next++];
  });
  assert.equal(next, params.length);

  return saved;
}

async function startApi(t) {
  const db = { invoices: [], items: [], writes: 0 };

  const execute = async (sql, params) => {
    if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) db.writes += 1;

    // Migration 024 hasn't run here: bills must still work.
    if (sql.includes("customer_advances")) {
      throw Object.assign(new Error("No table"), { code: "ER_NO_SUCH_TABLE" });
    }
    if (sql.includes("INSERT IGNORE INTO business_settings")) return [{}];
    if (
      sql.includes("JOIN businesses b") ||
      sql.includes("FROM businesses b")
    ) {
      return [
        [
          {
            gst_registration_type: "REGULAR",
            gst_verification_status: "VERIFIED",
            gstin: "33AAAAA0000A1Z5",
            default_due_days: 7,
            default_tax_rate: 18,
            business_state_code: "33",
          },
        ],
      ];
    }
    if (sql.includes("FROM business_subscriptions")) {
      return [
        [
          {
            id: 1,
            status: "ACTIVE",
            current_period_ends_at: new Date(Date.now() + 86400000),
            monthly_invoice_limit: null,
          },
        ],
      ];
    }
    if (sql.includes("COUNT(*) AS invoice_count")) {
      return [[{ invoice_count: 0 }]];
    }
    // Only this shop's own records can be found.
    const isShop = params.includes(7);
    if (sql.includes("FROM customers")) {
      return [isShop ? pick(CUSTOMERS, [params[0]]) : []];
    }
    if (sql.includes("FROM products")) {
      return [isShop ? pick(PRODUCTS, params.slice(1)) : []];
    }
    if (sql.includes("FROM services")) {
      return [
        isShop ? pick(SERVICES, params.filter((id) => id !== 7)) : [],
      ];
    }
    if (sql.includes("FROM stock_balances")) {
      return [
        params
          .slice(1)
          .map((id) => ({ product_id: id, quantity: 1000, average_cost: 1 })),
      ];
    }
    if (sql.includes("invoice_prefix,")) {
      return [[{ invoice_prefix: "TEST", next_invoice_number: 1 }]];
    }
    if (sql.includes("INSERT INTO invoice_items")) {
      db.items.push(readInsert(sql, params));
      return [{ insertId: db.items.length }];
    }
    if (sql.includes("INSERT INTO invoices")) {
      db.invoices.push(readInsert(sql, params));
      return [{ insertId: 1 }];
    }
    if (/^\s*(INSERT|UPDATE)/.test(sql)) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected query: ${sql}`);
  };

  const pool = {
    execute,
    getConnection: async () => ({
      execute,
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    }),
  };
  const pass = (req, res, next) => {
    req.user = { businessId: Number(req.get("x-shop") || 7), userId: 5 };
    next();
  };
  const router = proxyquire("../src/routes/invoiceRoutes", {
    "../config/db": pool,
    "../middleware/authMiddleware": { requireAuth: pass },
    "../middleware/subscriptionMiddleware": { requireActiveSubscription: pass },
    "../services/pendingBalanceService": { getPendingBalance: async () => null },
    "../services/gst/invoicePreview": proxyquire(
      "../src/services/gst/invoicePreview",
      { "../../config/db": pool },
    ),
    "../middleware/requestKey": {
      protectRequest: () => pass,
      claimRequest: async () => {},
      saveReply: async () => {},
      commitRequest: (connection) => connection.commit(),
      replyIfSaved: async () => false,
    },
  });

  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());

  const post = async (path, body, headers = {}) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      },
    );
    return { status: response.status, body: await response.json() };
  };

  return { db, post };
}

const product = (id, quantity, price, treatment = "TAXABLE") => ({
  product_id: id,
  description: `Product ${id}`,
  quantity,
  unit_price: price,
  tax_treatment: treatment,
  // The product's saved rate must be used instead.
  tax_rate: 99,
});

const service = (quantity, price, rate = 18, id = 5) => ({
  service_id: id,
  description: `Service ${id}`,
  quantity,
  unit_price: price,
  tax_treatment: rate ? "TAXABLE" : "EXEMPT",
  tax_rate: rate,
});

const invoice = (change) => ({
  customer_id: 1,
  invoice_date: "2026-12-01",
  invoice_type: "GST_TAX_INVOICE",
  discount_value: 0,
  ...change,
});

test("the preview matches the saved invoice exactly", async (t) => {
  for (const [name, request, taxType] of [
    [
      "services in the same state",
      { items: [service(1, 100.2, 5), service(1, 42.7, 5)] },
      "INTRA_STATE",
    ],
    [
      "services in another state",
      { customer_id: 2, items: [service(1.15, 1.1), service(1, 42.7, 5)] },
      "INTER_STATE",
    ],
    [
      "goods delivered to another state",
      { delivery_state_code: "29", items: [product(1, 1, 42.7)] },
      "INTER_STATE",
    ],
    [
      "goods, services and an exempt item, with a discount",
      {
        delivery_state_code: "33",
        discount_value: 7.77,
        items: [
          product(1, 2.5, 33.33),
          product(2, 3, 19.99),
          service(1, 100.1, 5),
          service(1, 12.34, 0),
        ],
      },
      "INTRA_STATE",
    ],
    [
      "a free last item",
      {
        discount_value: 0.05,
        items: [service(1, 1), service(1, 1), service(1, 1), service(1, 0)],
      },
      "INTRA_STATE",
    ],
    [
      "a non-GST invoice",
      {
        invoice_type: "NON_GST_INVOICE",
        discount_value: 1.11,
        items: [
          {
            description: "Typed item",
            quantity: 1.15,
            unit_price: 10.1,
            tax_treatment: "NON_GST",
            tax_rate: 0,
          },
          product(1, 2, 9.99, "NON_GST"),
        ],
      },
      "NONE",
    ],
  ]) {
    await t.test(name, async (t2) => {
      const { db, post } = await startApi(t2);
      const body = invoice(request);

      const preview = await post("/preview", body);
      assert.equal(preview.status, 200);
      assert.equal(db.writes, 0, "the preview must not save anything");

      const saved = await post("/", body);
      assert.equal(saved.status, 201, saved.body.message);

      const shown = preview.body.data;
      const [row] = db.invoices;
      const sum = (key) =>
        db.items.reduce((total, item) => total + paise(item[key]), 0);

      assert.equal(shown.message, "");
      assert.equal(shown.tax_type, taxType);
      assert.equal(row.tax_type, taxType);
      assert.equal(row.gst_calculation_version, "1.1");

      for (const [key, column] of [
        ["total", "total_amount"],
        ["subtotal", "subtotal_amount"],
        ["discount", "discount_amount"],
        ["tax_total", "tax_total"],
        ["cgst_total", "cgst_total"],
        ["sgst_total", "sgst_total"],
        ["igst_total", "igst_total"],
      ]) {
        assert.equal(shown[key].toFixed(2), row[column], key);
      }

      assert.equal(sum("line_total"), paise(shown.total));
      assert.equal(sum("invoice_discount_amount"), paise(shown.discount));
      db.items.forEach((item, index) => {
        assert.equal(item.cgst_amount, item.sgst_amount);
        assert.equal(
          paise(item.taxable_amount) + paise(item.invoice_discount_amount),
          paise(shown.line_amounts[index]),
        );
      });

      const reply = saved.body.data;
      assert.equal(Number(reply.total_amount), shown.total);
      assert.equal(reply.tax_total, shown.tax_total);
    });
  }
});

test("the preview doesn't guess GST that isn't known", async (t) => {
  const { post } = await startApi(t);

  for (const [request, message] of [
    [{ customer_id: null, items: [service(1, 100)] }, /Choose a customer/],
    // Another shop's customer, or one that doesn't exist.
    [{ customer_id: 99, items: [service(1, 100)] }, /Choose a customer/],
    [{ customer_id: 3, items: [service(1, 100)] }, /Customer state/],
    [{ customer_id: 4, items: [service(1, 100)] }, /GSTIN is not verified/],
    [{ items: [product(1, 1, 100)] }, /Delivery state/],
    [
      { delivery_state_code: "29", items: [product(1, 1, 50), service(1, 50)] },
      /different GST states/,
    ],
    [{ items: [service(1, 100, 18, 6)] }, /saved service/],
    [{ items: [service(1, 100, 18, 99)] }, /saved service/],
    [
      { items: [{ ...service(1, 100), tax_treatment: "" }] },
      /Choose a tax type/,
    ],
    [{ items: [{ ...service(1, 100), tax_rate: 0 }] }, /GST rate/],
    [{ items: [{ ...service(1, 100), tax_rate: 101 }] }, /GST rate/],
  ]) {
    const { status, body } = await post("/preview", invoice(request));

    assert.equal(status, 200);
    assert.match(body.data.message, message);
    for (const key of [
      "tax_type",
      "tax_total",
      "cgst_total",
      "sgst_total",
      "igst_total",
      "total",
    ]) {
      assert.equal(body.data[key], null, key);
    }
    // These don't depend on the type of GST.
    assert.equal(body.data.subtotal, 100);
  }
});

test("unfinished items and discounts don't break the preview", async (t) => {
  const { post } = await startApi(t);
  const preview = async (change) =>
    (await post("/preview", invoice(change))).body.data;

  const unfinished = await preview({
    items: [
      service(1, 100),
      { tax_treatment: "" },
      null,
      [],
      "text",
      { ...service(1, 100), quantity: null },
      { ...service(1, 100), quantity: 1.2345 },
      { ...service(1, 100), unit_price: -5 },
      { ...service(1, 100), unit_price: "1e9" },
    ],
  });
  assert.equal(unfinished.total, 118);
  assert.deepEqual(unfinished.line_amounts, [100, ...Array(8).fill(null)]);

  const empty = await preview({ customer_id: null, items: [] });
  assert.equal(empty.total, 0);
  assert.equal(empty.message, "");

  // The form tells the user to fix a discount that's too large.
  const large = await preview({ discount_value: 500, items: [service(1, 100)] });
  assert.equal(large.subtotal, 100);
  assert.equal(large.total, 0);

  for (const discount of [-5, 1.234, "abc", null]) {
    const ignored = await preview({
      discount_value: discount,
      items: [service(1, 100)],
    });
    assert.equal(ignored.total, 118);
  }

  for (const items of [undefined, null, {}, "text"]) {
    assert.equal((await post("/preview", invoice({ items }))).status, 400);
  }
});

test("a shop can't use another shop's products or services", async (t) => {
  const { post } = await startApi(t);

  for (const item of [product(1, 1, 100), service(1, 100)]) {
    const { body } = await post(
      "/preview",
      invoice({ delivery_state_code: "33", items: [item] }),
      { "x-shop": "8" },
    );

    assert.equal(body.data.total, null);
    assert.notEqual(body.data.message, "");
  }
});

test("an invoice is only saved if its total is the one shown", async (t) => {
  t.mock.method(console, "error", () => {});
  const { db, post } = await startApi(t);
  // The total is 105.22: 100.20 plus 2.51 CGST and 2.51 SGST.
  const body = invoice({ items: [service(1, 100.2, 5)] });

  for (const expected of [105.21, 105.23, 0, "abc"]) {
    const { status, body: reply } = await post("/", {
      ...body,
      expected_total: expected,
    });

    assert.equal(status, 400);
    assert.match(reply.message, /total has changed to ₹105\.22/);
  }
  assert.deepEqual([db.invoices, db.items], [[], []]);

  // Older apps don't send the total.
  for (const change of [{ expected_total: 105.22 }, {}]) {
    assert.equal((await post("/", { ...body, ...change })).status, 201);
  }
  assert.equal(db.invoices.length, 2);
});
