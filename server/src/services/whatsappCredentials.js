const crypto = require("crypto");

function getEncryptionKey() {
  const encoded = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  if (!encoded) {
    const error = new Error("WhatsApp token encryption is not configured");
    error.status = 503;
    error.code = "WHATSAPP_ENCRYPTION_NOT_CONFIGURED";
    throw error;
  }

  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    const error = new Error("WhatsApp token encryption key must decode to exactly 32 bytes");
    error.status = 500;
    error.code = "WHATSAPP_ENCRYPTION_KEY_INVALID";
    throw error;
  }
  return key;
}

function encryptAccessToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(token), "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptAccessToken(row) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(row.access_token_iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(row.access_token_auth_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.access_token_ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

module.exports = {
  getEncryptionKey,
  encryptAccessToken,
  decryptAccessToken,
};
