const express = require("express");
const pool = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { verifyGoogleCredential } = require("../services/googleIdentity");
const { checkPassword } = require("../services/passwordCheck");

// These are under /api/auth/google. Logging in with Google is in authRoutes.
const router = express.Router();

const fail = (res, status, code, message) =>
  res.status(status).json({ success: false, code, message });

/**
 * Lock the logged-in user, check their password, then run `change`.
 *
 * Both apps can treat 401 as being logged out, so a wrong password returns 400.
 * Return what `change` returns, or the reply to send.
 */
async function withPassword(req, change) {
  const { password } = req.body || {};

  if (typeof password !== "string" || !password || password.length > 200) {
    return {
      status: 400,
      body: {
        success: false,
        code: "PASSWORD_REQUIRED",
        message: "Enter your Balnex password.",
      },
    };
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [users] = await connection.execute(
      `SELECT id, email, password_hash
       FROM users
       WHERE id = ? AND business_id = ?
       FOR UPDATE`,
      [req.user.userId, req.user.homeBusinessId],
    );

    if (!users.length) throw new Error("User not found");

    const user = users[0];
    let reply = await checkPassword(connection, {
      userId: user.id,
      passwordHash: user.password_hash,
      password,
    });

    if (reply?.status === 401) {
      reply = {
        status: 400,
        body: {
          success: false,
          code: "WRONG_PASSWORD",
          message: "Your Balnex password is incorrect.",
        },
      };
    } else if (!reply) {
      reply = await change(connection, user);
    }

    // Also saves a failed attempt or a lock.
    await connection.commit();
    return reply;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

const refused = (code, message) => ({
  status: 409,
  body: { success: false, code, message },
});

// GET /api/auth/google/config
// The app needs the Web client ID to ask Google for a token this API accepts.
// Client IDs are public. The client secret must never be sent.
router.get("/config", (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) {
    return fail(
      res,
      503,
      "GOOGLE_NOT_CONFIGURED",
      "Google login isn't available right now.",
    );
  }

  return res.json({
    success: true,
    data: { client_id: process.env.GOOGLE_CLIENT_ID },
  });
});

// GET /api/auth/google/status
router.get("/status", requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id
       FROM user_auth_providers
       WHERE user_id = ? AND provider = 'google'`,
      [req.user.userId],
    );

    return res.json({ success: true, data: { linked: rows.length > 0 } });
  } catch (error) {
    console.error("Google status error:", error.message);
    return fail(
      res,
      500,
      "GOOGLE_STATUS_FAILED",
      "Unable to check Google login.",
    );
  }
});

// POST /api/auth/google/link
// Matching emails alone never link an account. The user must be logged in, sign
// in to Google with the same email, and enter their Balnex password.
router.post("/link", requireAuth, async (req, res) => {
  try {
    const { identity, status, message } = await verifyGoogleCredential(
      req.body?.credential,
    );

    if (!identity) {
      return fail(
        res,
        status === 401 ? 400 : status,
        "GOOGLE_VERIFICATION_FAILED",
        message,
      );
    }

    const reply = await withPassword(req, async (connection, user) => {
      // This stops someone linking the wrong account on a shared phone.
      if (identity.email !== String(user.email).trim().toLowerCase()) {
        return refused(
          "GOOGLE_EMAIL_MISMATCH",
          "Choose the Google account that uses your Balnex login email.",
        );
      }

      const [rows] = await connection.execute(
        `SELECT user_id, provider_user_id
         FROM user_auth_providers
         WHERE provider = 'google'
           AND (provider_user_id = ? OR user_id = ?)
         FOR UPDATE`,
        [identity.googleId, user.id],
      );

      if (rows.some((row) => Number(row.user_id) !== Number(user.id))) {
        return refused(
          "GOOGLE_ALREADY_USED",
          "This Google account is linked to another Balnex account.",
        );
      }

      if (rows.some((row) => row.provider_user_id !== identity.googleId)) {
        return refused(
          "ANOTHER_GOOGLE_LINKED",
          "A different Google account is already linked. Unlink it first.",
        );
      }

      if (!rows.length) {
        await connection.execute(
          `INSERT INTO user_auth_providers
             (user_id, provider, provider_user_id)
           VALUES (?, 'google', ?)`,
          [user.id, identity.googleId],
        );
      }

      return {
        status: 200,
        body: {
          success: true,
          message: "Google is linked. You can now use it to log in.",
          data: { linked: true },
        },
      };
    });

    return res.status(reply.status).json(reply.body);
  } catch (error) {
    // Two requests can try to link at the same time. The database allows one.
    if (error.code === "ER_DUP_ENTRY") {
      return fail(
        res,
        409,
        "GOOGLE_ALREADY_USED",
        "This Google account couldn't be linked. Check Google login in Settings.",
      );
    }

    console.error("Google link error:", error.message);
    return fail(res, 500, "GOOGLE_LINK_FAILED", "Unable to link Google.");
  }
});

// POST /api/auth/google/unlink
router.post("/unlink", requireAuth, async (req, res) => {
  try {
    const reply = await withPassword(req, async (connection, user) => {
      const [result] = await connection.execute(
        `DELETE FROM user_auth_providers
         WHERE user_id = ? AND provider = 'google'`,
        [user.id],
      );

      if (!result.affectedRows) {
        return {
          status: 200,
          body: {
            success: true,
            message: "Google isn't linked.",
            data: { linked: false, logged_out: false },
          },
        };
      }

      // End every login, in case someone else used this Google account.
      await connection.execute(
        "UPDATE users SET token_version = token_version + 1 WHERE id = ?",
        [user.id],
      );

      return {
        status: 200,
        body: {
          success: true,
          message: "Google is unlinked. Log in with your email and password.",
          data: { linked: false, logged_out: true },
        },
      };
    });

    return res.status(reply.status).json(reply.body);
  } catch (error) {
    console.error("Google unlink error:", error.message);
    return fail(res, 500, "GOOGLE_UNLINK_FAILED", "Unable to unlink Google.");
  }
});

module.exports = router;
