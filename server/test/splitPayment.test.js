// Run from the server folder with:
//   node --test test/splitPayment.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const proxyquire = require("proxyquire").noCallThru();

const KEY = "split-key-0123456789";

/**
 * A fake database with one customer (ID 3) and their invoices, given as
 * [id, invoice date, total, already paid, status].
 */
function createDatabase(invoices, { failAt } = {}) {
  const db = {
    invoices: invoices.map(([id, date, total, paid, status = "UNPAID"]) => ({
      id,
      invoice_number: `INV-${id}`,
      invoice_date: date,
      total_amount: total,
      status,
      paid,
    })),
    payments: [],
  };
  let backup = null;

  const run = async (sql, params) => {
    if (failAt && sql.includes(failAt)) throw new Error("Database problem");

    if (sql.includes("FROM customers")) {
      return [params[0] === 3 ? [{ id: 3, name: "Anu" }] : []];
    }
    if (sql.includes("FROM invoices") && sql.includes("FOR UPDATE")) {
      return [db.invoices.filter((row) => row.status !== "CANCELLED")];
    }
    if (sql.includes("p.idempotency_key = ?")) {
      return [db.payments.filter((row) => row.key === params[1])];
    }
    if (sql.includes("SUM(amount)")) {
      return [
        db.invoices
          .filter((row) => params[0].includes(row.id))
          .map((row) => ({
            invoice_id: row.id,
            total_paid:
              row.paid +
              db.payments
                .filter((p) => p.invoice_id === row.id)
                .reduce((sum, p) => sum + p.amount, 0),
          })),
      ];
    }
    if (sql.includes("INSERT INTO payments")) {
      const [invoiceId, amount, method, date, notes, key, hash] = params;
      db.payments.push({
        id: db.payments.length + 1,
        invoice_id: invoiceId,
        amount,
        method,
        date,
        notes,
        key,
        idempotency_request_hash: hash,
        idempotency_response: null,
      });
      return [{ insertId: db.payments.length }];
    }
    if (sql.includes("UPDATE invoices")) {
      db.invoices.find((row) => row.id === params[1]).status = params[0];
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("UPDATE payments")) {
      db.payments.find((row) => row.id === params[1]).idempotency_response =
        params[0];
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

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
    execute: run,
    query: run,
  };

  return { db, pool: { getConnection: async () => connection } };
}

async function start(t, invoices, options) {
  const { db, pool } = createDatabase(invoices, options);
  const pass = (req, res, next) => {
    req.user = { businessId: 7, userId: 5 };
    next();
  };
  const router = proxyquire("../src/routes/paymentRoutes", {
    "../config/db": pool,
    "../middleware/authMiddleware": { requireAuth: pass },
  });

  const server = express()
    .use(express.json())
    .use(router)
    .listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());

  const send = async (body, key = KEY) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/invoice-payments/split`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({
          customer_id: 3,
          payment_method: "UPI",
          payment_date: "2026-12-05",
          ...body,
        }),
      },
    );
    return { status: response.status, body: await response.json() };
  };

  return { db, send };
}

// Rs. 1,800 and Rs. 1,200 on old bills, and a new Rs. 300 bill.
const ANU = [
  [35, "2026-10-12", 1800, 0],
  [39, "2026-11-20", 1200, 0],
  [42, "2026-12-05", 300, 0],
];

const split = (body) =>
  body.data.payments.map((p) => [p.invoice_id, p.amount, p.invoice_status]);

test("newest first pays the new bill, then the next newest", async (t) => {
  const { db, send } = await start(t, ANU);
  const { status, body } = await send({ amount: "1300", order: "newest" });

  assert.equal(status, 201);
  assert.deepEqual(split(body), [
    [42, 300, "PAID"],
    [39, 1000, "PARTIAL"],
  ]);
  assert.equal(body.data.customer_outstanding, 2000);
  assert.deepEqual(
    db.payments.map((p) => p.key),
    [`${KEY}:1`, `${KEY}:2`],
  );
});

test("oldest first clears old bills first", async (t) => {
  const { send } = await start(t, ANU);
  const { body } = await send({ amount: "2000.50", order: "oldest" });

  assert.deepEqual(split(body), [
    [35, 1800, "PAID"],
    [39, 200.5, "PARTIAL"],
  ]);
});

test("part-paid and cancelled bills are handled", async (t) => {
  const { send } = await start(t, [
    [1, "2026-10-01", 1000, 1000, "PAID"],
    [2, "2026-10-02", 500, 0, "CANCELLED"],
    [3, "2026-10-03", 1000, 999.99],
    [4, "2026-10-04", 100, 0],
  ]);
  const { body } = await send({ amount: "100.01", order: "oldest" });

  assert.deepEqual(split(body), [
    [3, 0.01, "PAID"],
    [4, 100, "PAID"],
  ]);
  assert.equal(body.data.customer_outstanding, 0);
});

test("more than the customer owes is refused, and nothing is saved", async (t) => {
  const { db, send } = await start(t, ANU);
  const { status, body } = await send({ amount: "3300.01" });

  assert.equal(status, 400);
  assert.match(body.message, /3300\.00/);
  assert.equal(db.payments.length, 0);
});

test("sending the same payment twice records it once", async (t) => {
  const { db, send } = await start(t, ANU);
  const first = await send({ amount: "1300" });
  const second = await send({ amount: "1300" });

  assert.equal(second.status, 200);
  assert.deepEqual(second.body, first.body);
  assert.equal(db.payments.length, 2);

  const changed = await send({ amount: "1400" });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.code, "IDEMPOTENCY_KEY_REUSED");
});

test("if saving fails part way, no part is kept", async (t) => {
  const { db, send } = await start(t, ANU, { failAt: "UPDATE payments" });
  const { status } = await send({ amount: "1300" });

  assert.equal(status, 500);
  assert.equal(db.payments.length, 0);
  assert.deepEqual(
    db.invoices.map((row) => row.status),
    ["UNPAID", "UNPAID", "UNPAID"],
  );
});

test("bad requests are refused", async (t) => {
  const { send } = await start(t, ANU);

  assert.equal((await send({ amount: "0" })).status, 400);
  assert.equal((await send({ amount: "10.123" })).status, 400);
  assert.equal((await send({ amount: "10", order: "random" })).status, 400);
  assert.equal((await send({ amount: "10", customer_id: 9 })).status, 404);
  assert.equal((await send({ amount: "10" }, "short")).status, 400);
  assert.equal((await send({ amount: "10" }, `${KEY}:1`)).status, 400);
});
