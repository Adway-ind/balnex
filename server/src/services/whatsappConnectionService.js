const pool = require("../config/db");
const {
  getEncryptionKey,
  encryptAccessToken,
  decryptAccessToken,
} = require("./whatsappCredentials");
const { graphRequest, graphList, whatsappError } = require("./metaGraph");
const { requireTemplateTable } = require("./whatsappTemplateService");

const PHONE_FIELDS =
  "id,display_phone_number,verified_name,status,platform_type,is_on_biz_app";

// Account updates that stop sending. Shops with ERROR can check again.
// Shops with DISCONNECTED must connect again.
const ACCOUNT_EVENTS = {
  PARTNER_REMOVED: [
    "DISCONNECTED",
    "WhatsApp was disconnected from Balnex. Connect it again to send reminders.",
  ],
  ACCOUNT_DELETED: [
    "DISCONNECTED",
    "This WhatsApp Business account was deleted. Connect another account.",
  ],
  ACCOUNT_OFFBOARDED: [
    "ERROR",
    "This number was disconnected from WhatsApp's business service. Reconnect it in the WhatsApp Business app, then check again.",
  ],
  DISABLED_UPDATE: [
    "ERROR",
    "Meta reported a change that may have disabled this account. Check WhatsApp Manager, then check again.",
  ],
  ACCOUNT_RESTRICTION: [
    "ERROR",
    "Meta has restricted this account. Check WhatsApp Manager, then check again.",
  ],
};

// Updates to show as a warning, without stopping reminders.
const ACCOUNT_WARNINGS = {
  ACCOUNT_VIOLATION:
    "Meta reported a problem with this account. Check WhatsApp Manager.",
};

/**
 * Check that a number can send messages. Returns how it is connected.
 *
 * Numbers used in the WhatsApp Business app are already registered. Balnex
 * cannot register other numbers, so Meta must already show them as connected.
 */
function getConnectionMethod(phone) {
  const usesCloudApi =
    String(phone.platform_type || "").toUpperCase() === "CLOUD_API";

  if (usesCloudApi && phone.is_on_biz_app === true) return "COEXISTENCE";
  if (
    usesCloudApi &&
    String(phone.status || "").toUpperCase() === "CONNECTED"
  ) {
    return "CLOUD_API";
  }

  return null;
}

// If Meta did not say which number to use, continue only when there is one.
function choosePhone(phones, phoneNumberId) {
  if (phoneNumberId) {
    const phone = phones.find((item) => String(item.id) === phoneNumberId);

    if (!phone) {
      throw whatsappError(
        403,
        "PHONE_NUMBER_NOT_IN_WABA",
        "This phone number isn't in the WhatsApp Business account you chose.",
      );
    }

    return phone;
  }

  if (phones.length !== 1) {
    throw whatsappError(
      409,
      phones.length ? "PHONE_NUMBER_UNCLEAR" : "PHONE_NUMBER_MISSING",
      phones.length
        ? "This account has more than one number, and Meta didn't say which to use. Nothing was connected. Contact Balnex Support."
        : "This WhatsApp Business account doesn't have a phone number yet.",
    );
  }

  return phones[0];
}

async function saveConnection({
  businessId,
  userId,
  wabaId,
  phone,
  method,
  token,
  tokenExpiresAt,
}) {
  const phoneNumberId = String(phone.id);
  const encrypted = encryptAccessToken(token);
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Phone numbers are unique across all shops. Never let one shop take over
    // another shop's connection.
    const [owners] = await connection.execute(
      `SELECT business_id
         FROM business_whatsapp_connections
        WHERE phone_number_id = ?
        FOR UPDATE`,
      [phoneNumberId],
    );

    if (owners.length && Number(owners[0].business_id) !== businessId) {
      throw whatsappError(
        409,
        "WHATSAPP_NUMBER_ALREADY_CONNECTED",
        "This WhatsApp number is already connected to another Balnex shop.",
      );
    }

    const [existing] = await connection.execute(
      `SELECT id
         FROM business_whatsapp_connections
        WHERE business_id = ?
        FOR UPDATE`,
      [businessId],
    );

    const values = [
      wabaId,
      phoneNumberId,
      phone.display_phone_number || null,
      phone.verified_name || null,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      tokenExpiresAt,
      method,
      userId,
      businessId,
    ];

    if (existing.length) {
      await connection.execute(
        `UPDATE business_whatsapp_connections
            SET waba_id = ?, phone_number_id = ?, display_phone_number = ?,
                verified_name = ?, access_token_ciphertext = ?,
                access_token_iv = ?, access_token_auth_tag = ?,
                token_expires_at = ?, connection_method = ?,
                connected_by_user_id = ?, status = 'ACTIVE',
                webhook_subscribed = 1, connected_at = NOW(),
                disconnected_at = NULL, last_error = NULL
          WHERE business_id = ?`,
        values,
      );
    } else {
      await connection.execute(
        `INSERT INTO business_whatsapp_connections
           (waba_id, phone_number_id, display_phone_number, verified_name,
            access_token_ciphertext, access_token_iv, access_token_auth_tag,
            token_expires_at, connection_method, connected_by_user_id,
            business_id, status, webhook_subscribed, connected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, NOW())`,
        values,
      );
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(() => {});

    if (error.code === "ER_DUP_ENTRY") {
      throw whatsappError(
        409,
        "WHATSAPP_CONNECTION_CONFLICT",
        "This number or shop already has a WhatsApp connection. Refresh and try again.",
      );
    }

    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Finish Meta's signup: exchange the one-time code, check the account and
 * number, subscribe to updates, then save the encrypted access token.
 */
async function connectWhatsApp({
  businessId,
  userId,
  code,
  wabaId,
  phoneNumberId = "",
}) {
  if (
    !code ||
    code.length > 4096 ||
    !/^\d{5,30}$/.test(wabaId) ||
    (phoneNumberId && !/^\d{5,30}$/.test(phoneNumberId))
  ) {
    throw whatsappError(
      400,
      "INVALID_SIGNUP_PAYLOAD",
      "Meta didn't return the details Balnex needs. Start the connection again.",
    );
  }

  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;

  if (!appId || !appSecret) {
    throw whatsappError(
      503,
      "META_APP_CONFIG_MISSING",
      "Meta is not set up on the server.",
    );
  }

  // The code only works once, so check everything else before using it.
  getEncryptionKey();
  await requireTemplateTable();

  const tokenData = await graphRequest("oauth/access_token", {
    params: { client_id: appId, client_secret: appSecret, code },
  });
  const token = tokenData.access_token;

  if (!token || typeof token !== "string") {
    throw whatsappError(
      502,
      "META_TOKEN_EXCHANGE_INVALID",
      "Meta didn't return an access token. Start the connection again.",
    );
  }

  const phones = await graphList(`${wabaId}/phone_numbers`, {
    token,
    params: { fields: "id" },
  });
  const { id } = choosePhone(phones, phoneNumberId);
  const phone = await graphRequest(String(id), {
    token,
    params: { fields: PHONE_FIELDS },
  });
  const method = getConnectionMethod(phone);

  if (String(phone.id) !== String(id) || !method) {
    throw whatsappError(
      409,
      "PHONE_NUMBER_NOT_READY",
      "This number isn't ready to send messages. Use a number that's already in the WhatsApp Business app, then connect again.",
    );
  }

  // Delivery, template and account updates need this.
  const subscription = await graphRequest(`${wabaId}/subscribed_apps`, {
    token,
    method: "POST",
  });

  if (subscription.success !== true) {
    throw whatsappError(
      502,
      "META_SUBSCRIPTION_FAILED",
      "Meta couldn't turn on message updates. Start the connection again.",
    );
  }

  const expiresIn = Number(tokenData.expires_in);

  await saveConnection({
    businessId,
    userId,
    wabaId,
    phone,
    method,
    token,
    tokenExpiresAt:
      Number.isFinite(expiresIn) && expiresIn > 0
        ? new Date(Date.now() + expiresIn * 1000)
        : null,
  });
}

/**
 * Check a connection that Meta reported a problem with. Reminders can resume
 * only if its number is ready and no newer problem arrived during the check.
 */
async function checkAccount(businessId) {
  const [rows] = await pool.execute(
    `SELECT * FROM business_whatsapp_connections WHERE business_id = ? LIMIT 1`,
    [businessId],
  );
  const saved = rows[0];

  if (!saved || saved.status !== "ERROR") return;

  const phone = await graphRequest(saved.phone_number_id, {
    token: decryptAccessToken(saved),
    params: { fields: PHONE_FIELDS },
  });

  if (
    String(phone.id) !== saved.phone_number_id ||
    String(phone.status || "").toUpperCase() !== "CONNECTED" ||
    !getConnectionMethod(phone)
  ) {
    throw whatsappError(
      409,
      "PHONE_NUMBER_NOT_READY",
      "Meta says this number isn't ready yet. Check WhatsApp Manager.",
    );
  }

  await pool.execute(
    `UPDATE business_whatsapp_connections
        SET status = 'ACTIVE', last_error = NULL
      WHERE business_id = ?
        AND phone_number_id = ?
        AND status = 'ERROR'
        AND last_error <=> ?
        AND updated_at <=> ?`,
    [businessId, saved.phone_number_id, saved.last_error, saved.updated_at],
  );
}

/**
 * Apply account updates from a webhook whose signature has been verified. An
 * update from before the shop last connected is ignored, so a late message
 * cannot stop a new connection.
 */
async function applyAccountUpdates(body) {
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      if (change?.field !== "account_update") continue;

      const value = change.value || {};
      const known = Object.hasOwn(ACCOUNT_EVENTS, value.event);
      const warning = Object.hasOwn(ACCOUNT_WARNINGS, value.event);

      // For some events, entry.id is a business ID instead of the account ID.
      const wabaId = value.waba_info?.waba_id || entry.id;

      if ((!known && !warning) || !wabaId) continue;

      const seconds = Number(entry.time);
      const time =
        Number.isSafeInteger(seconds) && seconds > 0
          ? seconds
          : Math.floor(Date.now() / 1000);

      if (warning) {
        await pool.execute(
          `UPDATE business_whatsapp_connections
              SET last_error = ?
            WHERE waba_id = ?
              AND status = 'ACTIVE'
              AND (connected_at IS NULL OR UNIX_TIMESTAMP(connected_at) <= ?)`,
          [ACCOUNT_WARNINGS[value.event], String(wabaId), time],
        );
        continue;
      }

      const [status, message] = ACCOUNT_EVENTS[value.event];

      // Never move a disconnected account back to ERROR, because ERROR can be
      // cleared without connecting again. updated_at always changes here, so a
      // check that is already running cannot clear this new problem.
      await pool.execute(
        `UPDATE business_whatsapp_connections
            SET disconnected_at = IF(? = 'DISCONNECTED', NOW(), disconnected_at),
                status = ?,
                last_error = ?,
                updated_at = GREATEST(NOW(), updated_at + INTERVAL 1 SECOND)
          WHERE waba_id = ?
            AND (status <> 'DISCONNECTED' OR ? = 'DISCONNECTED')
            AND (connected_at IS NULL OR UNIX_TIMESTAMP(connected_at) <= ?)`,
        [status, status, message, String(wabaId), status, time],
      );
    }
  }
}

module.exports = {
  getConnectionMethod,
  choosePhone,
  connectWhatsApp,
  checkAccount,
  applyAccountUpdates,
};
