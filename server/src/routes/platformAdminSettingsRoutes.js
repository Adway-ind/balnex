const express = require("express");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const {
  requirePlatformAdmin,
  requireSuperAdmin,
} = require("../middleware/platformAdminAuthMiddleware");
const { writeAdminAuditLog } = require("../utils/adminAuditLog");

const router = express.Router();

router.use(requirePlatformAdmin, requireSuperAdmin);

// GET /api/platform-admin/settings/profile
router.get("/profile", async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, name, email, status, last_login_at, created_at, updated_at
       FROM platform_admins
       WHERE id = ?
       LIMIT 1`,
      [req.platformAdmin.id],
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message: "Administrator not found.",
      });
    }

    return res.json({
      success: true,
      admin: {
        ...rows[0],
        roles: req.platformAdmin.roles,
        permissions: req.platformAdmin.permissions,
      },
    });
  } catch (error) {
    console.error("Admin settings profile error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve administrator profile.",
    });
  }
});

// PATCH /api/platform-admin/settings/profile
router.patch("/profile", async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";

  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";

  if (!name || name.length > 150) {
    return res.status(400).json({
      success: false,
      message: "Name is required and must not exceed 150 characters.",
    });
  }

  if (
    !email ||
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid email address.",
    });
  }

  try {
    const [admins] = await pool.execute(
      `SELECT name, email FROM platform_admins WHERE id = ? LIMIT 1`,
      [req.platformAdmin.id],
    );

    if (!admins.length) {
      return res.status(404).json({
        success: false,
        message: "Administrator not found.",
      });
    }

    const current = admins[0];

    const [duplicates] = await pool.execute(
      `SELECT id FROM platform_admins
       WHERE email = ? AND id <> ?
       LIMIT 1`,
      [email, req.platformAdmin.id],
    );

    if (duplicates.length) {
      return res.status(409).json({
        success: false,
        message: "This email address is already in use.",
      });
    }

    await pool.execute(
      `UPDATE platform_admins
       SET name = ?, email = ?
       WHERE id = ?`,
      [name, email, req.platformAdmin.id],
    );

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: "admin.profile.updated",
      targetType: "platform_admin",
      targetId: req.platformAdmin.id,
      req,
      metadata: {
        changes: [
          ...(current.name !== name
            ? [{ field: "name", old_value: current.name, new_value: name }]
            : []),
          ...(current.email !== email
            ? [{ field: "email", old_value: current.email, new_value: email }]
            : []),
        ],
      },
    });

    return res.json({
      success: true,
      message: "Administrator profile updated successfully.",
      admin: {
        id: req.platformAdmin.id,
        name,
        email,
      },
    });
  } catch (error) {
    console.error("Admin profile update error:", error.message);

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This email address is already in use.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to update administrator profile.",
    });
  }
});

// PATCH /api/platform-admin/settings/password
router.patch("/password", async (req, res) => {
  const currentPassword = req.body?.currentPassword;
  const newPassword = req.body?.newPassword;

  if (
    typeof currentPassword !== "string" ||
    !currentPassword ||
    typeof newPassword !== "string" ||
    newPassword.length < 8 ||
    newPassword.length > 72
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Enter your current password and a new password of 8–72 characters.",
    });
  }

  if (currentPassword === newPassword) {
    return res.status(400).json({
      success: false,
      message:
        "Your new password must be different from your current password.",
    });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT password_hash FROM platform_admins
       WHERE id = ? AND status = 'ACTIVE'
       LIMIT 1`,
      [req.platformAdmin.id],
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message: "Active administrator account not found.",
      });
    }

    const matches = await bcrypt.compare(
      currentPassword,
      rows[0].password_hash,
    );

    if (!matches) {
      return res.status(400).json({
        success: false,
        message: "Current password is incorrect.",
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    const [updateResult] = await pool.execute(
      `UPDATE platform_admins
   SET password_hash = ?,
       token_version = token_version + 1
   WHERE id = ? AND status = 'ACTIVE'`,
      [passwordHash, req.platformAdmin.id],
    );

    if (updateResult.affectedRows !== 1) {
      return res.status(409).json({
        success: false,
        message: "Unable to update administrator credentials.",
      });
    }

    await writeAdminAuditLog({
      adminId: req.platformAdmin.id,
      actionKey: "admin.password.changed",
      targetType: "platform_admin",
      targetId: req.platformAdmin.id,
      req,
    });

    return res.json({
      success: true,
      message: "Password changed successfully.",
    });
  } catch (error) {
    console.error("Admin password change error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to change administrator password.",
    });
  }
});

module.exports = router;
