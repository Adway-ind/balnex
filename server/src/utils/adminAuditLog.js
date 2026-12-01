const pool = require("../config/db");

async function writeAdminAuditLog({ adminId = null, actionKey, targetType = null, targetId = null, req = null, metadata = null }) {
  if (!actionKey) throw new Error("actionKey is required for an admin audit log");
  const metadataText = metadata == null ? null : JSON.stringify(metadata);
  await pool.execute(
    `INSERT INTO admin_audit_logs
      (platform_admin_id, action_key, target_type, target_id, ip_address, user_agent, metadata_text)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      adminId,
      actionKey,
      targetType,
      targetId == null ? null : String(targetId),
      req?.ip || req?.socket?.remoteAddress || null,
      req?.get?.("user-agent")?.slice(0, 500) || null,
      metadataText,
    ],
  );
}

module.exports = { writeAdminAuditLog };
