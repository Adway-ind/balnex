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
function createDatabase(invoices, { failAt, advances = true } = {}) {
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
    // [type, rupees, payment ID]
    advances: [],
  };
  let backup = null;

  const run = async (sql, params) => {
    if (failAt && sql.includes(failAt)) throw new Error("Database problem");

    if (sql.includes("customer_advances")) {
      if (!advances) {
        throw Object.assign(new Error("No table"), { code: "ER_NO_SUCH_TABLE" });
      }
      if (sql.includes("INSERT INTO")) {
        db.advances.push([params[2], params[3], params[5]]);
        return [{ insertId: db.advances.length }];
      }
      return [
        [{ balance: db.advances.reduce((sum, [, amount]) => sum + amount, 0) }],
      ];
    }
    if (sql.includes("AS owed")) {
      const owed = db.invoices
        .filter((row) => row.id !== params[2] && row.status !== "CANCELLED")
        .reduce((sum, row) => sum + row.total_amount - row.paid, 0);
      return [[{ owed }]];
    }
    if (sql.includes("FROM invoices") && sql.includes("WHERE id = ?")) {
      const row = db.invoices.find((item) => item.id === params[0]);
      return [row ? [{ ...row, customer_id: 3 }] : []];
    }
    if (sql.includes("AND idempotency_key = ?")) {
      return [db.payments.filter((row) => row.key === params[1])];
    }
    if (sql.includes("SUM(amount)") && !Array.isArray(params[0])) {
      const row = db.invoices.find((item) => item.id === params[0]);
      const added = db.payments
        .filter((p) => p.invoice_id === row.id)
        .reduce((sum, p) => sum + p.amount, 0);
      return [[{ total_paid: row.paid + added }]];
    }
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
    // A fresh copy, because it remembers that the table exists.
    "../services/customerAdvances": proxyquire.noPreserveCache()(
      "../src/services/customerAdvances",
      {},
    ),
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

  // Pay one invoice, instead of several.
  const pay = async (invoiceId, body, key = KEY) => {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/invoices/${invoiceId}/payments`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({
          payment_method: "CASH",
          payment_date: "2026-12-05",
          ...body,
        }),
      },
    );
    return { status: response.status, body: await response.json() };
  };

  return { db, send, pay };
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

test("extra money on one bill is kept as an advance", async (t) => {
  const { db, pay } = await start(t, [[1, "2026-12-01", 300, 0]]);
  const { status, body } = await pay(1, { amount: "500", keep_advance: true });

  assert.equal(status, 201);
  assert.equal(body.data.amount, 300);
  assert.equal(body.data.amount_received, 500);
  assert.equal(body.data.advance_kept, 200);
  assert.equal(body.data.customer_advance, 200);
  assert.equal(body.data.invoice_status, "PAID");
  assert.deepEqual(db.advances, [["RECEIVED", 200, 1]]);
  // The bill is never paid more than its total.
  assert.equal(db.payments[0].amount, 300);

  const again = await pay(1, { amount: "500", keep_advance: true });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, body);
  assert.equal(db.advances.length, 1);
});

test("extra money is refused unless the shop agrees to keep it", async (t) => {
  const { db, pay } = await start(t, [[1, "2026-12-01", 300, 0]]);
  const { status, body } = await pay(1, { amount: "300.01" });

  assert.equal(status, 400);
  assert.equal(body.code, "PAYMENT_ABOVE_BALANCE");
  assert.equal(db.payments.length, 0);
  assert.equal(db.advances.length, 0);
});

test("other unpaid bills come before an advance", async (t) => {
  const { db, pay } = await start(t, ANU);
  const { status, body } = await pay(42, { amount: "500", keep_advance: true });

  assert.equal(status, 400);
  assert.equal(body.code, "OTHER_BILLS_UNPAID");
  assert.match(body.message, /3000\.00/);
  assert.equal(db.payments.length, 0);
});

test("paying every bill keeps only what's left over", async (t) => {
  const { db, send } = await start(t, ANU);
  const { status, body } = await send({ amount: "3500.50", keep_advance: true });

  assert.equal(status, 201);
  assert.equal(body.data.customer_outstanding, 0);
  assert.equal(body.data.advance_kept, 200.5);
  assert.deepEqual(db.advances, [["RECEIVED", 200.5, 3]]);
  assert.equal(
    db.payments.reduce((sum, p) => sum + p.amount, 0),
    3300,
  );
});

test("without the advances table, extra money is refused clearly", async (t) => {
  const { db, pay } = await start(t, [[1, "2026-12-01", 300, 0]], {
    advances: false,
  });
  const extra = await pay(1, { amount: "500", keep_advance: true });

  assert.equal(extra.status, 400);
  assert.equal(extra.body.code, "ADVANCES_NOT_READY");
  assert.equal(db.payments.length, 0);

  const exact = await pay(1, { amount: "300" });
  assert.equal(exact.status, 201);
});
