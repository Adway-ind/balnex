const pool = require("../config/db");
const { sendNotificationEmail } = require("./emailService");
const { createNotification } = require("./notificationService");

const TOPICS = ["BILLING", "INVOICES", "REMINDERS", "ACCOUNT", "OTHER"];
const STATUSES = ["NEW", "OPEN", "WAITING_ON_SHOP", "RESOLVED"];
const PRIORITIES = ["LOW", "NORMAL", "HIGH"];
const TOPIC_NAMES = {
  BILLING: "Billing and subscription",
  INVOICES: "Invoices and GST",
  REMINDERS: "Reminders and WhatsApp",
  ACCOUNT: "Login and account",
  OTHER: "Something else",
};

const MAX_SUBJECT = 150;
const MAX_MESSAGE = 5000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// A shop can't flood the queue: open requests and new requests a day.
const MAX_OPEN_PER_SHOP = 10;
const MAX_NEW_PER_DAY = 20;

function readId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Trimmed text, or null when it's missing, not text or too long. */
function readText(value, max) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n/g, "\n").trim();
  return text && text.length <= max ? text : null;
}

/**
 * A screenshot sent as base64, with or without a data: prefix. The type is
 * read from the file's first bytes, never from what the sender claims.
 * Returns { attachment } when there's a valid one, {} when there's none, or
 * { error } when it's not allowed.
 */
function readAttachment(value) {
  if (value === undefined || value === null || value === "") return {};
  const raw = typeof value === "object" ? value.data : value;
  if (typeof raw !== "string") return { error: "The screenshot couldn't be read." };

  const base64 = raw.replace(/^data:[a-z/+.-]+;base64,/i, "").replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    return { error: "The screenshot couldn't be read." };
  }
  if (base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) {
    return { error: "The screenshot must be 2 MB or smaller." };
  }

  const data = Buffer.from(base64, "base64");
  if (!data.length) return { error: "The screenshot couldn't be read." };
  if (data.length > MAX_IMAGE_BYTES) {
    return { error: "The screenshot must be 2 MB or smaller." };
  }

  const mimeType = imageType(data);
  if (!mimeType) {
    return { error: "Only PNG, JPEG or WebP screenshots can be added." };
  }
  return { attachment: { data, mimeType, size: data.length } };
}

function imageType(data) {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    data.length >= 12 &&
    data.toString("latin1", 0, 4) === "RIFF" &&
    data.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

async function saveAttachment(connection, messageId, attachment) {
  if (!attachment) return null;
  const [result] = await connection.execute(
    `INSERT INTO support_attachments (message_id, mime_type, size_bytes, data)
     VALUES (?, ?, ?, ?)`,
    [messageId, attachment.mimeType, attachment.size, attachment.data],
  );
  return result.insertId;
}

/** Messages of some tickets, oldest first, with their screenshot's id. */
async function loadMessages(ticketId, { includeInternal }) {
  const [rows] = await pool.execute(
    `SELECT m.id, m.author_type, m.is_internal, m.body, m.created_at,
            CASE WHEN m.author_type = 'ADMIN' THEN pa.name ELSE u.name END AS author_name,
            a.id AS attachment_id, a.mime_type AS attachment_type,
            a.size_bytes AS attachment_size
       FROM support_messages m
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN platform_admins pa ON pa.id = m.platform_admin_id
       LEFT JOIN support_attachments a ON a.message_id = m.id
      WHERE m.ticket_id = ?
        ${includeInternal ? "" : "AND m.is_internal = 0"}
      ORDER BY m.id`,
    [ticketId],
  );
  return rows.map((row) => ({
    id: row.id,
    author: row.author_type,
    // Shops see "Balnex Support", not which admin wrote it.
    authorName:
      row.author_type === "ADMIN" && !includeInternal
        ? "Balnex Support"
        : row.author_name || (row.author_type === "ADMIN" ? "Balnex Support" : "Shop"),
    internal: Boolean(row.is_internal),
    body: row.body,
    createdAt: row.created_at,
    attachment: row.attachment_id
      ? { id: row.attachment_id, type: row.attachment_type, size: row.attachment_size }
      : null,
  }));
}

async function loadAttachment(attachmentId) {
  const [rows] = await pool.execute(
    `SELECT a.id, a.mime_type, a.data, t.business_id, m.is_internal
       FROM support_attachments a
       JOIN support_messages m ON m.id = a.message_id
       JOIN support_tickets t ON t.id = m.ticket_id
      WHERE a.id = ?
      LIMIT 1`,
    [attachmentId],
  );
  return rows[0] || null;
}

/** Email the admins who can answer support about a new request. */
async function emailSupportAdmins({ ticketId, businessName, topic, subject }) {
  try {
    const [admins] = await pool.execute(
      `SELECT DISTINCT pa.email
         FROM platform_admins pa
         JOIN platform_admin_role_assignments a ON a.platform_admin_id = pa.id
         JOIN admin_role_permissions rp ON rp.role_id = a.role_id
         JOIN admin_permissions p ON p.id = rp.permission_id
        WHERE p.permission_key = 'support.manage'
          AND pa.status = 'ACTIVE'`,
    );
    for (const admin of admins) {
      await sendNotificationEmail({
        to: admin.email,
        subject: `[Balnex Support] #${ticketId} ${subject}`,
        text: [
          `${businessName || "A shop"} sent a new support request.`,
          "",
          `Request: #${ticketId}`,
          `Topic: ${TOPIC_NAMES[topic] || topic}`,
          `Subject: ${subject}`,
          "",
          "Open the Support page in the Balnex admin panel to answer it.",
        ].join("\n"),
      }).catch((error) => {
        console.error("[Support] Admin email failed:", error.message);
      });
    }
  } catch (error) {
    console.error("[Support] Admin email lookup failed:", error.message);
  }
}

/** Tell the shop, in Balnex and by email, that support has replied. */
async function notifyShopOfReply({ ticket, preview }) {
  if (!ticket.created_by_user_id) return;
  try {
    await createNotification({
      businessId: ticket.business_id,
      userId: ticket.created_by_user_id,
      category: "SUPPORT",
      notificationType: "SUPPORT_REPLY",
      title: `Balnex Support replied to #${ticket.id}`,
      message: `${ticket.subject}\n\n${preview.length > 300 ? `${preview.slice(0, 297)}...` : preview}\n\nOpen Help and support in Balnex to reply.`,
      actionUrl: `/support?ticket=${ticket.id}`,
      sendEmail: true,
    });
  } catch (error) {
    console.error("[Support] Shop notification failed:", error.message);
  }
}

module.exports = {
  TOPICS,
  STATUSES,
  PRIORITIES,
  MAX_SUBJECT,
  MAX_MESSAGE,
  MAX_OPEN_PER_SHOP,
  MAX_NEW_PER_DAY,
  readId,
  readText,
  readAttachment,
  saveAttachment,
  loadMessages,
  loadAttachment,
  emailSupportAdmins,
  notifyShopOfReply,
};
