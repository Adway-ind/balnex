const pool = require("../config/db");
const { PLAN_FEATURES, planHasFeature } = require("../config/plans");
const { sendInvoiceEmail } = require("./emailService");
const { createInvoicePdf } = require("./invoicePdfService");
const { getPendingBalance } = require("./pendingBalanceService");
const { areLimitsOn, loadPlan, useReminderEmail } = require("./planLimits");
const acquirePlatformFeatureDispatch = require("../middleware/platformFeatureDispatch");
const { startReminder, finishReminder } = require("./reminderHistoryService");
const { loadBalanceLines } = require("./tallyBalanceLines");

const reply = (status, body) => ({ status, body });

// Errors that mean the mail server definitely did not accept the message.
function isDefiniteEmailFailure(error) {
  return (
    Number(error.responseCode) >= 400 ||
    ["EAUTH", "EDNS", "EENVELOPE"].includes(error.code)
  );
}

/**
 * Check and send one email reminder. Used for manual and automatic reminders.
 * Returns the HTTP status and body for the result. `schedule` is only set for
 * automatic reminders. `showPending` adds what the customer owes on their
 * other invoices. Only someone sending a reminder themselves can choose it.
 */
async function sendEmailReminder({
  businessId,
  invoiceId,
  userId = null,
  schedule = null,
  showPending = false,
}) {
  let trialCreditReserved = false;
  // Gives back the email used from the shop's limit.
  let releaseEmail = null;
  let emailAccepted = false;
  let reminderId = null;
  let requestStarted = false;

  try {
    if (!/^\d+$/.test(invoiceId)) {
      return reply(400, {
        success: false,
        message: "Invalid invoice ID.",
      });
    }

    const [rows] = await pool.execute(
      `SELECT
         i.id,
         i.invoice_number,
         i.invoice_type,
          i.total_amount,
          i.status,
         i.subtotal_amount,
         i.discount_type,
         i.discount_value,
         i.discount_amount,
         i.tax_total,
         i.invoice_date,
         i.due_date,

         i.supplier_gstin,
         i.supplier_legal_name,
         i.supplier_trade_name,
         i.supplier_registered_address,
         i.supplier_state_code,

         i.recipient_gstin,
         i.recipient_legal_name,
         i.recipient_trade_name,
         i.recipient_registered_address,
         i.recipient_state_code,
         i.recipient_state_name,
         i.delivery_address,
         i.delivery_state_code,
         i.delivery_state_name,
         i.place_of_supply_state_code,
         i.place_of_supply_state_name,
         i.tax_type,

         b.name AS business_name,
         b.address AS business_address,

         bs.gstin AS settings_gstin,
         bs.gst_legal_name AS settings_legal_name,
         bs.gst_trade_name AS settings_trade_name,
         bs.gst_registered_address AS settings_address,

         c.name AS customer_name,
         c.phone AS customer_phone,
         c.email AS customer_email,

         COALESCE(p.total_paid, 0) AS total_paid,

         CASE
           WHEN i.status = 'CANCELLED' THEN 0
           ELSE GREATEST(
             i.total_amount - COALESCE(p.total_paid, 0),
             0
           )
         END AS outstanding_balance

       FROM invoices i

       JOIN businesses b
         ON b.id = i.business_id

       LEFT JOIN business_settings bs
         ON bs.business_id = i.business_id

       JOIN customers c
         ON c.id = i.customer_id
        AND c.business_id = i.business_id
        AND c.deleted_at IS NULL

       LEFT JOIN (
         SELECT invoice_id, SUM(amount) AS total_paid
         FROM payments
         GROUP BY invoice_id
       ) p ON p.invoice_id = i.id

       WHERE i.id = ?
         AND i.business_id = ?

       LIMIT 1`,
      [invoiceId, businessId]
    );

    if (!rows.length) {
      return reply(404, {
        success: false,
        message: "Invoice not found.",
      });
    }

    const invoice = rows[0];

    // Never send payment reminders for cancelled invoices.
    // Check before customer, subscription, trial-credit, PDF, or SMTP work.
    if (String(invoice.status || "").trim().toUpperCase() === "CANCELLED") {
      return reply(409, {
        success: false,
        code: "INVOICE_CANCELLED",
        message: "Payment reminder emails cannot be sent for a cancelled invoice.",
      });
    }

    invoice.supplier_gstin =
      invoice.supplier_gstin || invoice.settings_gstin;

    invoice.supplier_legal_name =
      invoice.supplier_legal_name || invoice.settings_legal_name;

    invoice.supplier_trade_name =
      invoice.supplier_trade_name || invoice.settings_trade_name;

    invoice.supplier_registered_address =
      invoice.supplier_registered_address ||
      invoice.settings_address ||
      invoice.business_address;

    if (!invoice.customer_email) {
      return reply(400, {
        success: false,
        message:
          "This customer does not have an email address saved.",
      });
    }

    if (Number(invoice.outstanding_balance) <= 0) {
      return reply(400, {
        success: false,
        message: "This invoice has no outstanding balance.",
      });
    }

    // Check subscription status and expiry using database time.
    const [subscriptionRows] = await pool.execute(
      `SELECT
         bs.status,
         bs.trial_ends_at,
         bs.current_period_ends_at,
         sp.features_json,
         sp.feature_codes_json,

         CASE
           WHEN bs.status = 'TRIALING'
            AND bs.trial_ends_at > NOW()
             THEN 1
           WHEN bs.status = 'ACTIVE'
            AND bs.current_period_ends_at > NOW()
             THEN 1
           ELSE 0
         END AS subscription_valid,

         CASE
           WHEN bs.status = 'TRIALING'
            AND bs.trial_ends_at > NOW()
             THEN 1
           ELSE 0
         END AS trial_active

       FROM business_subscriptions bs

       JOIN subscription_plans sp
         ON sp.id = bs.plan_id

       WHERE bs.business_id = (SELECT COALESCE(billing_business_id, id) FROM businesses WHERE id = ?)

       ORDER BY bs.created_at DESC, bs.id DESC
       LIMIT 1`,
      [businessId]
    );

    const subscription = subscriptionRows[0];

    if (!subscription) {
      return reply(403, {
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: "No subscription found. Please select a plan.",
      });
    }

    if (!Number(subscription.subscription_valid)) {
      return reply(403, {
        success: false,
        code: "EMAIL_SUBSCRIPTION_INACTIVE",
        message:
          "Your trial has ended or your subscription has expired. Renew or activate a plan to send email reminders.",
      });
    }

    const trialActive = Boolean(subscription.trial_active);

    // Trials can try automatic reminders, within the trial limits.
    if (
      schedule &&
      !trialActive &&
      !planHasFeature(subscription, PLAN_FEATURES.AUTOMATIC_REMINDERS)
    ) {
      return reply(403, {
        success: false,
        code: "AUTOMATIC_REMINDERS_UPGRADE_REQUIRED",
        message: "Your plan doesn't include automatic reminders.",
      });
    }

    const plan = await loadPlan(pool, businessId);

    if (areLimitsOn(plan)) {
      // Manual and automatic emails share one limit, including in trials.
      releaseEmail = await useReminderEmail(plan);
    } else if (trialActive) {
      // Reserve a credit atomically.
      const [usageResult] = await pool.execute(
        `UPDATE business_trial_usage
         SET email_reminders_used = email_reminders_used + 1
         WHERE business_id = ?
           AND trial_starts_at <= NOW()
           AND trial_ends_at > NOW()
           AND email_reminders_used < 2`,
        [businessId]
      );

      if (usageResult.affectedRows !== 1) {
        return reply(403, {
          success: false,
          code: "TRIAL_EMAIL_LIMIT_REACHED",
          message:
            "Your trial includes only two email reminders. Upgrade your plan to send more.",
        });
      }

      trialCreditReserved = true;
    }

    const [items] = await pool.execute(
      `SELECT *
       FROM invoice_items
       WHERE invoice_id = ?
       ORDER BY id`,
      [invoice.id]
    );

    invoice.cgst_total = items.reduce(
      (sum, item) => sum + Number(item.cgst_amount || 0),
      0
    );

    invoice.sgst_total = items.reduce(
      (sum, item) => sum + Number(item.sgst_amount || 0),
      0
    );

    invoice.igst_total = items.reduce(
      (sum, item) => sum + Number(item.igst_amount || 0),
      0
    );

    invoice.outstanding_balance =
      String(invoice.status || "").trim().toUpperCase() === "CANCELLED"
        ? 0
        : Math.max(
            0,
            Number(invoice.total_amount || 0) -
              Number(invoice.total_paid || 0)
          );

    const pending =
      showPending && !schedule
        ? await getPendingBalance({ businessId, invoiceId: invoice.id })
        : null;

    // An opening balance from Tally lists the bills behind it.
    if (invoice.invoice_type === "OPENING_BALANCE") {
      invoice.tally_lines = await loadBalanceLines(invoice.id);
    }

    const pdfBuffer = await createInvoicePdf(invoice, items, pending);

    // Saved before sending, so an interrupted send still appears in history.
    reminderId = await startReminder({
      businessId,
      invoiceId: invoice.id,
      channel: "EMAIL",
      recipient: invoice.customer_email,
      outstandingAmount: invoice.outstanding_balance,
      userId,
      schedule,
    });

    const releaseDispatch =
      await acquirePlatformFeatureDispatch("EMAIL");

    let result;

    try {
      requestStarted = true;
      result = await sendInvoiceEmail({
        to: invoice.customer_email,
        subject: `Payment reminder - Invoice ${invoice.invoice_number}`,

        text: [
          `Hello ${invoice.customer_name},`,
          "",
          `This is a reminder regarding invoice ${invoice.invoice_number}.`,
          `Invoice total: Rs. ${Number(invoice.total_amount).toFixed(2)}`,
          `Payments recorded: Rs. ${Number(invoice.total_paid).toFixed(2)}`,
          `Outstanding balance: Rs. ${Number(invoice.outstanding_balance).toFixed(2)}`,
          ...(pending?.other_count
            ? [
                "",
                `Other unpaid invoices (${pending.other_count}): Rs. ${pending.other_invoices.toFixed(2)}`,
                `Total pending balance: Rs. ${pending.total.toFixed(2)}`,
              ]
            : []),
          "",
          "Please review the attached PDF for the invoice details.",
          "",
          "Regards,",
          "Balnex",
        ].join("\n"),

        pdfBuffer,
        filename: `invoice-${invoice.invoice_number}.pdf`,
      });

      // SMTP accepted the message. Keep the trial credit consumed.
      emailAccepted = true;
    } finally {
      await releaseDispatch();
    }

    console.log(
      "Payment reminder email accepted by SMTP:",
      result.messageId
    );

    const historySaved = await finishReminder(reminderId, "SENT", {
      providerMessageId: result.messageId || null,
    });

    return reply(200, {
      success: true,
      history_saved: historySaved,
      message: `Email submitted successfully for ${invoice.customer_email}.`,
      messageId: result.messageId,
    });
  } catch (error) {
    console.error("Email reminder error:", error);

    const uncertain =
      emailAccepted || (requestStarted && !isDefiniteEmailFailure(error));

    await finishReminder(reminderId, uncertain ? "UNCERTAIN" : "FAILED", {
      error: uncertain
        ? "The mail server did not confirm whether the email was sent."
        : "The email was not sent.",
    });

    // An email that might have been sent still counts.
    if (releaseEmail && !uncertain) await releaseEmail();

    // Refund the reserved credit only if SMTP did not accept the email.
    if (trialCreditReserved && !emailAccepted) {
      try {
        await pool.execute(
          `UPDATE business_trial_usage
           SET email_reminders_used =
             GREATEST(email_reminders_used - 1, 0)
           WHERE business_id = ?
             AND trial_ends_at > NOW()`,
          [businessId]
        );
      } catch (usageError) {
        console.error(
          "Failed to refund email trial credit:",
          usageError
        );
      }
    }

    return reply(error.status || 500, {
      success: false,
      code: error.code || undefined,
      message:
        error.status === 503 || error.expose
          ? error.message
          : "Failed to send the email reminder.",
    });
  }
}

module.exports = { sendEmailReminder };
