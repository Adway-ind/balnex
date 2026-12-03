const express = require("express");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireSuperAdmin,
  requireAdminPermission,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");

// Only super admins manage other administrators.
const router = express.Router();

router.use(
  requirePlatformAdmin,
  requireSuperAdmin,
  requireAdminPermission("admins.manage"),
);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = ["ACTIVE", "SUSPENDED"];

function badRequest(res, message) {
  return res.status(400).json({ success: false, message });
}

function readId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function cleanName(value) {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 2 && name.length <= 150 ? name : null;
}

function cleanEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 255 && EMAIL_PATTERN.test(email) ? email : null;
}

// A password someone else sets must be longer than one you choose yourself.
function checkPassword(value) {
  return typeof value === "string" && value.length >= 12 && value.length <= 72;
}

async function findRole(connection, roleKey) {
  if (typeof roleKey !== "string") return null;
  const [rows] = await connection.execute(
    "SELECT id, role_key FROM admin_roles WHERE role_key = ? LIMIT 1",
    [roleKey],
  );
  return rows[0] || null;
}

// Count active super admins other than this one, so the last one is kept.
// Their rows are locked, so two super admins can't remove each other at once.
async function otherActiveSuperAdmins(connection, adminId) {
  const [rows] = await connection.execute(
    `SELECT a.id
     FROM platform_admins a
     JOIN platform_admin_role_assignments ra ON ra.platform_admin_id = a.id
     JOIN admin_roles r ON r.id = ra.role_id
     WHERE r.role_key = 'SUPER_ADMIN'
       AND a.status = 'ACTIVE'
       AND a.id <> ?
     FOR UPDATE`,
    [adminId],
  );
  return new Set(rows.map((row) => Number(row.id))).size;
}

// GET /api/platform-admin/admins/roles
router.get("/roles", async (req, res) => {
  try {
    const [roles] = await pool.execute(
      `SELECT r.role_key, r.name, r.description,
              COUNT(rp.permission_id) AS permission_count
       FROM admin_roles r
       LEFT JOIN admin_role_permissions rp ON rp.role_id = r.id
       GROUP BY r.id, r.role_key, r.name, r.description
       ORDER BY r.id`,
    );

    return res.json({
      success: true,
      roles: roles.map((role) => ({
        roleKey: role.role_key,
        name: role.name,
        description: role.description,
        permissionCount: Number(role.permission_count || 0),
      })),
    });
  } catch (error) {
    console.error("Admin roles error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to load administrator roles." });
  }
});

// GET /api/platform-admin/admins
router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT a.id, a.name, a.email, a.status, a.last_login_at, a.created_at,
              GROUP_CONCAT(r.role_key ORDER BY r.id) AS role_keys
       FROM platform_admins a
       LEFT JOIN platform_admin_role_assignments ra ON ra.platform_admin_id = a.id
       LEFT JOIN admin_roles r ON r.id = ra.role_id
       GROUP BY a.id, a.name, a.email, a.status, a.last_login_at, a.created_at
       ORDER BY a.status = 'ACTIVE' DESC, a.name`,
    );

    return res.json({
      success: true,
      currentAdminId: req.platformAdmin.id,
      admins: rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        email: row.email,
        status: row.status,
        lastLoginAt: row.last_login_at,
        createdAt: row.created_at,
        roles: row.role_keys ? String(row.role_keys).split(",") : [],
      })),
    });
  } catch (error) {
    console.error("Admin list error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to load administrators." });
  }
});

// POST /api/platform-admin/admins
router.post("/", async (req, res) => {
  const name = cleanName(req.body?.name);
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;

  if (!name) return badRequest(res, "Enter a name of 2–150 characters.");
  if (!email) return badRequest(res, "Enter a valid email address.");
  if (!checkPassword(password)) {
    return badRequest(res, "Enter a starting password of 12–72 characters.");
  }

  const connection = await pool.getConnection();

  try {
    const role = await findRole(connection, req.body?.roleKey);
    if (!role) return badRequest(res, "Choose a role.");

    const passwordHash = await bcrypt.hash(password, 12);

    await connection.beginTransaction();

    const [result] = await connection.execute(
      `INSERT INTO platform_admins (name, email, password_hash, status)
       VALUES (?, ?, ?, 'ACTIVE')`,
      [name, email, passwordHash],
    );

    await connection.execute(
      `INSERT INTO platform_admin_role_assignments (platform_admin_id, role_id)
       VALUES (?, ?)`,
      [result.insertId, role.id],
    );

    await connection.commit();

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: "admin.created",
      targetType: "platform_admin",
      targetId: result.insertId,
      req,
      metadata: { email, role: role.role_key },
    });

    return res.status(201).json({
      success: true,
      message: "Administrator added.",
      adminId: Number(result.insertId),
    });
  } catch (error) {
    await connection.rollback().catch(() => {});

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "An administrator with this email already exists.",
      });
    }

    console.error("Admin create error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to add the administrator." });
  } finally {
    connection.release();
  }
});

// PATCH /api/platform-admin/admins/:id  { name?, roleKey?, status? }
router.patch("/:id", async (req, res) => {
  const adminId = readId(req.params.id);
  if (!adminId) return badRequest(res, "Invalid administrator.");

  const body = req.body || {};
  const changes = {};

  if (body.name !== undefined) {
    changes.name = cleanName(body.name);
    if (!changes.name) return badRequest(res, "Enter a name of 2–150 characters.");
  }

  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) {
      return badRequest(res, "Status must be ACTIVE or SUSPENDED.");
    }
    changes.status = body.status;
  }

  if (body.roleKey !== undefined) changes.roleKey = body.roleKey;

  if (!Object.keys(changes).length) return badRequest(res, "Nothing to change.");

  const isSelf = adminId === req.platformAdmin.id;

  if (isSelf && (changes.status || changes.roleKey)) {
    return badRequest(
      res,
      "You can't change your own role or status. Ask another super admin.",
    );
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [admins] = await connection.execute(
      "SELECT id, status FROM platform_admins WHERE id = ? FOR UPDATE",
      [adminId],
    );

    if (!admins.length) {
      await connection.rollback();
      return res
        .status(404)
        .json({ success: false, message: "Administrator not found." });
    }

    const [superRows] = await connection.execute(
      `SELECT 1
       FROM platform_admin_role_assignments ra
       JOIN admin_roles r ON r.id = ra.role_id
       WHERE ra.platform_admin_id = ? AND r.role_key = 'SUPER_ADMIN'
       LIMIT 1`,
      [adminId],
    );

    const current = { status: admins[0].status, is_super: superRows.length };
    let role = null;

    if (changes.roleKey) {
      role = await findRole(connection, changes.roleKey);
      if (!role) {
        await connection.rollback();
        return badRequest(res, "Choose a role.");
      }
    }

    const losesSuper =
      Number(current.is_super) === 1 &&
      current.status === "ACTIVE" &&
      (changes.status === "SUSPENDED" ||
        (role && role.role_key !== "SUPER_ADMIN"));

    if (losesSuper && (await otherActiveSuperAdmins(connection, adminId)) === 0) {
      await connection.rollback();
      return badRequest(res, "Balnex must keep at least one active super admin.");
    }

    if (changes.name) {
      await connection.execute(
        "UPDATE platform_admins SET name = ? WHERE id = ?",
        [changes.name, adminId],
      );
    }

    if (role) {
      await connection.execute(
        "DELETE FROM platform_admin_role_assignments WHERE platform_admin_id = ?",
        [adminId],
      );
      await connection.execute(
        `INSERT INTO platform_admin_role_assignments (platform_admin_id, role_id)
         VALUES (?, ?)`,
        [adminId, role.id],
      );
    }

    if (changes.status) {
      await connection.execute(
        "UPDATE platform_admins SET status = ? WHERE id = ?",
        [changes.status, adminId],
      );
    }

    // A new role or status signs them out everywhere.
    if (role || changes.status) {
      await connection.execute(
        "UPDATE platform_admins SET token_version = token_version + 1 WHERE id = ?",
        [adminId],
      );
    }

    await connection.commit();

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: "admin.updated",
      targetType: "platform_admin",
      targetId: adminId,
      req,
      metadata: {
        name: changes.name,
        role: role?.role_key,
        status: changes.status,
      },
    });

    return res.json({ success: true, message: "Administrator updated." });
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error("Admin update error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to update the administrator." });
  } finally {
    connection.release();
  }
});

// PATCH /api/platform-admin/admins/:id/password  { password }
router.patch("/:id/password", async (req, res) => {
  const adminId = readId(req.params.id);
  if (!adminId) return badRequest(res, "Invalid administrator.");

  if (adminId === req.platformAdmin.id) {
    return badRequest(res, "Change your own password in Settings.");
  }

  if (!checkPassword(req.body?.password)) {
    return badRequest(res, "Enter a new password of 12–72 characters.");
  }

  try {
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const [result] = await pool.execute(
      `UPDATE platform_admins
       SET password_hash = ?, token_version = token_version + 1
       WHERE id = ?`,
      [passwordHash, adminId],
    );

    if (result.affectedRows !== 1) {
      return res
        .status(404)
        .json({ success: false, message: "Administrator not found." });
    }

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: "admin.password.reset",
      targetType: "platform_admin",
      targetId: adminId,
      req,
    });

    return res.json({
      success: true,
      message: "Password reset. They've been signed out everywhere.",
    });
  } catch (error) {
    console.error("Admin password reset error:", error.message);
    return res
      .status(500)
      .json({ success: false, message: "Unable to reset the password." });
  }
});

module.exports = router;
