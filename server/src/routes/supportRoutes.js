const express = require("express");
const pool = require("../config/db");
const { requireAuthAllowSuspended } = require("../middleware/authMiddleware");
const support = require("../services/supportService");

/**
 * Help and support for shops. A suspended shop can still use it, because
 * that's when they most need to reach Balnex.
 */
const router = express.Router();

router.use(requireAuthAllowSuspended);

function ticketForShop(row) {
  return {
    id: row.id,
    topic: row.topic,
    subject: row.subject,
    // Shops don't need to know whether it's been looked at yet.
    status: row.status === "NEW" ? "OPEN" : row.status,
    unread: Boolean(row.shop_unread),
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

async function findTicket(id, businessId) {
  const [rows] = await pool.execute(
    `SELECT * FROM support_tickets WHERE id = ? AND business_id = ? LIMIT 1`,
    [id, businessId],
  );
  return rows[0] || null;
}

// GET /api/support
router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, topic, subject, status, shop_unread, last_message_at,
              created_at, resolved_at
         FROM support_tickets
        WHERE business_id = ?
        ORDER BY (status = 'RESOLVED'), last_message_at DESC, id DESC
        LIMIT 100`,
      [req.user.businessId],
    );
    return res.json({
      success: true,
      tickets: rows.map(ticketForShop),
      unread: rows.filter((row) => row.shop_unread).length,
    });
  } catch (error) {
    console.error("[Support] List error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load your requests." });
  }
});

// POST /api/support
router.post("/", async (req, res) => {
  const body = req.body || {};
  const topic = support.TOPICS.includes(body.topic) ? body.topic : null;
  const subject = support.readText(body.subject, support.MAX_SUBJECT);
  const message = support.readText(body.message, support.MAX_MESSAGE);
  const source = body.source === "APP" ? "APP" : "WEB";
  const { attachment, error: attachmentError } = support.readAttachment(body.attachment);

  if (!topic) return res.status(400).json({ success: false, message: "Choose a topic." });
  if (!subject) {
    return res.status(400).json({ success: false, message: `Enter a subject of up to ${support.MAX_SUBJECT} characters.` });
  }
  if (!message) {
    return res.status(400).json({ success: false, message: `Describe the problem in up to ${support.MAX_MESSAGE} characters.` });
  }
  if (attachmentError) return res.status(400).json({ success: false, message: attachmentError });

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    // Lock the shop's row so two quick requests can't both pass the limits.
    const [[shop]] = await connection.execute(
      `SELECT id, name FROM businesses WHERE id = ? FOR UPDATE`,
      [req.user.businessId],
    );
    const [[counts]] = await connection.execute(
      `SELECT SUM(status <> 'RESOLVED') AS open_count,
              SUM(created_at >= NOW() - INTERVAL 1 DAY) AS today_count
         FROM support_tickets WHERE business_id = ?`,
      [req.user.businessId],
    );
    if (Number(counts.open_count) >= support.MAX_OPEN_PER_SHOP) {
      await connection.rollback();
      return res.status(429).json({
        success: false,
        message: `You have ${support.MAX_OPEN_PER_SHOP} open requests. Reply in one of them, or wait until they're resolved.`,
      });
    }
    if (Number(counts.today_count) >= support.MAX_NEW_PER_DAY) {
      await connection.rollback();
      return res.status(429).json({
        success: false,
        message: "You've sent a lot of requests today. Reply in an existing one, or try again tomorrow.",
      });
    }

    const [ticket] = await connection.execute(
      `INSERT INTO support_tickets
         (business_id, created_by_user_id, topic, subject, source, last_message_at)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [req.user.businessId, req.user.userId, topic, subject, source],
    );
    const [msg] = await connection.execute(
      `INSERT INTO support_messages (ticket_id, author_type, user_id, body)
       VALUES (?, 'SHOP', ?, ?)`,
      [ticket.insertId, req.user.userId, message],
    );
    await support.saveAttachment(connection, msg.insertId, attachment);
    await connection.commit();

    // Don't make the shop wait for the emails.
    void support.emailSupportAdmins({
      ticketId: ticket.insertId,
      businessName: shop?.name,
      topic,
      subject,
    });

    return res.status(201).json({ success: true, ticketId: ticket.insertId });
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error("[Support] Create error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to send your request. Try again." });
  } finally {
    connection.release();
  }
});

// GET /api/support/attachments/:id
router.get("/attachments/:id", async (req, res) => {
  const id = support.readId(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: "Invalid screenshot." });
  try {
    const row = await support.loadAttachment(id);
    if (!row || row.business_id !== req.user.businessId || row.is_internal) {
      return res.status(404).json({ success: false, message: "Screenshot not found." });
    }
    return res.json({
      success: true,
      attachment: { id: row.id, type: row.mime_type, data: row.data.toString("base64") },
    });
  } catch (error) {
    console.error("[Support] Attachment error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load the screenshot." });
  }
});

// GET /api/support/:id
router.get("/:id", async (req, res) => {
  const id = support.readId(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: "Invalid request number." });
  try {
    const ticket = await findTicket(id, req.user.businessId);
    if (!ticket) return res.status(404).json({ success: false, message: "Request not found." });

    if (ticket.shop_unread) {
      await pool.execute(`UPDATE support_tickets SET shop_unread = 0 WHERE id = ?`, [id]);
    }
    const messages = await support.loadMessages(id, { includeInternal: false });
    return res.json({
      success: true,
      ticket: { ...ticketForShop(ticket), unread: false },
      messages,
    });
  } catch (error) {
    console.error("[Support] Detail error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load this request." });
  }
});

// POST /api/support/:id/messages
router.post("/:id/messages", async (req, res) => {
  const id = support.readId(req.params.id);
  const message = support.readText(req.body?.message, support.MAX_MESSAGE);
  const { attachment, error: attachmentError } = support.readAttachment(req.body?.attachment);

  if (!id) return res.status(400).json({ success: false, message: "Invalid request number." });
  if (!message) {
    return res.status(400).json({ success: false, message: `Write a reply of up to ${support.MAX_MESSAGE} characters.` });
  }
  if (attachmentError) return res.status(400).json({ success: false, message: attachmentError });

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [[ticket]] = await connection.execute(
      `SELECT id, status FROM support_tickets WHERE id = ? AND business_id = ? FOR UPDATE`,
      [id, req.user.businessId],
    );
    if (!ticket) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Request not found." });
    }

    const [msg] = await connection.execute(
      `INSERT INTO support_messages (ticket_id, author_type, user_id, body)
       VALUES (?, 'SHOP', ?, ?)`,
      [id, req.user.userId, message],
    );
    await support.saveAttachment(connection, msg.insertId, attachment);
    // A reply reopens a resolved request and puts it back in the queue.
    await connection.execute(
      `UPDATE support_tickets
          SET status = IF(status = 'NEW', 'NEW', 'OPEN'),
              resolved_at = NULL,
              last_message_at = NOW()
        WHERE id = ?`,
      [id],
    );
    await connection.commit();
    return res.status(201).json({ success: true, messageId: msg.insertId });
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error("[Support] Reply error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to send your reply. Try again." });
  } finally {
    connection.release();
  }
});

// POST /api/support/:id/resolve
router.post("/:id/resolve", async (req, res) => {
  const id = support.readId(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: "Invalid request number." });
  try {
    const [result] = await pool.execute(
      `UPDATE support_tickets
          SET status = 'RESOLVED', resolved_at = NOW(), shop_unread = 0
        WHERE id = ? AND business_id = ? AND status <> 'RESOLVED'`,
      [id, req.user.businessId],
    );
    if (!result.affectedRows) {
      const ticket = await findTicket(id, req.user.businessId);
      if (!ticket) return res.status(404).json({ success: false, message: "Request not found." });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("[Support] Resolve error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to close this request." });
  }
});

module.exports = router;
