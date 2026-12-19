const express = require("express");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");
const support = require("../services/supportService");

/** The Support inbox: requests from shops, answered by admins. */
const router = express.Router();

router.use(requirePlatformAdmin, requireAdminPermission("support.read"));

const manage = requireAdminPermission("support.manage");
const PAGE_SIZE = 25;

function ticketForAdmin(row) {
  return {
    id: row.id,
    businessId: row.business_id,
    businessName: row.business_name,
    topic: row.topic,
    subject: row.subject,
    status: row.status,
    priority: row.priority,
    source: row.source,
    assignedAdminId: row.assigned_admin_id == null ? null : Number(row.assigned_admin_id),
    assignedAdminName: row.assigned_admin_name || null,
    firstAdminReplyAt: row.first_admin_reply_at,
    lastMessageAt: row.last_message_at,
    lastFromShop: row.last_author === "SHOP",
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

const TICKET_COLUMNS = `
  t.id, t.business_id, b.name AS business_name, t.topic, t.subject, t.status,
  t.priority, t.source, t.assigned_admin_id, pa.name AS assigned_admin_name,
  t.first_admin_reply_at, t.last_message_at, t.created_at, t.resolved_at,
  (SELECT m.author_type FROM support_messages m
    WHERE m.ticket_id = t.id AND m.is_internal = 0
    ORDER BY m.id DESC LIMIT 1) AS last_author`;

// GET /api/platform-admin/support/summary
router.get("/summary", async (req, res) => {
  try {
    const [[counts]] = await pool.execute(
      `SELECT SUM(status = 'NEW') AS new_count,
              SUM(status = 'OPEN') AS open_count,
              SUM(status = 'WAITING_ON_SHOP') AS waiting_count,
              SUM(status <> 'RESOLVED' AND assigned_admin_id = ?) AS mine_count,
              SUM(status <> 'RESOLVED' AND assigned_admin_id IS NULL) AS unassigned_count,
              SUM(status = 'RESOLVED' AND resolved_at >= NOW() - INTERVAL 7 DAY) AS resolved_week
         FROM support_tickets`,
      [req.platformAdmin.id],
    );
    const [[reply]] = await pool.execute(
      `SELECT AVG(TIMESTAMPDIFF(SECOND, created_at, first_admin_reply_at)) AS avg_seconds,
              COUNT(*) AS replied
         FROM support_tickets
        WHERE first_admin_reply_at IS NOT NULL
          AND created_at >= NOW() - INTERVAL 30 DAY`,
    );
    return res.json({
      success: true,
      canManage: req.platformAdmin.permissions.includes("support.manage"),
      summary: {
        new: Number(counts.new_count || 0),
        open: Number(counts.open_count || 0),
        waiting: Number(counts.waiting_count || 0),
        mine: Number(counts.mine_count || 0),
        unassigned: Number(counts.unassigned_count || 0),
        resolvedThisWeek: Number(counts.resolved_week || 0),
        avgFirstReplySeconds:
          reply.avg_seconds == null ? null : Math.round(Number(reply.avg_seconds)),
      },
    });
  } catch (error) {
    console.error("[Admin Support] Summary error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load the support summary." });
  }
});

// GET /api/platform-admin/support/admins: who a request can be assigned to.
router.get("/admins", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT DISTINCT pa.id, pa.name
         FROM platform_admins pa
         JOIN platform_admin_role_assignments a ON a.platform_admin_id = pa.id
         JOIN admin_role_permissions rp ON rp.role_id = a.role_id
         JOIN admin_permissions p ON p.id = rp.permission_id
        WHERE p.permission_key = 'support.manage' AND pa.status = 'ACTIVE'
        ORDER BY pa.name`,
    );
    return res.json({
      success: true,
      admins: rows.map((row) => ({ id: Number(row.id), name: row.name })),
    });
  } catch (error) {
    console.error("[Admin Support] Admins error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load admins." });
  }
});

// GET /api/platform-admin/support?status=&topic=&priority=&assigned=&q=&page=
router.get("/", async (req, res) => {
  const where = [];
  const params = [];

  const status = String(req.query.status || "active");
  if (status === "active") where.push("t.status <> 'RESOLVED'");
  else if (support.STATUSES.includes(status)) {
    where.push("t.status = ?");
    params.push(status);
  } else if (status !== "all") {
    return res.status(400).json({ success: false, message: "Unknown status." });
  }

  const topic = req.query.topic ? String(req.query.topic) : "";
  if (topic) {
    if (!support.TOPICS.includes(topic)) {
      return res.status(400).json({ success: false, message: "Unknown topic." });
    }
    where.push("t.topic = ?");
    params.push(topic);
  }

  const priority = req.query.priority ? String(req.query.priority) : "";
  if (priority) {
    if (!support.PRIORITIES.includes(priority)) {
      return res.status(400).json({ success: false, message: "Unknown priority." });
    }
    where.push("t.priority = ?");
    params.push(priority);
  }

  const assigned = String(req.query.assigned || "all");
  if (assigned === "me") {
    where.push("t.assigned_admin_id = ?");
    params.push(req.platformAdmin.id);
  } else if (assigned === "unassigned") {
    where.push("t.assigned_admin_id IS NULL");
  } else if (assigned !== "all") {
    return res.status(400).json({ success: false, message: "Unknown assignment filter." });
  }

  const q = String(req.query.q || "").trim().slice(0, 100);
  if (q) {
    const number = /^#?(\d{1,9})$/.exec(q);
    if (number) {
      where.push("t.id = ?");
      params.push(Number(number[1]));
    } else {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(t.subject LIKE ? OR b.name LIKE ?)");
      params.push(like, like);
    }
  }

  const page = Math.max(1, Math.min(1000, Number.parseInt(req.query.page, 10) || 1));
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  try {
    const [[{ total }]] = await pool.execute(
      `SELECT COUNT(*) AS total
         FROM support_tickets t
         JOIN businesses b ON b.id = t.business_id
         ${whereSql}`,
      params,
    );
    const [rows] = await pool.query(
      `SELECT ${TICKET_COLUMNS}
         FROM support_tickets t
         JOIN businesses b ON b.id = t.business_id
         LEFT JOIN platform_admins pa ON pa.id = t.assigned_admin_id
         ${whereSql}
        ORDER BY FIELD(t.status, 'NEW', 'OPEN', 'WAITING_ON_SHOP', 'RESOLVED'),
                 FIELD(t.priority, 'HIGH', 'NORMAL', 'LOW'),
                 t.last_message_at DESC, t.id DESC
        LIMIT ? OFFSET ?`,
      [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE],
    );
    return res.json({
      success: true,
      tickets: rows.map(ticketForAdmin),
      page,
      pageSize: PAGE_SIZE,
      total: Number(total),
    });
  } catch (error) {
    console.error("[Admin Support] List error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load support requests." });
  }
});

// GET /api/platform-admin/support/attachments/:id
router.get("/attachments/:id", async (req, res) => {
  const id = support.readId(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: "Invalid screenshot." });
  try {
    const row = await support.loadAttachment(id);
    if (!row) return res.status(404).json({ success: false, message: "Screenshot not found." });
    return res.json({
      success: true,
      attachment: { id: row.id, type: row.mime_type, data: row.data.toString("base64") },
    });
  } catch (error) {
    console.error("[Admin Support] Attachment error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load the screenshot." });
  }
});

async function loadTicket(id) {
  const [rows] = await pool.execute(
    `SELECT ${TICKET_COLUMNS},
            b.account_status, sp.name AS plan_name, bs.status AS subscription_status,
            u.name AS created_by_name, u.email AS created_by_email
       FROM support_tickets t
       JOIN businesses b ON b.id = t.business_id
       LEFT JOIN platform_admins pa ON pa.id = t.assigned_admin_id
       LEFT JOIN users u ON u.id = t.created_by_user_id
       LEFT JOIN business_subscriptions bs
         ON bs.business_id = COALESCE(b.billing_business_id, b.id)
       LEFT JOIN subscription_plans sp ON sp.id = bs.plan_id
      WHERE t.id = ?
      ORDER BY bs.id DESC
      LIMIT 1`,
    [id],
  );
  return rows[0] || null;
}

// GET /api/platform-admin/support/:id
router.get("/:id", async (req, res) => {
  const id = support.readId(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: "Invalid request number." });
  try {
    const row = await loadTicket(id);
    if (!row) return res.status(404).json({ success: false, message: "Request not found." });
    const messages = await support.loadMessages(id, { includeInternal: true });
    return res.json({
      success: true,
      ticket: {
        ...ticketForAdmin(row),
        shop: {
          accountStatus: row.account_status,
          plan: row.plan_name || null,
          subscriptionStatus: row.subscription_status || null,
          contactName: row.created_by_name || null,
          contactEmail: row.created_by_email || null,
        },
      },
      messages,
    });
  } catch (error) {
    console.error("[Admin Support] Detail error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load this request." });
  }
});

// POST /api/platform-admin/support/:id/messages  { message, internal, status }
router.post("/:id/messages", manage, async (req, res) => {
  const id = support.readId(req.params.id);
  const message = support.readText(req.body?.message, support.MAX_MESSAGE);
  const internal = req.body?.internal === true;
  // After a reply the request waits on the shop, unless the admin says otherwise.
  const status = req.body?.status == null ? (internal ? null : "WAITING_ON_SHOP") : req.body.status;

  if (!id) return res.status(400).json({ success: false, message: "Invalid request number." });
  if (!message) {
    return res.status(400).json({ success: false, message: `Write a message of up to ${support.MAX_MESSAGE} characters.` });
  }
  if (status !== null && !["OPEN", "WAITING_ON_SHOP", "RESOLVED"].includes(status)) {
    return res.status(400).json({ success: false, message: "Unknown status." });
  }

  const connection = await pool.getConnection();
  let ticket;
  try {
    await connection.beginTransaction();
    [[ticket]] = await connection.execute(
      `SELECT id, business_id, created_by_user_id, subject, status
         FROM support_tickets WHERE id = ? FOR UPDATE`,
      [id],
    );
    if (!ticket) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Request not found." });
    }

    const [msg] = await connection.execute(
      `INSERT INTO support_messages
         (ticket_id, author_type, platform_admin_id, is_internal, body)
       VALUES (?, 'ADMIN', ?, ?, ?)`,
      [id, req.platformAdmin.id, internal ? 1 : 0, message],
    );

    if (internal) {
      // A note moves a new request to Open, but doesn't count as a reply.
      await connection.execute(
        `UPDATE support_tickets
            SET status = COALESCE(?, IF(status = 'NEW', 'OPEN', status)),
                resolved_at = IF(COALESCE(?, status) = 'RESOLVED', COALESCE(resolved_at, NOW()), NULL)
          WHERE id = ?`,
        [status, status, id],
      );
    } else {
      await connection.execute(
        `UPDATE support_tickets
            SET status = ?,
                resolved_at = IF(? = 'RESOLVED', NOW(), NULL),
                shop_unread = 1,
                first_admin_reply_at = COALESCE(first_admin_reply_at, NOW()),
                assigned_admin_id = COALESCE(assigned_admin_id, ?),
                last_message_at = NOW()
          WHERE id = ?`,
        [status, status, req.platformAdmin.id, id],
      );
    }
    await connection.commit();

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: internal ? "SUPPORT_NOTE_ADDED" : "SUPPORT_REPLY_SENT",
      targetType: "SUPPORT_TICKET",
      targetId: id,
      req,
      metadata: { messageId: msg.insertId, status },
    }).catch((error) => console.error("[Admin Support] Audit log failed:", error.message));

    if (!internal) void support.notifyShopOfReply({ ticket, preview: message });

    return res.status(201).json({ success: true, messageId: msg.insertId });
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error("[Admin Support] Reply error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to send this message." });
  } finally {
    connection.release();
  }
});

// PATCH /api/platform-admin/support/:id  { status, priority, assignedAdminId }
router.patch("/:id", manage, async (req, res) => {
  const id = support.readId(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: "Invalid request number." });

  const body = req.body || {};
  const sets = [];
  const params = [];
  const changes = {};

  if (body.status !== undefined) {
    if (!support.STATUSES.includes(body.status) || body.status === "NEW") {
      return res.status(400).json({ success: false, message: "Unknown status." });
    }
    sets.push("status = ?", "resolved_at = IF(? = 'RESOLVED', COALESCE(resolved_at, NOW()), NULL)");
    params.push(body.status, body.status);
    changes.status = body.status;
  }
  if (body.priority !== undefined) {
    if (!support.PRIORITIES.includes(body.priority)) {
      return res.status(400).json({ success: false, message: "Unknown priority." });
    }
    sets.push("priority = ?");
    params.push(body.priority);
    changes.priority = body.priority;
  }
  if (body.assignedAdminId !== undefined) {
    const adminId = body.assignedAdminId === null ? null : support.readId(body.assignedAdminId);
    if (body.assignedAdminId !== null && !adminId) {
      return res.status(400).json({ success: false, message: "Choose an admin." });
    }
    if (adminId) {
      const [ok] = await pool.execute(
        `SELECT 1
           FROM platform_admins pa
           JOIN platform_admin_role_assignments a ON a.platform_admin_id = pa.id
           JOIN admin_role_permissions rp ON rp.role_id = a.role_id
           JOIN admin_permissions p ON p.id = rp.permission_id
          WHERE pa.id = ? AND pa.status = 'ACTIVE' AND p.permission_key = 'support.manage'
          LIMIT 1`,
        [adminId],
      );
      if (!ok.length) {
        return res.status(400).json({ success: false, message: "That admin can't answer support requests." });
      }
    }
    sets.push("assigned_admin_id = ?");
    params.push(adminId);
    changes.assignedAdminId = adminId;
  }
  if (!sets.length) return res.status(400).json({ success: false, message: "Nothing to change." });

  try {
    const [result] = await pool.execute(
      `UPDATE support_tickets SET ${sets.join(", ")} WHERE id = ?`,
      [...params, id],
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: "Request not found." });
    }
    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: "SUPPORT_TICKET_UPDATED",
      targetType: "SUPPORT_TICKET",
      targetId: id,
      req,
      metadata: changes,
    }).catch((error) => console.error("[Admin Support] Audit log failed:", error.message));
    return res.json({ success: true });
  } catch (error) {
    console.error("[Admin Support] Update error:", error.message);
    return res.status(500).json({ success: false, message: "Unable to update this request." });
  }
});

module.exports = router;
