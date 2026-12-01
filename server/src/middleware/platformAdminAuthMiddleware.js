const jwt = require("jsonwebtoken");
const pool = require("../config/db");

function getAdminJwtSecret() {
  const secret = process.env.ADMIN_JWT_SECRET;

  if (!secret) {
    throw new Error("ADMIN_JWT_SECRET is not configured");
  }

  return secret;
}

async function requirePlatformAdmin(req, res, next) {
  try {
    const authorization = req.headers.authorization;

    const bearerToken = authorization?.startsWith("Bearer ")
      ? authorization.slice(7).trim()
      : null;

    const cookieToken = req.cookies?.balnex_admin_token;

    const adminToken = bearerToken || cookieToken;

    if (!adminToken) {
      return res.status(401).json({
        success: false,
        message: "Platform admin authentication required.",
      });
    }

    const secret = getAdminJwtSecret();

    let decoded;

    // Verify JWT signature, expiry, issuer and audience.
    try {
      decoded = jwt.verify(adminToken, secret, {
        algorithms: ["HS256"],
        audience: "balnex-platform-admin",
        issuer: "balnex-api",
      });
    } catch (error) {
      console.warn("[ADMIN JWT VERIFICATION FAILED]", {
        error: error.name,
      });

      if (
        error.name === "TokenExpiredError" ||
        error.name === "JsonWebTokenError" ||
        error.name === "NotBeforeError"
      ) {
        return res.status(401).json({
          success: false,
          message: "Invalid or expired platform admin token.",
        });
      }

      throw error;
    }

    // Validate platform admin ID.
    if (
      !Number.isSafeInteger(decoded.platformAdminId) ||
      decoded.platformAdminId <= 0
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid platform admin token.",
      });
    }

    // Validate token version.
    if (
      !Number.isSafeInteger(decoded.tokenVersion) ||
      decoded.tokenVersion < 0
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid platform admin token.",
      });
    }

    // Verify active admin and retrieve current token version.
    const [admins] = await pool.execute(
      `SELECT id, name, email, status, token_version
       FROM platform_admins
       WHERE id = ?
       LIMIT 1`,
      [decoded.platformAdminId],
    );

    if (!admins.length || admins[0].status !== "ACTIVE") {
      return res.status(401).json({
        success: false,
        message: "Platform admin account is unavailable.",
      });
    }

    // Reject sessions issued before password changes or token revocation.
    if (Number(admins[0].token_version) !== decoded.tokenVersion) {
      return res.status(401).json({
        success: false,
        code: "ADMIN_SESSION_REVOKED",
        message: "Your session is no longer valid. Please sign in again.",
      });
    }

    // Load current roles and permissions.
    const [rows] = await pool.execute(
      `SELECT r.role_key, p.permission_key
       FROM platform_admin_role_assignments a
       JOIN admin_roles r ON r.id = a.role_id
       LEFT JOIN admin_role_permissions rp ON rp.role_id = r.id
       LEFT JOIN admin_permissions p ON p.id = rp.permission_id
       WHERE a.platform_admin_id = ?`,
      [decoded.platformAdminId],
    );

    const roles = [...new Set(rows.map((row) => row.role_key))];

    const permissions = [
      ...new Set(rows.map((row) => row.permission_key).filter(Boolean)),
    ];

    if (!roles.length) {
      return res.status(403).json({
        success: false,
        message: "No platform admin role is assigned.",
      });
    }

    req.platformAdmin = {
      id: Number(admins[0].id),
      name: admins[0].name,
      email: admins[0].email,
      tokenVersion: Number(admins[0].token_version),
      roles,
      permissions,
    };

    return next();
  } catch (error) {
    console.error("[PLATFORM ADMIN AUTH ERROR]", {
      name: error.name,
      message: error.message,
    });

    return res.status(500).json({
      success: false,
      message: "Platform admin authentication failed.",
    });
  }
}

function requireAdminPermission(permissionKey) {
  return (req, res, next) => {
    if (!req.platformAdmin) {
      return res.status(401).json({
        success: false,
        message: "Platform admin authentication required.",
      });
    }

    if (!req.platformAdmin.permissions.includes(permissionKey)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
      });
    }

    return next();
  };
}

function requireSuperAdmin(req, res, next) {
  if (!req.platformAdmin) {
    return res.status(401).json({
      success: false,
      message: "Platform admin authentication required.",
    });
  }

  if (!req.platformAdmin.roles.includes("SUPER_ADMIN")) {
    return res.status(403).json({
      success: false,
      message: "Super Admin access is required.",
    });
  }

  return next();
}

module.exports = {
  requirePlatformAdmin,
  requireAdminPermission,
  requireSuperAdmin,
};
