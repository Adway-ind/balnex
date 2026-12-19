// Run from the server folder with: node --test test/invoiceStock.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

/**
 * A fake database for a shop that isn't registered for GST. `stock` is each
 * product's quantity. The stock values sent to the database aren't rounded, so
 * the tests can check them.
 */
function createDatabase(stock) {
  const db = { stock: { ...stock }, movements: [], items: 0, invoices: 0 };
  let backup = null;

  const execute = async (sql, params) => {
    // Migration 024 hasn't run here: bills must still work.
    if (sql.includes("customer_advances")) {
      throw Object.assign(new Error("No table"), { code: "ER_NO_SUCH_TABLE" });
    }
    if (sql.includes("INSERT IGNORE INTO business_settings")) return [{}];
    if (sql.includes("JOIN businesses b")) {
      return [
        [{ gst_registration_type: "NOT_REGISTERED", default_due_days: 7 }],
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
    if (sql.includes("FROM customers")) return [[{ id: 1, name: "Test" }]];
    if (sql.includes("FROM products")) {
      return [
        params.slice(1).map((id) => ({
          id,
          supply_type: "GOODS",
          gst_rate: 0,
          is_active: 1,
        })),
      ];
    }
    if (sql.includes("FROM stock_balances")) {
      return [
        params.slice(1).map((id) => ({
          product_id: id,
          quantity: db.stock[id],
          average_cost: 10,
        })),
      ];
    }
    if (sql.includes("next_invoice_number\n") || sql.includes("invoice_prefix,")) {
      return [[{ invoice_prefix: "TEST", next_invoice_number: 1 }]];
    }
    if (sql.includes("UPDATE business_settings")) return [{}];
    if (sql.includes("INSERT INTO invoice_items")) {
      db.items += 1;
      return [{ insertId: db.items }];
    }
    if (sql.includes("INSERT INTO invoices")) {
      db.invoices += 1;
      return [{ insertId: 1 }];
    }
    if (sql.includes("UPDATE stock_balances")) {
      db.stock[params.at(-1)] = params[0];
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("INSERT INTO stock_movements")) {
      db.movements.push(params.slice(1, 5));
      return [{ insertId: db.movements.length }];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  const connection = {
    execute,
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
  };

  return { db, pool: { execute, getConnection: async () => connection } };
}

/** Create an invoice. `lines` are [product ID, quantity]. */
async function sell(t, stock, lines) {
  const { db, pool } = createDatabase(stock);
  const pass = (req, res, next) => {
    req.user = { businessId: 7, userId: 5 };
    next();
  };
  const router = proxyquire("../src/routes/invoiceRoutes", {
    "../config/db": pool,
    "../middleware/authMiddleware": { requireAuth: pass },
    "../middleware/subscriptionMiddleware": { requireActiveSubscription: pass },
    "../services/pendingBalanceService": { getPendingBalance: async () => null },
    // This is tested with a fake database, so don't load the real one.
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

  const response = await fetch(`http://127.0.0.1:${server.address().port}/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customer_id: 1,
      invoice_date: "2026-12-01",
      invoice_type: "NON_GST_INVOICE",
      items: lines.map(([productId, quantity]) => ({
        product_id: productId,
        description: `Product ${productId}`,
        quantity,
        unit_price: 100,
        tax_treatment: "NON_GST",
      })),
    }),
  });

  return { status: response.status, body: await response.json(), db };
}

test("lines that use exactly all the stock can be sold", async (t) => {
  for (const [stock, quantities] of [
    [0.3, [0.1, 0.2]],
    [0.8, [0.1, 0.7]],
    [1.1, [0.7, 0.1, 0.3]],
    [1, Array(10).fill(0.1)],
    [4.35, [1.1, 2.2, 1.05]],
    [99999999.99, [99999999.89, 0.1]],
  ]) {
    const { status, body, db } = await sell(
      t,
      { 1: stock },
      quantities.map((quantity) => [1, quantity]),
    );

    assert.equal(status, 201, `${stock}: ${body.message}`);
    // This also fails for -0 or any other amount below zero.
    assert.ok(Object.is(db.stock[1], 0), `${stock} left ${db.stock[1]}`);
  }
});

test("each line's stock history has no extra decimal places", async (t) => {
  const { db } = await sell(t, { 1: 0.3 }, [
    [1, 0.1],
    [1, 0.2],
  ]);

  // Product, quantity, quantity before and quantity after.
  assert.deepEqual(db.movements, [
    [1, 0.1, 0.3, 0.2],
    [1, 0.2, 0.2, 0],
  ]);
});

test("the third decimal place of the stock is kept", async (t) => {
  const { status, db } = await sell(t, { 1: 0.305 }, [
    [1, 0.1],
    [1, 0.2],
  ]);

  assert.equal(status, 201);
  assert.equal(db.stock[1], 0.005);
});

test("selling more than the stock is still refused", async (t) => {
  t.mock.method(console, "error", () => {});

  for (const [stock, quantities] of [
    [0.3, [0.1, 0.21]],
    [0.3, [0.31]],
    // This must not be rounded up to 0.3.
    [0.299, [0.1, 0.2]],
    [0.999, Array(10).fill(0.1)],
    [0, [0.01]],
  ]) {
    const { status, body, db } = await sell(
      t,
      { 1: stock },
      quantities.map((quantity) => [1, quantity]),
    );

    assert.equal(status, 409, `${stock}: ${quantities}`);
    assert.equal(body.code, "INSUFFICIENT_STOCK");
    assert.equal(db.stock[1], stock);
    assert.deepEqual([db.invoices, db.items, db.movements], [0, 0, []]);
  }
});

test("each product's lines are added up separately", async (t) => {
  t.mock.method(console, "error", () => {});
  const lines = [
    [1, 0.1],
    [2, 0.7],
    [1, 0.2],
    [2, 0.1],
  ];

  const sold = await sell(t, { 1: 0.3, 2: 0.8 }, lines);
  assert.equal(sold.status, 201);
  assert.deepEqual(sold.db.stock, { 1: 0, 2: 0 });

  // If one product doesn't have enough, neither is sold.
  const refused = await sell(t, { 1: 0.3, 2: 0.79 }, lines);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.db.stock, { 1: 0.3, 2: 0.79 });
});
