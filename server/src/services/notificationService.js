
const pool = require("../config/db");
const { sendNotificationEmail } = require("./emailService");

/**
 * Create an in-app notification for one user.
 * Optionally send an email and record its delivery status.
 */
async function createNotification({
  businessId,
  userId,
  category,
  notificationType,
  priority = "NORMAL",
  title,
  message,
  actionUrl = null,
  dedupeKey = null,
  sendEmail = false,
}) {
  if (!businessId || !userId || !category || !notificationType ||
      !title || !message) {
    throw new Error("Missing required notification fields.");
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Verify that the recipient belongs to this business.
    const [users] = await connection.execute(
      `SELECT id, email, name
       FROM users
       WHERE id = ?
         AND business_id = (SELECT COALESCE(billing_business_id, id)
                              FROM businesses WHERE id = ?)
       LIMIT 1`,
      [userId, businessId],
    );

    if (!users.length) {
      throw new Error("Notification recipient not found.");
    }

    const recipient = users[0];

    let notificationId;

    try {
      const [result] = await connection.execute(
        `INSERT INTO notifications (
          business_id,
          user_id,
          category,
          notification_type,
          priority,
          title,
          message,
          action_url,
          dedupe_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          businessId,
          userId,
          category,
          notificationType,
          priority,
          title,
          message,
          actionUrl,
          dedupeKey,
        ],
      );

      notificationId = result.insertId;
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY" && dedupeKey) {
        await connection.rollback();

        return {
          success: true,
          duplicate: true,
          message: "Notification already exists.",
        };
      }

      throw error;
    }

    let deliveryId = null;

    if (sendEmail && recipient.email) {
      const [delivery] = await connection.execute(
        `INSERT INTO notification_deliveries (
          notification_id,
          channel,
          recipient,
          status,
          next_attempt_at
        ) VALUES (?, 'EMAIL', ?, 'PENDING', NOW())`,
        [notificationId, recipient.email],
      );

      deliveryId = delivery.insertId;
    }

    await connection.commit();

    // Email delivery happens after the database transaction.
    // A failed email does not remove the in-app notification.
    if (deliveryId) {
      await deliverNotificationEmail({
        deliveryId,
        notificationId,
        recipient: recipient.email,
        recipientName: recipient.name,
        title,
        message,
      });
    }

    return {
      success: true,
      notificationId,
      emailQueued: Boolean(deliveryId),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Send email for a notification and update delivery status.
 */
async function deliverNotificationEmail({
  deliveryId,
  notificationId,
  recipient,
  recipientName,
  title,
  message,
}) {
  try {
    await pool.execute(
      `UPDATE notification_deliveries
       SET status = 'PROCESSING',
           attempts = attempts + 1
       WHERE id = ? AND status = 'PENDING'`,
      [deliveryId],
    );

    const result = await sendNotificationEmail({
      to: recipient,
      subject: title,
      text: `Hello ${recipientName || ""},\n\n${message}\n\nRegards,\nBalnex Team`,
    });

    if (result.rejected?.length) {
      throw new Error("SMTP rejected the notification recipient.");
    }

    await pool.execute(
      `UPDATE notification_deliveries
       SET status = 'SENT',
           sent_at = NOW(),
           provider_message_id = ?,
           last_error = NULL
       WHERE id = ?`,
      [result.messageId || null, deliveryId],
    );

    return { success: true };
  } catch (error) {
    await pool.execute(
      `UPDATE notification_deliveries
       SET status = 'FAILED',
           last_error = ?
       WHERE id = ?`,
      [String(error.message || "Email delivery failed").slice(0, 1000), deliveryId],
    );

    console.error("[Notification Email Error]", {
      notificationId,
      deliveryId,
      message: error.message,
    });

    return { success: false, error: error.message };
  }
}

/**
 * Create notifications for every user in one business.
 */
async function notifyBusinessUsers({
  businessId,
  category,
  notificationType,
  priority = "NORMAL",
  title,
  message,
  actionUrl = null,
  sendEmail = false,
}) {
  const [users] = await pool.execute(
    `SELECT id
     FROM users
     WHERE business_id = (SELECT COALESCE(billing_business_id, id)
                            FROM businesses WHERE id = ?)
     ORDER BY id`,
    [businessId],
  );

  const results = [];

  for (const user of users) {
    const result = await createNotification({
      businessId,
      userId: user.id,
      category,
      notificationType,
      priority,
      title,
      message,
      actionUrl,
      sendEmail,
    });

    results.push({
      userId: user.id,
      ...result,
    });
  }

  return results;
}

module.exports = {
  createNotification,
  notifyBusinessUsers,
  deliverNotificationEmail,
};
