// Run from the server folder with: node --test test/stockIn.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

/** A fake database with one product that has `quantity` in stock. */
function createDatabase({ quantity = 0, averageCost = 0, wholeNumbers = 0 } = {}) {
  const db = { quantity, averageCost, purchasePrice: 5000, movements: [] };

  const execute = async (sql, params) => {
    if (sql.includes("FROM products")) {
      return [[{ id: 1, business_id: 1, name: "Paper", is_active: 1, whole_numbers: wholeNumbers }]];
    }
    if (sql.includes("INSERT INTO stock_balances")) return [{}];
    if (sql.includes("FROM stock_balances")) {
      return [[{ id: 1, quantity: db.quantity, average_cost: db.averageCost }]];
    }
    if (sql.includes("UPDATE stock_balances")) {
      [db.quantity, db.averageCost] = params;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("UPDATE products SET purchase_price")) {
      [db.purchasePrice] = params;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("INSERT INTO stock_movements")) {
      db.movements.push(params);
      return [{ insertId: db.movements.length }];
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  };

  const connection = {
    execute,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release() {},
  };
  return { db, pool: { execute, getConnection: async () => connection } };
}

async function stockIn(t, database, body) {
  const pass = (req, res, next) => {
    req.user = { businessId: 1, userId: 1 };
    next();
  };
  const router = proxyquire("../src/routes/stockRoutes", {
    "../config/db": database.pool,
    "../middleware/authMiddleware": { requireAuth: pass },
    "../middleware/subscriptionMiddleware": { requireActiveSubscription: pass },
    "../services/planLimits": {
      lockPlan: async () => ({}),
      replyToLimit: () => false,
      requireRoom: async () => {},
      withLockedPlan: async () => {},
    },
    // This is tested with a fake database, so don't load the real one.
    "../middleware/requestKey": {
      protectRequest: () => (req, res, next) => next(),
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

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/stock-in`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: 1, reason: "Purchase", ...body }),
    },
  );
  return { status: response.status, body: await response.json() };
}

// Movement columns, in the order stockRoutes sends them.
const UNIT_COST = 6;
const TOTAL_COST = 7;

test("the total paid for a pack is shared across each loose item", async (t) => {
  const database = createDatabase();
  const reply = await stockIn(t, database, { quantity: "5000", total_cost: "350" });

  assert.equal(reply.status, 201);
  assert.equal(reply.body.data.unit_cost, 0.07);
  assert.equal(database.db.quantity, 5000);
  assert.equal(database.db.averageCost, 0.07);
  assert.equal(database.db.movements[0][UNIT_COST], 0.07);
  // The movement keeps exactly what was paid.
  assert.equal(database.db.movements[0][TOTAL_COST], 350);
});

test("a cost that needs more than 2 decimal places keeps 4", async (t) => {
  const database = createDatabase();
  const reply = await stockIn(t, database, { quantity: "3", total_cost: "100" });

  assert.equal(reply.status, 201);
  assert.equal(reply.body.data.unit_cost, 33.3333);
  assert.equal(database.db.movements[0][TOTAL_COST], 100);
  // The product's purchase price has 2 decimal places.
  assert.equal(database.db.purchasePrice, 33.33);
});

test("stock in updates the product's purchase price", async (t) => {
  const database = createDatabase({ quantity: 10, averageCost: 4 });
  const reply = await stockIn(t, database, { quantity: "10", unit_cost: "6" });

  assert.equal(reply.status, 201);
  assert.equal(database.db.purchasePrice, 6);
  assert.equal(database.db.averageCost, 5);
  assert.equal(database.db.movements[0][TOTAL_COST], 60);
});

test("a cost of one item still works as before", async (t) => {
  const database = createDatabase();
  const reply = await stockIn(t, database, { quantity: "2.5", unit_cost: "180" });

  assert.equal(reply.status, 201);
  assert.equal(reply.body.data.unit_cost, 180);
  assert.equal(database.db.movements[0][TOTAL_COST], 450);
});

test("a wrong total or no cost is refused", async (t) => {
  for (const body of [
    { quantity: "5", total_cost: "-1" },
    { quantity: "5", total_cost: "12.345" },
    { quantity: "5", total_cost: "abc" },
    { quantity: "5" },
  ]) {
    const database = createDatabase();
    const reply = await stockIn(t, database, body);
    assert.equal(reply.status, 400, JSON.stringify(body));
    assert.equal(database.db.movements.length, 0);
  }
});

test("a whole-numbers product refuses part of an item", async (t) => {
  const database = createDatabase({ wholeNumbers: 1 });
  const reply = await stockIn(t, database, { quantity: "2.5", unit_cost: "10" });

  assert.equal(reply.status, 400);
  assert.equal(reply.body.code, "WHOLE_NUMBERS_ONLY");
  assert.equal(database.db.movements.length, 0);
});

test("a whole-numbers product takes whole quantities", async (t) => {
  const database = createDatabase({ wholeNumbers: 1 });
  const reply = await stockIn(t, database, { quantity: "3.000", unit_cost: "10" });

  assert.equal(reply.status, 201);
  assert.equal(database.db.quantity, 3);
});
