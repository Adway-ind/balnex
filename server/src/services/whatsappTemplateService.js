const pool = require("../config/db");
const { decryptAccessToken } = require("./whatsappCredentials");
const { graphRequest, graphList, whatsappError } = require("./metaGraph");
const { uploadTemplateSample } = require("./whatsappMedia");

// Each shop sends from its own number, so the message names the shop.
// The variables must stay in this order: customer, shop, invoice, balance,
// due date. If this text changes, also change WHATSAPP_TEMPLATE_NAME, because
// Balnex only uses a template whose text matches exactly.
const TEMPLATE_BODY =
  "Hello {{1}}, this is a payment reminder from {{2}} for invoice {{3}}. " +
  "The balance due is {{4}}, due on {{5}}. If you have already paid, " +
  "please ignore this message or contact us. Thank you.";
const TEMPLATE_EXAMPLE = [
  "Asha",
  "Sri Lakshmi Textiles",
  "INV-1001",
  "₹500.00",
  "15 Jan 2027",
];

// The same reminder with the invoice PDF attached as a document header. Same
// variables, same order. If this text changes, also change the PDF template's
// name, for the same reason as above.
const PDF_TEMPLATE_BODY =
  "Hello {{1}}, this is a payment reminder from {{2}} for invoice {{3}}. " +
  "The balance due is {{4}}, due on {{5}}. The invoice is attached. If you " +
  "have already paid, please ignore this message or contact us. Thank you.";

const BODIES = { TEXT: TEMPLATE_BODY, PDF: PDF_TEMPLATE_BODY };
const KINDS = Object.keys(BODIES);

// Ask Meta again when a saved approval is this old.
const APPROVAL_HOURS = 24;

// Wait this long before asking again about a template that is not ready.
const RETRY_MINUTES = 5;

const MAX_SAVE_ATTEMPTS = 3;

const TEMPLATE_EVENTS = new Set([
  "message_template_status_update",
  "template_category_update",
  "message_template_quality_update",
]);

function requireKind(kind) {
  if (!KINDS.includes(kind)) throw new Error(`Unknown template kind: ${kind}`);
}

// The PDF template is named after the text one unless the server sets a name.
function getTemplateConfig(kind = "TEXT") {
  requireKind(kind);
  const textName = process.env.WHATSAPP_TEMPLATE_NAME;
  const name =
    kind === "PDF"
      ? process.env.WHATSAPP_PDF_TEMPLATE_NAME || (textName && `${textName}_pdf`)
      : textName;

  if (!name) {
    throw whatsappError(
      503,
      "WHATSAPP_TEMPLATE_NOT_CONFIGURED",
      "WhatsApp reminder template is not configured on the server.",
    );
  }

  return {
    kind,
    name,
    language: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en",
  };
}

// Meta uses both en_US and en-US.
const sameLanguage = (a, b) =>
  String(a).replace("-", "_").toLowerCase() ===
  String(b).replace("-", "_").toLowerCase();

const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const renderTemplate = (values, kind = "TEXT") =>
  BODIES[kind].replace(/\{\{(\d)\}\}/g, (match, n) => values[Number(n) - 1]);

/**
 * Decide whether a template from Meta can be used.
 *
 * Only APPROVED can be used. The text must match exactly, because the same
 * variables in a different order would send customers wrong information.
 */
function getTemplateState(template, kind = "TEXT") {
  requireKind(kind);
  const components = Array.isArray(template.components)
    ? template.components
    : [];
  const type = (component) => String(component?.type).toUpperCase();

  // A PDF template has exactly a document header, then the body.
  const header = kind === "PDF" ? components[0] : null;
  const body = kind === "PDF" ? components[1] : components[0];
  const matches =
    components.length === (kind === "PDF" ? 2 : 1) &&
    (!header ||
      (type(header) === "HEADER" &&
        String(header.format).toUpperCase() === "DOCUMENT")) &&
    type(body) === "BODY" &&
    cleanText(body.text) === BODIES[kind] &&
    (!template.parameter_format ||
      String(template.parameter_format).toUpperCase() === "POSITIONAL");

  if (!matches) return "CONTENT_MISMATCH";

  const status = String(template.status || "NEEDS_CHECK").toUpperCase();
  if (status !== "APPROVED") return status;

  return String(template.category).toUpperCase() === "UTILITY"
    ? "APPROVED"
    : "WRONG_CATEGORY";
}

// Before migrations 005 and 023, WhatsApp setup and sending must stay blocked.
function toSetupError(error) {
  return ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(error.code)
    ? whatsappError(
        503,
        "WHATSAPP_SETUP_NOT_READY",
        "WhatsApp setup isn't ready yet. Run the WhatsApp templates migrations.",
      )
    : error;
}

async function requireTemplateTable() {
  try {
    await pool.execute(
      "SELECT template_kind FROM business_whatsapp_templates LIMIT 1",
    );
  } catch (error) {
    throw toSetupError(error);
  }
}

async function loadConnection(businessId) {
  const [rows] = await pool.execute(
    `SELECT business_id, waba_id, status, access_token_ciphertext,
            access_token_iv, access_token_auth_tag
       FROM business_whatsapp_connections
      WHERE business_id = ?
      LIMIT 1`,
    [businessId],
  );

  if (!rows[0] || rows[0].status !== "ACTIVE") {
    throw whatsappError(
      409,
      "WHATSAPP_NOT_CONNECTED",
      "Connect your WhatsApp Business account first.",
    );
  }

  return {
    businessId: rows[0].business_id,
    wabaId: rows[0].waba_id,
    token: decryptAccessToken(rows[0]),
  };
}

async function getSavedTemplate(businessId, kind = "TEXT") {
  requireKind(kind);

  try {
    const [rows] = await pool.execute(
      `SELECT t.*,
              t.template_checked_at >
                NOW() - INTERVAL ${APPROVAL_HOURS} HOUR AS approval_fresh,
              t.template_checked_at >
                NOW() - INTERVAL ${RETRY_MINUTES} MINUTE AS checked_recently
         FROM business_whatsapp_templates t
         JOIN business_whatsapp_connections c
           ON c.business_id = t.business_id
          AND c.waba_id = t.waba_id
        WHERE t.business_id = ? AND t.template_kind = ?
        LIMIT 1`,
      [businessId, kind],
    );

    return rows[0] || null;
  } catch (error) {
    throw toSetupError(error);
  }
}

// Create this shop's row. Start again if its account or template has changed.
async function prepareRow({ businessId, wabaId }, { kind, name, language }) {
  try {
    // MySQL sets these values from left to right, so the values being compared
    // must be updated last.
    await pool.execute(
      `INSERT INTO business_whatsapp_templates
         (business_id, template_kind, waba_id, template_name,
          template_language)
       SELECT business_id, ?, waba_id, ?, ?
         FROM business_whatsapp_connections
        WHERE business_id = ? AND waba_id = ?
       ON DUPLICATE KEY UPDATE
         revision = IF(
           business_whatsapp_templates.waba_id = VALUES(waba_id)
             AND template_name = VALUES(template_name)
             AND template_language = VALUES(template_language),
           revision, revision + 1
         ),
         template_status = IF(
           business_whatsapp_templates.waba_id = VALUES(waba_id)
             AND template_name = VALUES(template_name)
             AND template_language = VALUES(template_language),
           template_status, 'NEEDS_CHECK'
         ),
         waba_id = VALUES(waba_id),
         template_name = VALUES(template_name),
         template_language = VALUES(template_language)`,
      [kind, name, language, businessId, wabaId],
    );
  } catch (error) {
    throw toSetupError(error);
  }

  const saved = await getSavedTemplate(businessId, kind);

  if (!saved || saved.waba_id !== wabaId) {
    throw whatsappError(
      409,
      "WHATSAPP_CONNECTION_CHANGED",
      "The WhatsApp connection has just changed. Try again.",
    );
  }

  return saved;
}

async function findTemplate({ wabaId, token }, { name, language }) {
  const templates = await graphList(`${wabaId}/message_templates`, {
    token,
    params: {
      name,
      fields:
        "id,name,language,status,category,components,parameter_format,rejected_reason",
    },
  });

  // Meta's name filter may also return similar names.
  return (
    templates.find(
      (item) => item.name === name && sameLanguage(item.language, language),
    ) || null
  );
}

async function createTemplate(connection, config) {
  const components = [
    {
      type: "BODY",
      text: BODIES[config.kind],
      example: { body_text: [TEMPLATE_EXAMPLE] },
    },
  ];

  // Meta needs a sample document to review a template with a PDF header.
  if (config.kind === "PDF") {
    const handle = await uploadTemplateSample(connection.token);

    components.unshift({
      type: "HEADER",
      format: "DOCUMENT",
      example: { header_handle: [handle] },
    });
  }

  try {
    const created = await graphRequest(
      `${connection.wabaId}/message_templates`,
      {
        token: connection.token,
        method: "POST",
        body: {
          name: config.name,
          language: config.language,
          category: "UTILITY",
          parameter_format: "POSITIONAL",
          // Never let Meta turn a payment reminder into a marketing message.
          allow_category_change: false,
          components,
        },
      },
    );

    return { ...created, components };
  } catch (error) {
    // The reply may have been lost, or another request may have created it.
    const existing = await findTemplate(connection, config);

    if (existing) return existing;
    throw error;
  }
}

/**
 * Ask Meta about this shop's template and save the answer. With `create`, also
 * create the template if it does not exist.
 */
async function checkTemplate({ businessId, create = false, kind = "TEXT" }) {
  const config = getTemplateConfig(kind);
  const connection = await loadConnection(businessId);

  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
    const saved = await prepareRow(connection, config);

    let template = await findTemplate(connection, config);
    if (!template && create) {
      template = await createTemplate(connection, config);
    }

    const state = template ? getTemplateState(template, kind) : "NOT_CREATED";
    const reason = template?.rejected_reason;

    const [result] = await pool.execute(
      `UPDATE business_whatsapp_templates
          SET template_id = ?,
              template_status = ?,
              template_category = ?,
              template_reason = ?,
              template_checked_at = NOW(),
              revision = revision + 1
        WHERE business_id = ? AND template_kind = ? AND waba_id = ?
          AND revision = ?`,
      [
        template?.id ? String(template.id) : null,
        state.slice(0, 32),
        template?.category ? String(template.category).slice(0, 32) : null,
        reason && reason !== "NONE" ? String(reason).slice(0, 255) : null,
        businessId,
        kind,
        connection.wabaId,
        saved.revision,
      ],
    );

    // If an update arrived during this check, ask Meta again.
    if (result.affectedRows === 1) return state;
  }

  throw whatsappError(
    409,
    "WHATSAPP_TEMPLATE_CHANGED",
    "The WhatsApp template is being updated. Try again in a moment.",
  );
}

function notReady(status) {
  return whatsappError(
    409,
    "WHATSAPP_TEMPLATE_NOT_READY",
    status === "PENDING"
      ? "Meta is still reviewing your WhatsApp reminder message. Check WhatsApp settings for updates."
      : "Your WhatsApp reminder message isn't ready. Check WhatsApp settings.",
  );
}

/**
 * Return the template to send, or throw an error that stops the reminder. If
 * Meta cannot confirm that the template is ready, nothing is sent.
 */
async function requireReadyTemplate(businessId, kind = "TEXT") {
  const config = getTemplateConfig(kind);
  const saved = await getSavedTemplate(businessId, kind);

  if (
    saved &&
    saved.template_name === config.name &&
    sameLanguage(saved.template_language, config.language)
  ) {
    const approved = saved.template_status === "APPROVED";

    if (approved && Number(saved.approval_fresh) === 1) return config;

    if (
      !approved &&
      saved.template_status !== "NEEDS_CHECK" &&
      Number(saved.checked_recently) === 1
    ) {
      throw notReady(saved.template_status);
    }
  }

  let state;

  try {
    state = await checkTemplate({ businessId, kind });
  } catch (error) {
    if (error.expose) throw error;

    console.error("WhatsApp template check failed:", {
      businessId,
      kind,
      message: error.message,
      metaCode: error.metaCode,
    });
    throw whatsappError(
      503,
      "WHATSAPP_TEMPLATE_CHECK_FAILED",
      "Balnex couldn't check your WhatsApp reminder message with Meta, so nothing was sent. Try again later.",
    );
  }

  if (state !== "APPROVED") throw notReady(state);

  return config;
}

/**
 * Return the PDF template if Meta has approved it, or null. Never throws, so
 * the reminder can go out as text while the PDF template isn't ready.
 */
async function findReadyPdfTemplate(businessId) {
  try {
    return await requireReadyTemplate(businessId, "PDF");
  } catch (error) {
    if (!error.expose) {
      console.error("WhatsApp PDF template check failed:", {
        businessId,
        message: error.message,
      });
    }

    return null;
  }
}

/**
 * Apply template updates from a webhook whose signature has been verified.
 *
 * Updates can arrive late or out of order, so their status is never trusted.
 * Each one stops sending until Balnex has asked Meta for the current status.
 */
async function applyTemplateUpdates(body) {
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const name = change?.value?.message_template_name;

      if (
        !TEMPLATE_EVENTS.has(change?.field) ||
        typeof name !== "string" ||
        !entry.id
      ) {
        continue;
      }

      await pool.execute(
        `UPDATE business_whatsapp_templates
            SET template_status = 'NEEDS_CHECK',
                template_checked_at = NULL,
                revision = revision + 1
          WHERE waba_id = ? AND template_name = ?`,
        [String(entry.id), name],
      );
    }
  }
}

module.exports = {
  TEMPLATE_BODY,
  PDF_TEMPLATE_BODY,
  KINDS,
  cleanText,
  renderTemplate,
  getTemplateState,
  requireTemplateTable,
  getSavedTemplate,
  checkTemplate,
  requireReadyTemplate,
  findReadyPdfTemplate,
  applyTemplateUpdates,
};
