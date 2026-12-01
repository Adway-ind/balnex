const pool = require("../config/db");

// Blocks accidental repeat sends for the same invoice and channel.
const DUPLICATE_WINDOW_MINUTES = 5;

// An automatic reminder is skipped if any reminder for the same invoice and
// channel was started this recently.
const AUTOMATIC_GAP_HOURS = 12;

// A send that is still PENDING after this long was interrupted.
const STALE_PENDING_MINUTES = 10;

const CALLBACK_PREFIX = "balnex-reminder:";

// Updates can arrive late or out of order, so each one may only move a
// reminder forward from these statuses.
const WHATSAPP_UPDATES = {
  sent: {
    status: "SENT",
    from: ["PENDING", "UNCERTAIN"],
    column: "sent_at",
  },
  delivered: {
    status: "DELIVERED",
    from: ["PENDING", "UNCERTAIN", "SENT"],
    column: "delivered_at",
  },
  read: {
    status: "READ",
    from: ["PENDING", "UNCERTAIN", "SENT", "DELIVERED"],
    column: "read_at",
  },
  failed: {
    status: "FAILED",
    from: ["PENDING", "UNCERTAIN", "SENT"],
    column: "failed_at",
  },
};

// `expose` marks messages that are safe to show to the user.
function reminderError(status, code, message) {
  return Object.assign(new Error(message), { status, code, expose: true });
}

function toReminderError(error) {
  if (error.code !== "ER_NO_SUCH_TABLE") return error;

  return reminderError(
    503,
    "REMINDER_HISTORY_NOT_READY",
    "Reminder history is not set up yet. Run the reminder history migration.",
  );
}

/**
 * Save a reminder before it is sent, and return its ID.
 *
 * The invoice row is locked, so two requests at the same moment cannot both
 * pass the duplicate check, and the invoice cannot be paid or cancelled
 * during it.
 *
 * `schedule` is set only for automatic reminders. Its key can be used once for
 * each invoice and channel, even if that attempt fails.
 */
async function startReminder({
  businessId,
  invoiceId,
  channel,
  recipient,
  outstandingAmount,
  providerAccountId = null,
  userId = null,
  schedule = null,
}) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [invoices] = await connection.execute(
      `SELECT i.invoice_number, i.status, i.total_amount,
              c.id AS customer_id,
              c.name AS customer_name
         FROM invoices i
         JOIN customers c
           ON c.id = i.customer_id
          AND c.business_id = i.business_id
          AND c.deleted_at IS NULL
        WHERE i.id = ? AND i.business_id = ?
        LIMIT 1
        FOR UPDATE`,
      [invoiceId, businessId],
    );

    const invoice = invoices[0];

    if (!invoice) {
      throw reminderError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
    }

    if (String(invoice.status || "").trim().toUpperCase() === "CANCELLED") {
      throw reminderError(
        409,
        "INVOICE_CANCELLED",
        "Payment reminders cannot be sent for a cancelled invoice.",
      );
    }

    // Payments lock the invoice too, so this balance cannot be out of date.
    const [[payments]] = await connection.execute(
      `SELECT COALESCE(SUM(amount), 0) AS total_paid
         FROM payments
        WHERE invoice_id = ?`,
      [invoiceId],
    );
    const balance = Number(invoice.total_amount) - Number(payments.total_paid);

    if (balance.toFixed(2) !== Number(outstandingAmount).toFixed(2)) {
      throw reminderError(
        409,
        "BALANCE_CHANGED",
        "The invoice balance has just changed. Refresh and try again.",
      );
    }

    if (schedule) {
      const column = channel === "EMAIL" ? "email_enabled" : "whatsapp_enabled";
      const [allowed] = await connection.execute(
        `SELECT 1
           FROM automatic_reminder_settings s
           JOIN businesses b
             ON b.id = s.business_id
            AND b.account_status = 'ACTIVE'
          WHERE s.business_id = ?
            AND s.is_enabled = 1
            AND s.${column} = 1
            AND NOT EXISTS (
              SELECT 1
                FROM automatic_reminder_opt_outs o
               WHERE o.business_id = s.business_id
                 AND o.customer_id = ?
            )
          LIMIT 1`,
        [businessId, invoice.customer_id],
      );

      if (!allowed.length) {
        throw reminderError(
          409,
          "AUTOMATIC_REMINDER_NOT_ALLOWED",
          "Automatic reminders are off for this shop or customer.",
        );
      }
    }

    const gapMinutes = schedule
      ? AUTOMATIC_GAP_HOURS * 60
      : DUPLICATE_WINDOW_MINUTES;

    const [recent] = await connection.execute(
      `SELECT id
         FROM payment_reminders
        WHERE business_id = ?
          AND invoice_id = ?
          AND channel = ?
          AND status <> 'FAILED'
          AND created_at >
              CURRENT_TIMESTAMP - INTERVAL ${gapMinutes} MINUTE
        LIMIT 1`,
      [businessId, invoiceId, channel],
    );

    if (recent.length) {
      throw reminderError(
        409,
        "REMINDER_RECENTLY_SENT",
        `A reminder for this invoice was already started in the last ${gapMinutes} minutes. Check the reminder history before sending another.`,
      );
    }

    const [result] = await connection.execute(
      `INSERT INTO payment_reminders
         (business_id, invoice_id, customer_id, sent_by, channel,
          invoice_number, customer_name, recipient, outstanding_amount,
          provider_account_id${schedule ? ", schedule_key" : ""})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${schedule ? ", ?" : ""})`,
      [
        businessId,
        invoiceId,
        invoice.customer_id,
        userId,
        channel,
        invoice.invoice_number,
        invoice.customer_name,
        recipient,
        Number(outstandingAmount).toFixed(2),
        providerAccountId,
        ...(schedule ? [schedule.key] : []),
      ],
    );

    await connection.commit();

    return result.insertId;
  } catch (error) {
    await connection.rollback().catch((rollbackError) => {
      console.error("Reminder rollback failed:", rollbackError.message);
    });

    if (schedule && error.code === "ER_DUP_ENTRY") {
      throw reminderError(
        409,
        "SCHEDULED_REMINDER_ALREADY_TRIED",
        "This scheduled reminder has already been tried.",
      );
    }

    throw toReminderError(error);
  } finally {
    connection.release();
  }
}

/**
 * Record what happened after a send attempt: SENT, FAILED or UNCERTAIN.
 *
 * This never throws. Once a provider accepts a message, a history problem must
 * not look like a failed send, or the user may send it again. It also never
 * replaces a newer delivery update that arrived first.
 */
async function finishReminder(
  reminderId,
  status,
  { providerMessageId = null, error = null } = {},
) {
  if (!reminderId) return false;

  try {
    if (status === "SENT") {
      const [result] = await pool.execute(
        `UPDATE payment_reminders
            SET provider_message_id = COALESCE(provider_message_id, ?),
                sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP),
                status = IF(
                  status IN ('PENDING', 'UNCERTAIN'), 'SENT', status
                )
          WHERE id = ?`,
        [providerMessageId, reminderId],
      );

      return result.affectedRows === 1;
    }

    const [result] = await pool.execute(
      `UPDATE payment_reminders
          SET status = ?,
              error_message = ?,
              failed_at = IF(? = 'FAILED', CURRENT_TIMESTAMP, NULL)
        WHERE id = ? AND status = 'PENDING'`,
      [
        status,
        error ? String(error).slice(0, 500) : null,
        status,
        reminderId,
      ],
    );

    return result.affectedRows === 1;
  } catch (updateError) {
    console.error("Unable to update reminder history:", {
      reminderId,
      status,
      message: updateError.message,
    });

    return false;
  }
}

// Meta returns this value with each delivery update for the message.
function createCallbackData(reminderId) {
  return `${CALLBACK_PREFIX}${reminderId}`;
}

function readCallbackData(value) {
  if (typeof value !== "string" || !value.startsWith(CALLBACK_PREFIX)) {
    return null;
  }

  const id = value.slice(CALLBACK_PREFIX.length);

  return /^[1-9]\d{0,18}$/.test(id) ? id : null;
}

/**
 * Apply delivery updates from a WhatsApp webhook whose signature has already
 * been verified. Repeating the same webhook is safe.
 */
async function applyWhatsAppStatuses(body) {
  let updated = 0;

  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value || {};
      const accountId = value.metadata?.phone_number_id;

      if (!accountId || !Array.isArray(value.statuses)) continue;

      for (const item of value.statuses) {
        const update = Object.hasOwn(WHATSAPP_UPDATES, item?.status)
          ? WHATSAPP_UPDATES[item.status]
          : null;

        if (!update || typeof item.id !== "string" || !item.id) continue;

        const seconds = Number(item.timestamp);
        const timestamp =
          Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;

        const details = item.errors?.[0];
        const failure =
          update.status === "FAILED"
            ? String(
                details?.error_data?.details ||
                  details?.title ||
                  "WhatsApp could not deliver this message.",
              ).slice(0, 500)
            : null;

        // Match Meta's message ID. If it is not saved yet, use our own ID.
        // Either way, the same WhatsApp number must have sent the message.
        const [result] = await pool.execute(
          `UPDATE payment_reminders
              SET status = ?,
                  ${update.column} =
                    COALESCE(FROM_UNIXTIME(?), CURRENT_TIMESTAMP),
                  error_message = ?,
                  provider_message_id = COALESCE(provider_message_id, ?)
            WHERE channel = 'WHATSAPP'
              AND provider_account_id = ?
              AND (
                provider_message_id = ?
                OR (provider_message_id IS NULL AND id = ?)
              )
              AND status IN (${update.from.map(() => "?").join(", ")})`,
          [
            update.status,
            timestamp,
            failure,
            item.id,
            String(accountId),
            item.id,
            readCallbackData(item.biz_opaque_callback_data),
            ...update.from,
          ],
        );

        updated += result.affectedRows;
      }
    }
  }

  return updated;
}

async function listReminders({ businessId, channel = null, page, limit }) {
  // page and limit are checked here because they are placed in the SQL.
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    throw reminderError(400, "INVALID_PAGE", "Invalid page or limit.");
  }

  const where = `r.business_id = ?${channel ? " AND r.channel = ?" : ""}`;
  const params = channel ? [businessId, channel] : [businessId];

  try {
    const [[countRows], [rows]] = await Promise.all([
      pool.execute(
        `SELECT COUNT(*) AS total FROM payment_reminders r WHERE ${where}`,
        params,
      ),
      pool.execute(
        `SELECT r.id, r.invoice_id, r.invoice_number, r.customer_name,
                r.recipient, r.channel, r.outstanding_amount, r.error_message,
                r.created_at, r.sent_at, r.delivered_at, r.read_at,
                r.failed_at, u.name AS sent_by_name,
                r.sent_by IS NULL AS is_automatic,
                CASE
                  WHEN r.status = 'PENDING'
                   AND r.created_at <
                       CURRENT_TIMESTAMP - INTERVAL ${STALE_PENDING_MINUTES} MINUTE
                  THEN 'UNCERTAIN'
                  ELSE r.status
                END AS status
           FROM payment_reminders r
           LEFT JOIN users u
             ON u.id = r.sent_by
            AND u.business_id = r.business_id
          WHERE ${where}
          ORDER BY r.id DESC
          LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        params,
      ),
    ]);

    return { rows, total: Number(countRows[0].total) };
  } catch (error) {
    throw toReminderError(error);
  }
}

module.exports = {
  AUTOMATIC_GAP_HOURS,
  startReminder,
  finishReminder,
  createCallbackData,
  applyWhatsAppStatuses,
  listReminders,
};
