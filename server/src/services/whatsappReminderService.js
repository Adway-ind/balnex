const pool = require("../config/db");
const acquirePlatformFeatureDispatch = require("../middleware/platformFeatureDispatch");
const { PLAN_FEATURES, planHasFeature } = require("../config/plans");
const { decryptAccessToken } = require("./whatsappCredentials");
const { GRAPH_VERSION } = require("./metaGraph");
const {
  cleanText,
  renderTemplate,
  requireReadyTemplate,
  findReadyPdfTemplate,
} = require("./whatsappTemplateService");
const { uploadMessagePdf } = require("./whatsappMedia");
const { createInvoicePdf } = require("./invoicePdfService");
const { loadInvoiceForPdf, pdfFileName } = require("./invoicePdfData");
const {
  startReminder,
  finishReminder,
  createCallbackData,
} = require("./reminderHistoryService");

const TRIAL_WHATSAPP_LIMIT = 2;

const reply = (status, body) => ({ status, body });

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

// "15 Jan 2027". MySQL dates arrive as local midnight, or as "2027-01-15".
function formatDueDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  const [year, month, day] =
    value instanceof Date && !Number.isNaN(value.getTime())
      ? [value.getFullYear(), value.getMonth() + 1, value.getDate()]
      : match
        ? match.slice(1).map(Number)
        : [];

  return year ? `${day} ${MONTHS[month - 1]} ${year}` : null;
}

/**
 * Make the invoice's PDF and upload it to Meta for this message. Returns the
 * header parameter for the template.
 */
async function prepareInvoiceDocument({
  businessId,
  invoiceId,
  phoneNumberId,
  token,
}) {
  const loaded = await loadInvoiceForPdf(invoiceId, businessId);
  if (!loaded) throw new Error("Invoice not found for the PDF");

  const buffer = await createInvoicePdf(loaded.invoice, loaded.items, null);
  const filename = pdfFileName(loaded.invoice);
  const id = await uploadMessagePdf({
    phoneNumberId,
    token,
    buffer,
    fileName: filename,
  });

  return { type: "document", document: { id, filename } };
}

// Return a trial credit when Meta did not accept the message.
async function releaseTrialCredit(businessId) {
  await pool.execute(
    `UPDATE business_trial_usage
     SET whatsapp_reminders_used =
       GREATEST(whatsapp_reminders_used - 1, 0)
     WHERE business_id = ?
       AND trial_ends_at > NOW()`,
    [businessId],
  );
}

/**
 * Check and send one WhatsApp reminder. Used for manual and automatic
 * reminders. Returns the HTTP status and body for the result. `schedule` is
 * only set for automatic reminders.
 */
async function sendWhatsAppReminder({
  businessId,
  invoiceId,
  userId = null,
  schedule = null,
}) {
  let trialCreditReserved = false;
  let metaAccepted = false;
  let reminderId = null;
  let requestStarted = false;

  try {
    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
      return reply(400, {
        success: false,
        message: "Invalid invoice ID",
      });
    }

    // Verify the invoice belongs to the authenticated business.
    const [invoices] = await pool.execute(
      `SELECT
       i.id AS invoice_id,
       i.invoice_number,
        i.total_amount,
        i.status,
       c.id AS customer_id,
       c.name AS customer_name,
       c.phone AS customer_phone,
       c.whatsapp_consent,
       b.name AS business_name,
       COALESCE(i.due_date, i.invoice_date) AS due_date,
       COALESCE(p.total_paid, 0) AS total_paid
     FROM invoices i
     JOIN businesses b ON b.id = i.business_id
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
       AND i.business_id = ?`,
      [invoiceId, businessId],
    );

    if (!invoices.length) {
      return reply(404, {
        success: false,
        message: "Invoice not found",
      });
    }

    const invoice = invoices[0];

    if (
      String(invoice.status || "")
        .trim()
        .toUpperCase() === "CANCELLED"
    ) {
      return reply(409, {
        success: false,
        code: "INVOICE_CANCELLED",
        message: "Payment reminders cannot be sent for a cancelled invoice.",
      });
    }
    const outstanding = Number(
      (Number(invoice.total_amount) - Number(invoice.total_paid)).toFixed(2),
    );

    if (!Number.isFinite(outstanding) || outstanding <= 0) {
      return reply(400, {
        success: false,
        message:
          Number.isFinite(outstanding) && outstanding <= 0
            ? "This invoice has no outstanding balance"
            : "Could not calculate the outstanding balance",
      });
    }

    if (Number(invoice.whatsapp_consent) !== 1) {
      return reply(400, {
        success: false,
        message: "Customer has not given WhatsApp consent",
      });
    }

    const recipient = String(invoice.customer_phone || "").replace(/\D/g, "");

    if (!/^\d{8,15}$/.test(recipient)) {
      return reply(400, {
        success: false,
        message: "Customer phone number must include the country code",
      });
    }

    // Resolve WhatsApp credentials strictly from the authenticated business.
    // Never fall back to shared .env access tokens for customer reminders.
    const [connectionRows] = await pool.execute(
      `SELECT status, phone_number_id, access_token_ciphertext,
              access_token_iv, access_token_auth_tag, token_expires_at
       FROM business_whatsapp_connections
       WHERE business_id = ?
       LIMIT 1`,
      [businessId],
    );

    const whatsappConnection = connectionRows[0];

    if (!whatsappConnection || whatsappConnection.status !== "ACTIVE") {
      return reply(409, {
        success: false,
        code: "WHATSAPP_NOT_CONNECTED",
        message: "Connect your business WhatsApp account before sending reminders.",
      });
    }

    if (
      whatsappConnection.token_expires_at &&
      new Date(whatsappConnection.token_expires_at).getTime() <= Date.now()
    ) {
      return reply(409, {
        success: false,
        code: "WHATSAPP_TOKEN_EXPIRED",
        message: "Your WhatsApp connection has expired. Reconnect your WhatsApp account.",
      });
    }

    const token = decryptAccessToken(whatsappConnection);
    const phoneNumberId = String(whatsappConnection.phone_number_id || "");

    if (!token || !phoneNumberId) {
      return reply(409, {
        success: false,
        code: "WHATSAPP_CONNECTION_INCOMPLETE",
        message: "Your WhatsApp connection is incomplete. Reconnect your WhatsApp account.",
      });
    }

    // Verify the latest subscription and its actual expiry time.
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
     JOIN subscription_plans sp ON sp.id = bs.plan_id
     WHERE bs.business_id = (SELECT COALESCE(billing_business_id, id) FROM businesses WHERE id = ?)
     ORDER BY bs.created_at DESC, bs.id DESC
     LIMIT 1`,
      [businessId],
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
        code: "SUBSCRIPTION_INACTIVE",
        message:
          "Your subscription has expired or is inactive. Please renew your subscription to continue.",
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

    // The order must match the template text, which has been checked.
    // {{1}} customer name
    // {{2}} shop name, since each shop sends from its own number
    // {{3}} invoice number
    // {{4}} outstanding balance
    // {{5}} due date (the invoice date if it has none)
    const values = [
      cleanText(invoice.customer_name),
      cleanText(invoice.business_name),
      cleanText(invoice.invoice_number),
      `₹${outstanding.toFixed(2)}`,
      formatDueDate(invoice.due_date),
    ];

    // Meta rejects a template with an empty value.
    if (values.some((value) => !value)) {
      return reply(400, {
        success: false,
        code: "REMINDER_DETAILS_MISSING",
        message:
          "This reminder needs your business name, the customer's name, the invoice number and a due date.",
      });
    }

    // Check this before using a trial credit. Nothing is sent unless Meta has
    // approved this shop's template. The one with the invoice PDF is used
    // once it's approved; until then the reminder goes out as text.
    let template =
      (await findReadyPdfTemplate(businessId)) ||
      (await requireReadyTemplate(businessId));

    if (trialActive) {
      // Atomically reserve one of the two trial credits.
      const [usageResult] = await pool.execute(
        `UPDATE business_trial_usage
       SET whatsapp_reminders_used =
         whatsapp_reminders_used + 1
       WHERE business_id = ?
         AND trial_starts_at <= NOW()
         AND trial_ends_at > NOW()
         AND whatsapp_reminders_used < ?`,
        [businessId, TRIAL_WHATSAPP_LIMIT],
      );

      if (usageResult.affectedRows !== 1) {
        return reply(403, {
          success: false,
          code: "TRIAL_WHATSAPP_LIMIT_REACHED",
          message:
            "Your trial includes only two WhatsApp reminders. Upgrade your plan to send more.",
        });
      }

      trialCreditReserved = true;
    } else if (
      !planHasFeature(subscription, PLAN_FEATURES.WHATSAPP)
    ) {
      return reply(403, {
        success: false,
        code: "WHATSAPP_UPGRADE_REQUIRED",
        message:
          "WhatsApp reminders are unavailable on your current plan. Upgrade your plan to continue.",
      });
    }

    // A PDF that can't be made or uploaded must not stop the reminder.
    let documentParameter = null;

    if (template.kind === "PDF") {
      try {
        documentParameter = await prepareInvoiceDocument({
          businessId,
          invoiceId,
          phoneNumberId,
          token,
        });
      } catch (error) {
        console.error("WhatsApp reminder PDF failed, sending text only:", {
          businessId,
          invoiceId,
          message: error.message,
          metaCode: error.metaCode,
        });
        template = await requireReadyTemplate(businessId);
      }
    }

    const components = [
      {
        type: "body",
        parameters: values.map((text) => ({ type: "text", text })),
      },
    ];

    if (documentParameter) {
      components.unshift({ type: "header", parameters: [documentParameter] });
    }

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "template",
      template: {
        name: template.name,
        language: {
          code: template.language,
        },
        components,
      },
    };

    // Saved before sending, so an interrupted send still appears in history.
    reminderId = await startReminder({
      businessId,
      invoiceId,
      channel: "WHATSAPP",
      recipient,
      outstandingAmount: outstanding,
      providerAccountId: phoneNumberId,
      userId,
      schedule,
    });

    payload.biz_opaque_callback_data = createCallbackData(reminderId);

    let apiResponse;
    let apiData;

    const releaseDispatch = await acquirePlatformFeatureDispatch("WHATSAPP", {
      businessId,
    });

    try {
      requestStarted = true;
      apiResponse = await fetch(
        `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30000),
        },
      );

      // Set before reading the body: a bad body does not undo acceptance.
      if (apiResponse.ok) {
        metaAccepted = true;
      }

      apiData = await apiResponse.json();
    } finally {
      await releaseDispatch();
    }

    if (!apiResponse.ok) {
      console.error(
        "WhatsApp API rejected reminder:",
        apiData.error?.code,
        apiData.error?.message,
      );

      // A 4xx response is a clear rejection. After a 5xx response, the
      // message may still have been sent.
      await finishReminder(
        reminderId,
        apiResponse.status < 500 ? "FAILED" : "UNCERTAIN",
        {
          error:
            apiData.error?.message || "WhatsApp did not accept the reminder.",
        },
      );

      // Meta rejected the message, so return the reserved trial credit.
      if (trialCreditReserved) {
        await releaseTrialCredit(businessId);
        trialCreditReserved = false;
      }

      return reply(502, {
        success: false,
        message:
          apiData.error?.message ||
          "WhatsApp rejected the reminder. Check the API configuration and template approval.",
        code: apiData.error?.code || null,
      });
    }

    // Meta accepted the request. Do not refund this credit even if
    // later logging fails. Acceptance does not confirm delivery.

    const messageId = apiData.messages?.[0]?.id;

    if (!messageId) {
      await finishReminder(reminderId, "UNCERTAIN", {
        error: "Meta accepted the request without returning a message ID.",
      });

      return reply(502, {
        success: false,
        message:
          "Meta responded successfully but did not return a message ID. Check the WhatsApp logs before retrying.",
      });
    }

    const pdfAttached = Boolean(documentParameter);
    const message = renderTemplate(values, pdfAttached ? "PDF" : "TEXT");

    const historySaved = await finishReminder(reminderId, "SENT", {
      providerMessageId: messageId,
    });

    return reply(201, {
      success: true,
      message: pdfAttached
        ? "WhatsApp accepted the reminder with the invoice PDF for sending"
        : "WhatsApp accepted the reminder for sending",
      data: {
        log_id: reminderId,
        history_saved: historySaved,
        customer_name: invoice.customer_name,
        customer_phone: invoice.customer_phone,
        invoice_number: invoice.invoice_number,
        outstanding_balance: outstanding.toFixed(2),
        status: "SENT",
        whatsapp_message_id: messageId,
        reminder_message: message,
        pdf_attached: pdfAttached,
        delivery_confirmed: false,
      },
    });
  } catch (error) {
    console.error("WhatsApp reminder error:", error.message);

    // Does nothing if the outcome has already been recorded.
    await finishReminder(
      reminderId,
      requestStarted ? "UNCERTAIN" : "FAILED",
      {
        error: requestStarted
          ? "WhatsApp did not confirm whether the message was sent."
          : "The reminder was not sent.",
      },
    );

    // Refund only when a trial credit was reserved but Meta did not accept.
    if (trialCreditReserved && !metaAccepted) {
      try {
        await releaseTrialCredit(businessId);
      } catch (usageError) {
        console.error(
          "Failed to refund WhatsApp trial credit:",
          usageError.message,
        );
      }
    }

    return reply(error.status || 500, {
      success: false,
      code: error.code || undefined,
      message:
        error.status === 503 || error.expose
          ? error.message
          : "Failed to send WhatsApp reminder",
    });
  }
}

module.exports = { sendWhatsAppReminder, formatDueDate };
