// Run from the server folder with:
//   node --test test/cancelInvoiceStock.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const round = (value, places) => Number(Number(value).toFixed(places));

/**
 * A fake database with one invoice. `sales` are its stock movements, as
 * [product ID, quantity, unit cost]. `stock` is each product's current stock,
 * as [quantity, average cost]. Like the real database, it saves quantities to 3
 * decimal places and costs to 4.
 */
function createDatabase({
  stock,
  sales,
  status = "UNPAID",
  paid = 0,
  advance = 0,
  failAt,
}) {
  const db = {
    status,
    stock: structuredClone(stock),
    movements: [],
    // The customer's advance entries, as [type, rupees].
    advances: [],
  };
  let backup = null;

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
      if (failAt && sql.includes(failAt)) throw new Error("Database problem");

      if (sql.includes("FROM invoices")) {
        return [
          [{ id: 1, customer_id: 3, invoice_number: "INV-1", status: db.status }],
        ];
      }
      if (sql.includes("DELETE FROM payments")) {
        advance = 0;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("FROM payments")) {
        return [
          [
            {
              payment_count: (paid ? 1 : 0) + (advance ? 1 : 0),
              total_paid: paid + advance,
              advance_count: advance ? 1 : 0,
            },
          ],
        ];
      }
      if (sql.includes("INSERT INTO customer_advances")) {
        db.advances.push([params[2], params[3]]);
        return [{ insertId: db.advances.length }];
      }
      if (sql.includes("customer_advances")) return [[{ balance: 0 }]];
      if (sql.includes("FROM customers")) return [[{ id: 3 }]];
      if (sql.includes("movement_type = 'SALE'")) {
        return [
          sales.map(([productId, quantity, unitCost], index) => ({
            id: index + 1,
            product_id: productId,
            quantity,
            unit_cost: unitCost,
            total_cost: round(quantity * unitCost, 4),
            source_item_id: index + 100,
          })),
        ];
      }
      if (sql.includes("FROM stock_balances")) {
        const [quantity, averageCost] = db.stock[params[1]];
        return [[{ quantity, average_cost: averageCost }]];
      }
      if (sql.includes("SELECT id FROM stock_movements")) return [[]];

      if (sql.includes("UPDATE stock_balances")) {
        const productId = params.at(-1);
        // Without a cost in the query, the saved one stays the same.
        const cost = sql.includes("average_cost")
          ? params[1]
          : db.stock[productId][1];
        db.stock[productId] = [round(params[0], 3), round(cost, 4)];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("INSERT INTO stock_movements")) {
        const [, productId, quantity, before, after, unitCost, total] = params;
        db.movements.push({
          productId,
          quantity,
          before,
          after,
          unitCost,
          total: Number(total),
        });
        return [{ insertId: db.movements.length }];
      }
      if (sql.includes("UPDATE invoices")) {
        db.status = "CANCELLED";
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  return { db, pool: { getConnection: async () => connection } };
}

async function cancel(t, options) {
  const { db, pool } = createDatabase(options);
  const pass = (req, res, next) => {
    req.user = { businessId: 7, userId: 5 };
    next();
  };
  const router = proxyquire("../src/routes/invoiceRoutes", {
    "../config/db": pool,
    "../middleware/authMiddleware": { requireAuth: pass },
    "../middleware/subscriptionMiddleware": { requireActiveSubscription: pass },
    "../services/pendingBalanceService": { getPendingBalance: async () => null },
    "../middleware/requestKey": { protectRequest: () => pass },
  });

  const server = express().use(router).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());

  const send = async () => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/1/cancel`,
      { method: "POST" },
    );
    return { status: response.status, body: await response.json() };
  };

  return { db, send, ...(await send()) };
}

const value = ([quantity, averageCost]) => quantity * averageCost;

test("stock goes back at the cost it was sold at", async (t) => {
  // 10 units that cost 100 were sold. Then 10 were bought for 200.
  const { status, db } = await cancel(t, {
    stock: { 1: [10, 200] },
    sales: [[1, 10, 100]],
  });

  assert.equal(status, 200);
  assert.deepEqual(db.stock[1], [20, 150]);
  assert.equal(value(db.stock[1]), 3000);
  assert.deepEqual(db.movements, [
    {
      productId: 1,
      quantity: 10,
      before: 10,
      after: 20,
      unitCost: 100,
      total: 1000,
    },
  ]);
});

test("the cost stays the same if it hasn't changed since the sale", async (t) => {
  const { db } = await cancel(t, {
    stock: { 1: [6, 100] },
    sales: [[1, 4, 100]],
  });

  assert.deepEqual(db.stock[1], [10, 100]);
});

test("if no stock is left, the sale's cost is used", async (t) => {
  // The average cost is from older stock that has all gone.
  const { db } = await cancel(t, {
    stock: { 1: [0, 200] },
    sales: [[1, 5, 80]],
  });

  assert.deepEqual(db.stock[1], [5, 80]);
});

test("free stock lowers the average cost", async (t) => {
  const { db } = await cancel(t, {
    stock: { 1: [10, 100] },
    sales: [[1, 10, 0]],
  });

  assert.deepEqual(db.stock[1], [20, 50]);
});

test("lines for the same product are added together without rounding", async (t) => {
  const stock = [3, 10];
  const sales = [
    [1, 0.1, 20],
    [1, 0.2, 30],
    [1, 7, 11.1111],
  ];
  const { db } = await cancel(t, { stock: { 1: stock }, sales });

  const total = sales.reduce(
    (sum, [, quantity, cost]) => sum + quantity * cost,
    value(stock),
  );
  assert.deepEqual(db.stock[1], [10.3, round(total / 10.3, 4)]);
  assert.deepEqual(
    db.movements.map(({ before, after }) => [before, after]),
    [
      [3, 3.1],
      [3.1, 3.3],
      [3.3, 10.3],
    ],
  );
});

test("each product keeps its own cost", async (t) => {
  const { db } = await cancel(t, {
    stock: { 1: [10, 200], 2: [5, 40], 3: [8, 9] },
    sales: [
      [1, 10, 100],
      [2, 5, 20],
    ],
  });

  assert.deepEqual(db.stock, { 1: [20, 150], 2: [10, 30], 3: [8, 9] });
});

test("database numbers sent as text are added correctly", async (t) => {
  const { db } = await cancel(t, {
    stock: { 1: ["10.000", "200.0000"] },
    sales: [[1, "10.000", "100.0000"]],
  });

  assert.deepEqual(db.stock[1], [20, 150]);
});

test("cancelling again doesn't change stock again", async (t) => {
  const { db, send } = await cancel(t, {
    stock: { 1: [10, 200] },
    sales: [[1, 10, 100]],
  });
  const before = structuredClone(db);

  assert.equal((await send()).status, 409);
  assert.deepEqual(db, before);
});

test("an invoice with payments doesn't change stock", async (t) => {
  const { status, db } = await cancel(t, {
    stock: { 1: [10, 200] },
    sales: [[1, 10, 100]],
    paid: 50,
  });

  assert.equal(status, 409);
  assert.deepEqual(db.stock[1], [10, 200]);
  assert.equal(db.status, "UNPAID");
});

test("if cancelling fails, the quantity and cost don't change", async (t) => {
  t.mock.method(console, "error", () => {});

  for (const failAt of ["INSERT INTO stock_movements", "UPDATE invoices"]) {
    const { status, db } = await cancel(t, {
      stock: { 1: [10, 200] },
      sales: [[1, 10, 100]],
      failAt,
    });

    assert.equal(status, 500);
    assert.deepEqual(db.stock[1], [10, 200]);
    assert.deepEqual(db.movements, []);
    assert.equal(db.status, "UNPAID");
  }
});

test("a bill paid from an advance gives it back when cancelled", async (t) => {
  const { status, body, db } = await cancel(t, {
    stock: { 1: [10, 200] },
    sales: [[1, 10, 100]],
    status: "PAID",
    advance: 250.5,
  });

  assert.equal(status, 200);
  assert.equal(body.data.advance_returned, 250.5);
  assert.deepEqual(db.advances, [["RETURNED", 250.5]]);
  assert.equal(db.status, "CANCELLED");
  assert.deepEqual(db.stock[1], [20, 150]);
});

test("a bill with an advance and a real payment can't be cancelled", async (t) => {
  const { status, db } = await cancel(t, {
    stock: { 1: [10, 200] },
    sales: [[1, 10, 100]],
    status: "PARTIAL",
    paid: 50,
    advance: 100,
  });

  assert.equal(status, 409);
  assert.deepEqual(db.advances, []);
  assert.equal(db.status, "PARTIAL");
});
