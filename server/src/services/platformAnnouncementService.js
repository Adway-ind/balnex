const pool = require("../config/db");
const { deliverNotificationEmail } = require("./notificationService");

const ALLOWED_AUDIENCES = ["ALL", "SELECTED", "PLAN", "INDIVIDUAL"];
const ALLOWED_PRIORITIES = ["LOW", "NORMAL", "HIGH", "CRITICAL"];

/**
 * Normalize and validate business IDs.
 */
function normalizeIds(values) {
  if (!Array.isArray(values)) {
    throw new Error("Business IDs must be an array.");
  }

  const ids = values.map((value) => {
    const id = Number(value);

    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error("Invalid business ID.");
    }

    return id;
  });

  if (new Set(ids).size !== ids.length) {
    throw new Error("Duplicate business IDs are not allowed.");
  }

  return ids;
}

/**
 * Find eligible OWNER recipients using the supplied database executor.
 *
 * When called inside a transaction, FOR UPDATE locks the selected
 * records while campaign notifications are being created.
 */
async function findAnnouncementRecipients(
  executor,
  { audienceType, targetBusinessIds = [], targetPlanId = null },
) {
  let sql = `
    SELECT
      u.id AS user_id,
      u.business_id,
      u.name,
      u.email
    FROM users u
    INNER JOIN businesses b
      ON b.id = u.business_id
    WHERE u.role = 'OWNER'
      AND b.account_status = 'ACTIVE'
  `;

  const params = [];

  if (audienceType === "SELECTED" || audienceType === "INDIVIDUAL") {
    if (!targetBusinessIds.length) {
      throw new Error("At least one business must be selected.");
    }

    if (audienceType === "INDIVIDUAL" && targetBusinessIds.length !== 1) {
      throw new Error("Individual targeting requires exactly one business.");
    }

    sql += ` AND b.id IN (${targetBusinessIds.map(() => "?").join(",")})`;
    params.push(...targetBusinessIds);
  }

  if (audienceType === "PLAN") {
    sql += `
      AND EXISTS (
        SELECT 1
        FROM business_subscriptions bs
        INNER JOIN subscription_plans sp
          ON sp.id = bs.plan_id
        WHERE bs.business_id = b.id
          AND bs.plan_id = ?
          AND bs.status IN ('TRIALING', 'ACTIVE')
          AND sp.is_active = 1
      )
    `;

    params.push(targetPlanId);
  }

  sql += `
    ORDER BY b.id ASC, u.id ASC
    FOR UPDATE
  `;

  const [rows] = await executor.execute(sql, params);

  return rows;
}

/**
 * Create one announcement campaign and its owner notifications.
 */
async function createPlatformAnnouncement({
  platformAdmin,
  title,
  message,
  audienceType,
  targetBusinessIds = [],
  targetPlanId = null,
  priority = "NORMAL",
  sendEmail = false,
  actionUrl = null,
  ipAddress = null,
  userAgent = null,
}) {
  if (!platformAdmin?.id) {
    throw new Error("Authenticated platform administrator is required.");
  }

  if (typeof title !== "string" || !title.trim() || title.trim().length > 180) {
    throw new Error("Title must contain 1 to 180 characters.");
  }

  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.trim().length > 10000
  ) {
    throw new Error("Message must contain 1 to 10000 characters.");
  }

  if (!ALLOWED_AUDIENCES.includes(audienceType)) {
    throw new Error("Invalid announcement audience.");
  }

  if (!ALLOWED_PRIORITIES.includes(priority)) {
    throw new Error("Invalid announcement priority.");
  }

  if (typeof sendEmail !== "boolean") {
    throw new Error("sendEmail must be a boolean.");
  }

  if (
    actionUrl !== null &&
    (typeof actionUrl !== "string" ||
      actionUrl.length > 500 ||
      !actionUrl.startsWith("/") ||
      actionUrl.startsWith("//"))
  ) {
    throw new Error("Action URL must be a valid internal path.");
  }

  let businessIds = [];

  if (audienceType === "SELECTED" || audienceType === "INDIVIDUAL") {
    businessIds = normalizeIds(targetBusinessIds);
  }

  let cleanPlanId = null;

  if (audienceType === "PLAN") {
    cleanPlanId = Number(targetPlanId);

    if (!Number.isSafeInteger(cleanPlanId) || cleanPlanId <= 0) {
      throw new Error("A valid subscription plan is required.");
    }
  }

  const connection = await pool.getConnection();

  let announcementId;
  let recipients = [];

  const emailDeliveries = [];
  let emailSkippedCount = 0;

  try {
    await connection.beginTransaction();

    // Select and lock eligible recipients inside the transaction.
    recipients = await findAnnouncementRecipients(connection, {
      audienceType,
      targetBusinessIds: businessIds,
      targetPlanId: cleanPlanId,
    });

    if (!recipients.length) {
      throw new Error("No eligible business owners were found.");
    }

    // Create campaign.
    const [campaignResult] = await connection.execute(
      `INSERT INTO platform_announcements (
        created_by_platform_admin_id,
        title,
        message,
        audience_type,
        target_plan_id,
        priority,
        send_email,
        recipient_count,
        status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSING')`,
      [
        platformAdmin.id,
        title.trim(),
        message.trim(),
        audienceType,
        cleanPlanId,
        priority,
        sendEmail ? 1 : 0,
        recipients.length,
      ],
    );

    announcementId = campaignResult.insertId;

    // Create one notification per eligible business owner.
    for (const recipient of recipients) {
      const dedupeKey = `announcement:${announcementId}:${recipient.user_id}`;

      const [notificationResult] = await connection.execute(
        `INSERT INTO notifications (
          business_id,
          user_id,
          created_by_platform_admin_id,
          announcement_id,
          category,
          notification_type,
          priority,
          title,
          message,
          action_url,
          dedupe_key
        ) VALUES (
          ?, ?, ?, ?, 'ANNOUNCEMENT',
          'PLATFORM_ANNOUNCEMENT', ?, ?, ?, ?, ?
        )`,
        [
          recipient.business_id,
          recipient.user_id,
          platformAdmin.id,
          announcementId,
          priority,
          title.trim(),
          message.trim(),
          actionUrl,
          dedupeKey,
        ],
      );

      if (sendEmail) {
        const email = String(recipient.email || "").trim();

        if (!email) {
          emailSkippedCount++;
          continue;
        }

        const [deliveryResult] = await connection.execute(
          `INSERT INTO notification_deliveries (
            notification_id,
            channel,
            recipient,
            status,
            next_attempt_at
          ) VALUES (?, 'EMAIL', ?, 'PENDING', NOW())`,
          [notificationResult.insertId, email],
        );

        emailDeliveries.push({
          deliveryId: deliveryResult.insertId,
          notificationId: notificationResult.insertId,
          recipient: email,
          recipientName: recipient.name,
        });
      }
    }

    // Record Super Admin audit activity.
    const auditMetadata = JSON.stringify({
      announcement_id: announcementId,
      title: title.trim(),
      audience_type: audienceType,
      target_business_ids: businessIds,
      target_plan_id: cleanPlanId,
      priority,
      send_email: sendEmail,
      recipient_count: recipients.length,
      email_skipped_count: emailSkippedCount,
    });

    await connection.execute(
      `INSERT INTO admin_audit_logs (
        platform_admin_id,
        action_key,
        target_type,
        target_id,
        ip_address,
        user_agent,
        metadata_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        platformAdmin.id,
        "platform_announcement.created",
        "PLATFORM_ANNOUNCEMENT",
        announcementId,
        ipAddress,
        String(userAgent || "").slice(0, 500) || null,
        auditMetadata,
      ],
    );

    await connection.commit();
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error("[ANNOUNCEMENTS] Rollback failed:", rollbackError.message);
    }

    throw error;
  } finally {
    connection.release();
  }

  // Send emails only after the transaction has committed.
  let emailSentCount = 0;
  let emailFailedCount = 0;

  if (sendEmail) {
    for (const delivery of emailDeliveries) {
      const result = await deliverNotificationEmail({
        ...delivery,
        title: title.trim(),
        message: message.trim(),
      });

      if (result.success) {
        emailSentCount++;
      } else {
        emailFailedCount++;
      }
    }
  }

  // In-app notifications are already committed.
  // Email failure does not remove them.
  const hasEmailIssues = emailFailedCount > 0 || emailSkippedCount > 0;

  const finalStatus = hasEmailIssues ? "PARTIAL" : "SENT";

  await pool.execute(
    `UPDATE platform_announcements
     SET email_sent_count = ?,
         email_failed_count = ?,
         email_skipped_count = ?,
         status = ?,
         completed_at = NOW()
     WHERE id = ?`,
    [
      emailSentCount,
      emailFailedCount,
      emailSkippedCount,
      finalStatus,
      announcementId,
    ],
  );

  return {
    success: true,
    announcementId,
    recipientCount: recipients.length,
    emailSentCount,
    emailFailedCount,
    emailSkippedCount,
    status: finalStatus,
  };
}

module.exports = {
  createPlatformAnnouncement,
  findAnnouncementRecipients,
};
