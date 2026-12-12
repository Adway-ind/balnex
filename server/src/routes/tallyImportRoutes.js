/**
 * Import from Tally.
 *
 * The website reads a Tally.ERP 9 export (All Masters, and the Sundry Debtors
 * group summary) and sends the customers and what each one owes. This route
 * checks everything again, then adds the customers and one "Opening balance"
 * invoice for each customer who owes money.
 *
 * Opening balances aren't sales. They have their own numbers (OB-<import>-0001),
 * no GST, and GSTR-1, sales totals and the invoice limit leave them out. They
 * can still be paid like any invoice.
 *
 * Only the shop's owner can import or undo an import.
 */
const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { requireActiveSubscription } = require("../middleware/subscriptionMiddleware");
const {
  claimRequest,
  commitRequest,
  protectRequest,
  replyIfSaved,
  saveReply,
} = require("../middleware/requestKey");
const {
  countUsage,
  getLimits,
  lockPlan,
  loadPlan,
  replyToLimit,
} = require("../services/planLimits");
const { getStateCode, getStateName } = require("../services/gst/shopState");

const router = express.Router();
router.use(requireAuth);

const OPENING_TYPE = "OPENING_BALANCE";
const MAX_CUSTOMERS = 5000;
const MAX_AMOUNT = 9999999999.99;
const PHONE = /^[+\d][\d\s()-]{6,19}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function sendError(res, status, message, extra = {}) {
  return res.status(status).json({ success: false, message, ...extra });
}

function requireOwner(req, res, next) {
  if (req.user?.role && req.user.role !== "OWNER") {
    return sendError(res, 403, "Only the shop's owner can import from Tally.");
  }
  return next();
}

const text = (value, max) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

// Names are matched without case or extra spaces, so "ABY " and "aby" are one.
const nameKey = (name) => name.toLowerCase();

const money = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return null;
  return Math.round(n * 100) / 100;
};

const isRealDate = (value) => {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const formatDay = (value) => value.split("-").reverse().join("-");

const LINE_KINDS = new Set(["BILL", "PAID_OUT", "OTHER", "OLD_BILL", "EARLIER", "RECEIPT"]);
// Bills still owed (150), paid bills (100), receipts (100) and one for the rest.
const MAX_LINES = 351;
// What a receipt can be shown paying.
const PAID_KINDS = new Set(["BILL", "PAID_OUT", "OTHER", "OLD_BILL", "EARLIER"]);
const MAX_ITEMS = 50;
const paise = (rupees) => Math.round(rupees * 100);

/**
 * Check the Tally entries behind one customer's balance. They're for
 * reference only, but what's due on them must add up to the balance exactly.
 * A bill with nothing due is paid. A receipt (what the customer paid) has
 * nothing due, its total is what was paid, and its items are the bills it
 * paid: [{ kind, type, number, date, amount }].
 */
function readLines(list, balance, name) {
  if (list === undefined || list === null || balance <= 0) return { lines: [] };
  const bad = { error: `The bills for ${name} don't add up to their balance. Check the files again.` };
  if (!Array.isArray(list) || list.length > MAX_LINES) return bad;

  const lines = [];
  for (const line of list) {
    if (!LINE_KINDS.has(line?.kind)) return bad;
    const due = money(line.due);
    const total = line.total === null || line.total === undefined ? null : money(line.total);
    if (due === null || (line.total != null && total === null)) return bad;
    if (total !== null && paise(due) > paise(total)) return bad;
    // Only a bill or entry with a total can be paid; a receipt is all paid.
    if (due === 0 && !total) return bad;
    if (line.kind === "RECEIPT" && due !== 0) return bad;
    const date = line.date == null || line.date === "" ? null : line.date;
    if (date !== null && !isRealDate(date)) return bad;

    const items = Array.isArray(line.items) ? line.items.slice(0, MAX_ITEMS) : [];
    const cleanItems = [];
    // A receipt's items are the bills it paid.
    for (const item of line.kind === "RECEIPT" ? items : []) {
      const kind = PAID_KINDS.has(item?.kind) ? item.kind : null;
      const itemAmount = money(item?.amount ?? 0);
      const itemDate = item?.date == null || item.date === "" ? null : item.date;
      if (!kind || !itemAmount || (itemDate !== null && !isRealDate(itemDate))) continue;
      cleanItems.push({
        kind,
        type: text(item.type, 60) || null,
        number: text(item.number, 60) || null,
        date: itemDate,
        amount: itemAmount,
      });
    }
    for (const item of line.kind === "RECEIPT" ? [] : items) {
      const itemName = text(item?.name, 150);
      const itemAmount = money(item?.amount ?? 0);
      if (!itemName || itemAmount === null) continue;
      cleanItems.push({
        name: itemName,
        qty: text(item.qty, 40),
        rate: text(item.rate, 40),
        amount: itemAmount,
      });
    }

    lines.push({
      kind: line.kind,
      type: text(line.type, 60) || null,
      number: text(line.number, 60) || null,
      date,
      total,
      due,
      items: cleanItems,
    });
  }

  if (
    lines.length &&
    (!lines.some((line) => line.due > 0) ||
      lines.reduce((sum, line) => sum + paise(line.due), 0) !== paise(balance))
  ) {
    return bad;
  }
  return { lines };
}

/**
 * Check the request and return the cleaned import, or an error message.
 * Each customer: name, and optional address, state, pincode, phone, email,
 * balance (what they owe) and advance (what they paid ahead).
 */
function readImport(body) {
  const companyName = text(body?.company_name, 255) || null;
  const balanceDate = body?.balance_date;
  const onlyWithBalance = body?.only_with_balance === true;
  const list = body?.customers;

  if (!isRealDate(balanceDate)) {
    return { error: "Choose a valid date for the opening balances." };
  }
  if (!Array.isArray(list) || !list.length) {
    return { error: "No customers were found in the Tally file." };
  }
  if (list.length > MAX_CUSTOMERS) {
    return { error: `A Tally import can have up to ${MAX_CUSTOMERS} customers.` };
  }

  const customers = [];
  const seen = new Set();
  const repeated = [];

  for (const item of list) {
    const name = text(item?.name, 150);
    if (!name) continue;

    const key = nameKey(name);
    if (seen.has(key)) {
      repeated.push(name);
      continue;
    }
    seen.add(key);

    const balance = money(item.balance ?? 0);
    const advance = money(item.advance ?? 0);
    if (balance === null || advance === null) {
      return { error: `The balance for ${name} isn't a valid amount.` };
    }

    const read = readLines(item.lines, balance, name);
    if (read.error) return { error: read.error };

    const phone = text(item.phone, 20);
    const email = text(item.email, 255).toLowerCase();
    const stateCode = getStateCode(item.state);
    const pincode = text(item.pincode, 10);
    let address = text(item.address, 500);
    if (pincode && !address.includes(pincode)) {
      address = text(address ? `${address} - ${pincode}` : pincode, 500);
    }

    customers.push({
      name,
      key,
      phone: PHONE.test(phone) ? phone : "",
      email: EMAIL.test(email) ? email : null,
      address: address || null,
      stateCode,
      stateName: stateCode ? getStateName(stateCode) : null,
      balance,
      advance,
      lines: read.lines,
    });
  }

  if (!customers.length) {
    return { error: "No customers with a name were found in the Tally file." };
  }

  return { companyName, balanceDate, onlyWithBalance, customers, repeated };
}

/** Work out what an import would add, without saving anything. */
async function planImport(db, businessId, data, plan) {
  const [existingRows] = await db.execute(
    `SELECT name FROM customers WHERE business_id = ? AND deleted_at IS NULL`,
    [businessId],
  );
  const existing = new Set(existingRows.map((row) => nameKey(text(row.name, 150))));

  const inBalnex = data.customers.filter((c) => existing.has(c.key));
  const fresh = data.customers.filter((c) => !existing.has(c.key));
  const withBalance = fresh.filter((c) => c.balance > 0);
  const toAdd = data.onlyWithBalance ? withBalance : fresh;
  const balances = toAdd.filter((c) => c.balance > 0);
  const advances = data.customers.filter((c) => c.advance > 0);

  let room = null;
  let used = null;
  let limit = null;
  if (plan) {
    limit = getLimits(plan).customers ?? null;
    if (limit !== null) {
      used = await countUsage(db, plan, "customers");
      room = Math.max(0, limit - used);
    }
  }

  const sum = (rows, field) =>
    Math.round(rows.reduce((total, row) => total + row[field], 0) * 100) / 100;

  return {
    toAdd,
    balances,
    summary: {
      company_name: data.companyName,
      balance_date: data.balanceDate,
      only_with_balance: data.onlyWithBalance,
      customers_in_file: data.customers.length,
      customers_to_add: toAdd.length,
      customers_with_balance: withBalance.length,
      phone_missing: toAdd.filter((c) => !c.phone).length,
      already_in_balnex: inBalnex.map((c) => c.name),
      repeated_in_file: data.repeated,
      balances: { count: balances.length, total: sum(balances, "balance") },
      // Balances of customers who are already in Balnex aren't added.
      skipped_balances: {
        count: inBalnex.filter((c) => c.balance > 0).length,
        total: sum(inBalnex.filter((c) => c.balance > 0), "balance"),
      },
      advances: {
        count: advances.length,
        total: sum(advances, "advance"),
        list: advances.map((c) => ({ name: c.name, amount: c.advance })),
      },
      plan: { limit, used, room },
      fits: room === null || toAdd.length <= room,
      fits_with_balance_only: room === null || withBalance.length <= room,
    },
  };
}

async function loadImports(db, businessId) {
  const [rows] = await db.execute(
    `SELECT id, company_name,
            DATE_FORMAT(balance_date, '%Y-%m-%d') AS balance_date,
            customers_added, balances_added,
            balance_total, status, created_at, undone_at
       FROM tally_imports
      WHERE business_id = ?
      ORDER BY created_at DESC, id DESC`,
    [businessId],
  );
  return rows;
}

/** The import history. */
router.get("/", requireOwner, async (req, res) => {
  try {
    const imports = await loadImports(pool, req.user.businessId);
    return res.json({ success: true, data: imports });
  } catch (error) {
    console.error("Tally import history error:", error.message);
    if (error.code === "ER_NO_SUCH_TABLE") {
      return sendError(res, 503, "Import from Tally isn't ready yet. Run migration 018.");
    }
    return sendError(res, 500, "Unable to load the import history.");
  }
});

/** Show what an import would add. Saves nothing. */
router.post("/preview", requireOwner, async (req, res) => {
  const data = readImport(req.body);
  if (data.error) return sendError(res, 400, data.error);

  try {
    const businessId = req.user.businessId;
    const plan = await loadPlan(pool, businessId);
    const { summary } = await planImport(pool, businessId, data, plan);
    const earlier = (await loadImports(pool, businessId)).filter(
      (item) =>
        item.status === "IMPORTED" &&
        data.companyName &&
        item.company_name === data.companyName,
    );
    return res.json({
      success: true,
      data: { ...summary, earlier_imports: earlier },
    });
  } catch (error) {
    console.error("Tally import preview error:", error.message);
    return sendError(res, 500, "Unable to check this Tally file.");
  }
});

/** Add the customers and opening balances, all or nothing. */
router.post(
  "/",
  requireOwner,
  protectRequest("TALLY_IMPORT"),
  requireActiveSubscription,
  async (req, res) => {
    const data = readImport(req.body);
    if (data.error) return sendError(res, 400, data.error);

    const businessId = req.user.businessId;
    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();
      await claimRequest(conn, req);

      // Locking the plan also stops two imports running at the same time.
      const plan = await lockPlan(conn, businessId);
      const { toAdd, balances, summary } = await planImport(conn, businessId, data, plan);

      if (!toAdd.length) {
        await conn.rollback();
        return sendError(res, 400, "Every customer in this file is already in Balnex.");
      }
      if (!summary.fits) {
        await conn.rollback();
        return sendError(
          res,
          403,
          `Your plan has room for ${summary.plan.room} more customers, but this import has ${toAdd.length}.` +
            (summary.fits_with_balance_only && !data.onlyWithBalance
              ? ` Import only the ${summary.customers_with_balance} customers who owe money, or upgrade your plan.`
              : " Upgrade your plan, or delete customers you don't need."),
          { code: "PLAN_LIMIT_REACHED", limit_key: "customers" },
        );
      }

      const [[settings]] = await conn.execute(
        `SELECT * FROM business_settings WHERE business_id = ? LIMIT 1`,
        [businessId],
      );
      const shop = settings || {};

      const [importInsert] = await conn.execute(
        `INSERT INTO tally_imports
           (business_id, company_name, balance_date, customers_added,
            balances_added, balance_total, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          businessId,
          data.companyName,
          data.balanceDate,
          toAdd.length,
          balances.length,
          summary.balances.total.toFixed(2),
          req.user.userId || null,
        ],
      );
      const importId = importInsert.insertId;
      const records = [];
      const ids = new Map();

      for (const customer of toAdd) {
        const [insert] = await conn.execute(
          `INSERT INTO customers
             (business_id, name, phone, email, billing_address, state_code,
              state_name, customer_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'INDIVIDUAL')`,
          [
            businessId,
            customer.name,
            customer.phone,
            customer.email,
            customer.address,
            customer.stateCode,
            customer.stateName,
          ],
        );
        ids.set(customer.key, insert.insertId);
        records.push(["CUSTOMER", insert.insertId]);
      }

      const showPayment = Number(shop.show_payment_details) === 1;
      const label = `Balance from Tally as on ${formatDay(data.balanceDate)}`;
      let number = 0;
      let linesAdded = 0;

      for (const customer of balances) {
        number += 1;
        const amount = customer.balance.toFixed(2);
        const [insert] = await conn.execute(
          `INSERT INTO invoices
             (business_id, customer_id, invoice_number, total_amount,
              invoice_date, due_date, status, invoice_type, subtotal_amount,
              tax_total, tax_type, supplier_gstin, supplier_legal_name,
              supplier_trade_name, supplier_registered_address,
              supplier_state_code, supplier_country_code,
              recipient_legal_name, recipient_registered_address,
              recipient_state_code, recipient_state_name,
              recipient_country_code, payment_details_enabled,
              payment_bank_name, payment_account_holder,
              payment_account_number, payment_ifsc, payment_branch,
              payment_upi_id, payment_upi_qr_url, issued_at)
           VALUES (?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?, 0.00, 'NONE', ?, ?, ?, ?,
                   ?, 'IN', ?, ?, ?, ?, 'IN', ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            businessId,
            ids.get(customer.key),
            `OB-${importId}-${String(number).padStart(4, "0")}`,
            amount,
            data.balanceDate,
            data.balanceDate,
            OPENING_TYPE,
            amount,
            shop.gstin || null,
            shop.gst_legal_name || null,
            shop.gst_trade_name || null,
            shop.gst_registered_address || null,
            shop.state_code || null,
            customer.name,
            customer.address,
            customer.stateCode,
            customer.stateName,
            showPayment ? 1 : 0,
            showPayment ? shop.bank_name || null : null,
            showPayment ? shop.bank_account_holder || null : null,
            showPayment ? shop.bank_account_number || null : null,
            showPayment ? shop.bank_ifsc || null : null,
            showPayment ? shop.bank_branch || null : null,
            showPayment ? shop.upi_id || null : null,
            showPayment ? shop.upi_qr_url || null : null,
          ],
        );
        await conn.execute(
          `INSERT INTO invoice_items
             (invoice_id, description, quantity, unit_price, tax_rate,
              taxable_amount, tax_amount, line_total, tax_treatment)
           VALUES (?, ?, 1, ?, 0, ?, 0, ?, 'NON_GST')`,
          [insert.insertId, label, amount, amount, amount],
        );
        records.push(["INVOICE", insert.insertId]);

        // The Tally entries behind this balance, if a Day Book was given.
        if (customer.lines.length) {
          await conn.query(
            `INSERT INTO tally_balance_lines
               (import_id, invoice_id, line_no, kind, voucher_type,
                bill_number, bill_date, bill_total, amount_due, items_json)
             VALUES ?`,
            [
              customer.lines.map((line, index) => [
                importId,
                insert.insertId,
                index + 1,
                line.kind,
                line.type,
                line.number,
                line.date,
                line.total === null ? null : line.total.toFixed(2),
                line.due.toFixed(2),
                line.items.length ? JSON.stringify(line.items) : null,
              ]),
            ],
          );
          linesAdded += customer.lines.length;
        }
      }

      for (let start = 0; start < records.length; start += 500) {
        const part = records.slice(start, start + 500);
        await conn.query(
          `INSERT INTO tally_import_records (import_id, record_type, record_id) VALUES ?`,
          [part.map(([type, id]) => [importId, type, id])],
        );
      }

      const reply = {
        success: true,
        message: `Imported ${toAdd.length} customers and ${balances.length} opening balances from Tally.`,
        data: {
          id: importId,
          customers_added: toAdd.length,
          balances_added: balances.length,
          balance_total: summary.balances.total,
          bill_lines: linesAdded,
          phone_missing: summary.phone_missing,
          advances: summary.advances,
          already_in_balnex: summary.already_in_balnex,
        },
      };
      await saveReply(conn, req, reply);
      await commitRequest(conn, req);
      return res.status(201).json(reply);
    } catch (error) {
      await conn.rollback().catch(() => {});
      if (await replyIfSaved(error, req, res)) return undefined;
      if (replyToLimit(error, res)) return undefined;
      console.error("Tally import error:", error.message);
      if (error.code === "ER_NO_SUCH_TABLE") {
        return sendError(
          res,
          503,
          String(error.message).includes("tally_balance_lines")
            ? "Bills from the Day Book can't be saved yet. Run migration 020."
            : "Import from Tally isn't ready yet. Run migration 018.",
        );
      }
      // Before migration 022 the table doesn't know receipts.
      if (error.code === "WARN_DATA_TRUNCATED" || error.code === "ER_WARN_DATA_TRUNCATED") {
        return sendError(
          res,
          503,
          "Receipts from the Day Book can't be saved yet. Run migration 022.",
        );
      }
      return sendError(res, 500, "Unable to import from Tally. Nothing was saved.");
    } finally {
      conn.release();
    }
  },
);

/**
 * Tables that point at a customer or invoice. If any of them has a row for
 * this import's customers or invoices, the shop has used them, so the import
 * can't be undone. Missing tables are skipped.
 */
const IN_USE = [
  ["payments", "invoice_id", "INVOICE", "a payment was recorded"],
  ["payment_reminders", "invoice_id", "INVOICE", "a reminder was sent"],
  ["whatsapp_logs", "invoice_id", "INVOICE", "a WhatsApp message was sent"],
  ["ai_call_logs", "invoice_id", "INVOICE", "a call was made"],
  ["invoice_tax_audit_logs", "invoice_id", "INVOICE", "the invoice was changed"],
  ["invoices", "customer_id", "CUSTOMER", "a customer has other invoices"],
  ["quotations", "customer_id", "CUSTOMER", "a customer has quotations"],
  ["payment_reminders", "customer_id", "CUSTOMER", "a reminder was sent"],
  ["whatsapp_logs", "customer_id", "CUSTOMER", "a WhatsApp message was sent"],
  ["ai_call_logs", "customer_id", "CUSTOMER", "a call was made"],
];

/** Remove what an import added, if none of it has been used. */
router.post(
  "/:id/undo",
  requireOwner,
  protectRequest("TALLY_IMPORT_UNDO"),
  async (req, res) => {
    const importId = Number(req.params.id);
    if (!Number.isSafeInteger(importId) || importId < 1) {
      return sendError(res, 400, "Invalid import.");
    }

    const businessId = req.user.businessId;
    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();
      await claimRequest(conn, req);

      const [[found]] = await conn.execute(
        `SELECT id, status FROM tally_imports
          WHERE id = ? AND business_id = ? FOR UPDATE`,
        [importId, businessId],
      );
      if (!found) {
        await conn.rollback();
        return sendError(res, 404, "Import not found.");
      }
      if (found.status !== "IMPORTED") {
        await conn.rollback();
        return sendError(res, 400, "This import was already undone.");
      }

      const [recordRows] = await conn.execute(
        `SELECT record_type, record_id FROM tally_import_records WHERE import_id = ?`,
        [importId],
      );
      const idsOf = (type) =>
        recordRows.filter((row) => row.record_type === type).map((row) => row.record_id);
      const invoiceIds = idsOf("INVOICE");
      const customerIds = idsOf("CUSTOMER");

      // Lock this import's invoices, so a payment can't be added meanwhile.
      if (invoiceIds.length) {
        await conn.query(
          `SELECT id FROM invoices WHERE id IN (?) AND business_id = ? FOR UPDATE`,
          [invoiceIds, businessId],
        );
      }

      for (const [table, column, type, reason] of IN_USE) {
        const ids = type === "INVOICE" ? invoiceIds : customerIds;
        if (!ids.length) continue;
        const ownInvoices =
          table === "invoices" && invoiceIds.length ? " AND id NOT IN (?)" : "";
        try {
          const [[row]] = await conn.query(
            `SELECT COUNT(*) AS used FROM ${table} WHERE ${column} IN (?)${ownInvoices}`,
            ownInvoices ? [ids, invoiceIds] : [ids],
          );
          if (Number(row.used) > 0) {
            await conn.rollback();
            return sendError(
              res,
              409,
              `This import can't be undone, because ${reason} after it. Change those customers or balances in Balnex instead.`,
            );
          }
        } catch (error) {
          if (error.code !== "ER_NO_SUCH_TABLE" && error.code !== "ER_BAD_FIELD_ERROR") {
            throw error;
          }
        }
      }

      const [[changed]] = await (invoiceIds.length
        ? conn.query(
            `SELECT COUNT(*) AS changed FROM invoices
              WHERE id IN (?) AND status <> 'UNPAID'`,
            [invoiceIds],
          )
        : [[{ changed: 0 }]]);
      if (Number(changed.changed) > 0) {
        await conn.rollback();
        return sendError(
          res,
          409,
          "This import can't be undone, because some opening balances were paid or cancelled.",
        );
      }

      if (invoiceIds.length) {
        await conn.query(`DELETE FROM invoice_items WHERE invoice_id IN (?)`, [invoiceIds]);
        await conn.query(
          `DELETE FROM invoices WHERE id IN (?) AND business_id = ? AND invoice_type = ?`,
          [invoiceIds, businessId, OPENING_TYPE],
        );
      }
      if (customerIds.length) {
        try {
          await conn.query(
            `DELETE FROM automatic_reminder_opt_outs WHERE customer_id IN (?)`,
            [customerIds],
          );
        } catch (error) {
          if (error.code !== "ER_NO_SUCH_TABLE" && error.code !== "ER_BAD_FIELD_ERROR") {
            throw error;
          }
        }
        await conn.query(
          `DELETE FROM customers WHERE id IN (?) AND business_id = ?`,
          [customerIds, businessId],
        );
      }
      await conn.execute(`DELETE FROM tally_import_records WHERE import_id = ?`, [importId]);
      await conn.execute(
        `UPDATE tally_imports
            SET status = 'UNDONE', undone_at = NOW(), undone_by_user_id = ?
          WHERE id = ?`,
        [req.user.userId || null, importId],
      );

      const reply = {
        success: true,
        message: `Import undone. Removed ${customerIds.length} customers and ${invoiceIds.length} opening balances.`,
      };
      await saveReply(conn, req, reply);
      await commitRequest(conn, req);
      return res.json(reply);
    } catch (error) {
      await conn.rollback().catch(() => {});
      if (await replyIfSaved(error, req, res)) return undefined;
      console.error("Tally import undo error:", error.message);
      return sendError(res, 500, "Unable to undo this import. Nothing was changed.");
    } finally {
      conn.release();
    }
  },
);

module.exports = router;
