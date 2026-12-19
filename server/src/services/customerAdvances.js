// Money a customer paid ahead. See migration 024_customer_advances.sql.
// Amounts here are in paise, so they always add up.

// The payment method of a payment made from an advance. It settles a bill,
// but no money came in that day.
const ADVANCE_METHOD = "ADVANCE";

const toPaise = (value) => Math.round(Number(value || 0) * 100);
const fromPaise = (paise) => Number((paise / 100).toFixed(2));

let tableExists = false;

/** False until migration 024 has run. Billing must keep working without it. */
async function hasAdvances(db) {
  if (tableExists) return true;

  try {
    await db.execute("SELECT 1 FROM customer_advances LIMIT 1");
    tableExists = true;
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
  }

  return tableExists;
}

async function readBalance(db, { businessId, customerId }, lock = "") {
  const [[row]] = await db.execute(
    `SELECT COALESCE(SUM(
              CASE WHEN entry_type = 'USED' THEN -amount ELSE amount END
            ), 0) AS balance
       FROM customer_advances
      WHERE business_id = ? AND customer_id = ?${lock}`,
    [businessId, customerId],
  );

  return Math.max(0, toPaise(row.balance));
}

/** What the customer has paid ahead, in paise. */
async function getAdvance(db, details) {
  return (await hasAdvances(db)) ? readBalance(db, details) : 0;
}

/** Every customer's advance in rupees, by customer ID. */
async function getAdvancesByCustomer(db, businessId) {
  if (!(await hasAdvances(db))) return new Map();

  const [rows] = await db.execute(
    `SELECT customer_id,
            SUM(
              CASE WHEN entry_type = 'USED' THEN -amount ELSE amount END
            ) AS balance
       FROM customer_advances
      WHERE business_id = ?
      GROUP BY customer_id`,
    [businessId],
  );

  return new Map(
    rows.map((row) => [Number(row.customer_id), Number(row.balance)]),
  );
}

// Changes to one customer's advance wait for each other, so two bills can't
// use the same money.
async function lockBalance(connection, details) {
  await connection.execute(
    `SELECT id FROM customers
      WHERE id = ? AND business_id = ?
      FOR UPDATE`,
    [details.customerId, details.businessId],
  );

  return readBalance(connection, details, " FOR UPDATE");
}

async function addEntry(
  connection,
  { businessId, customerId, type, paise, invoiceId, paymentId, userId },
) {
  await connection.execute(
    `INSERT INTO customer_advances
       (business_id, customer_id, entry_type, amount, invoice_id,
        payment_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      businessId,
      customerId,
      type,
      fromPaise(paise),
      invoiceId,
      paymentId ?? null,
      userId ?? null,
    ],
  );
}

/**
 * Keep the extra part of a payment. Call inside the payment's transaction.
 * Returns the customer's new advance, in paise.
 */
async function keepAdvance(connection, details) {
  const before = await lockBalance(connection, details);
  await addEntry(connection, { ...details, type: "RECEIVED" });

  return before + details.paise;
}

/**
 * Pay a new bill from the customer's advance, as far as it goes. Call inside
 * the bill's transaction. Returns the amount used, in paise.
 */
async function applyAdvance(connection, details) {
  const { businessId, customerId, invoiceId, totalPaise, day } = details;

  // Most customers have no advance, so check that before locking anything.
  if ((await getAdvance(connection, details)) <= 0) return 0;

  const balance = await lockBalance(connection, details);
  const paise = Math.min(balance, totalPaise);
  if (paise <= 0) return 0;

  const [payment] = await connection.execute(
    `INSERT INTO payments
       (invoice_id, amount, payment_method, payment_date, notes)
     VALUES (?, ?, '${ADVANCE_METHOD}', ?, ?)`,
    [invoiceId, fromPaise(paise), day, "Taken from the customer's advance"],
  );

  await addEntry(connection, {
    ...details,
    type: "USED",
    paise,
    paymentId: payment.insertId,
  });

  await connection.execute(
    `UPDATE invoices SET status = ? WHERE id = ? AND business_id = ?`,
    [paise >= totalPaise ? "PAID" : "PARTIAL", invoiceId, businessId],
  );

  return paise;
}

/**
 * Give back the advance used on a bill that's being cancelled. The caller has
 * locked the bill and checked that it has no other payments.
 */
async function returnAdvance(connection, details) {
  await lockBalance(connection, details);
  await connection.execute(
    `DELETE FROM payments
      WHERE invoice_id = ? AND payment_method = '${ADVANCE_METHOD}'`,
    [details.invoiceId],
  );
  await addEntry(connection, { ...details, type: "RETURNED" });
}

/**
 * SQL for reports on money received, where `p` is the payments table. The
 * whole payment counts on the day it came in, with any part kept as an
 * advance. Using the advance later doesn't count again.
 */
async function moneyReceived(db) {
  const ready = await hasAdvances(db);

  return {
    join: ready
      ? `LEFT JOIN customer_advances kept
           ON kept.payment_id = p.id AND kept.entry_type = 'RECEIVED'`
      : "",
    kept: ready ? "COALESCE(kept.amount, 0)" : "0",
    amount: ready ? "(p.amount + COALESCE(kept.amount, 0))" : "p.amount",
    where: `COALESCE(p.payment_method, '') <> '${ADVANCE_METHOD}'`,
  };
}

module.exports = {
  hasAdvances,
  getAdvance,
  getAdvancesByCustomer,
  keepAdvance,
  applyAdvance,
  returnAdvance,
  moneyReceived,
  toPaise,
  fromPaise,
};
