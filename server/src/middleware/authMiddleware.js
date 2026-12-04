  const jwt = require("jsonwebtoken");
  const pool = require("../config/db");

  function requireAuth(req, res, next) {
    return authenticate(req, res, next, false);
  }

  // For support only: a suspended shop can still ask Balnex for help.
  function requireAuthAllowSuspended(req, res, next) {
    return authenticate(req, res, next, true);
  }

  async function authenticate(req, res, next, allowSuspended) {
    try {
      const authorization = req.headers.authorization;

      if (!authorization || !authorization.startsWith("Bearer ")) {
        return res.status(401).json({
          success: false,
          message: "Authentication required",
        });
      }

      const token = authorization.slice(7).trim();

      if (!token) {
        return res.status(401).json({
          success: false,
          message: "Authentication required",
        });
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (!Number.isSafeInteger(decoded.userId) || decoded.userId <= 0) {
        return res.status(401).json({
          success: false,
          message: "Invalid authentication token",
        });
      }

      const [users] = await pool.execute(
        `SELECT
      u.id,
      u.business_id,
      u.name,
      u.email,
      u.role,
      u.token_version,
      b.account_status
    FROM users u
    LEFT JOIN businesses b ON b.id = u.business_id
    WHERE u.id = ?
    LIMIT 1`,
        [decoded.userId],
      );

      if (!users.length) {
        return res.status(401).json({
          success: false,
          message: "User account not found",
        });
      }

      const user = users[0];
      if (
        !user.business_id ||
        (user.account_status !== "ACTIVE" && !allowSuspended)
      ) {
        return res.status(403).json({
          success: false,
          code: "BUSINESS_ACCOUNT_SUSPENDED",
          message:
            "Your business account is suspended. Please contact Balnex support.",
        });
      }

      const tokenVersion = decoded.tokenVersion ?? 0;

      if (
        !Number.isSafeInteger(tokenVersion) ||
        tokenVersion !== Number(users[0].token_version)
      ) {
        return res.status(401).json({
          success: false,
          code: "SESSION_INVALIDATED",
          message: "Your session is no longer valid. Please log in again.",
        });
      }

      req.user = {
        userId: user.id,
        businessId: user.business_id,
        name: user.name,
        email: user.email,
        role: user.role,
      };

      next();
    } catch (error) {
      if (
        error.name === "TokenExpiredError" ||
        error.name === "JsonWebTokenError"
      ) {
        return res.status(401).json({
          success: false,
          message: "Invalid or expired authentication token",
        });
      }

      console.error("Authentication error:", error.message);

      return res.status(500).json({
        success: false,
        message: "Authentication failed",
      });
    }
  }

  module.exports = { requireAuth, requireAuthAllowSuspended };
