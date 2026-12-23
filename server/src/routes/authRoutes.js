const crypto = require("node:crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const pool = require("../config/db");

const {
  sendNotificationEmail,
  sendPasswordResetEmail,
} = require("../services/emailService");

const { requireAuth } = require("../middleware/authMiddleware");
const { verifyGoogleCredential } = require("../services/googleIdentity");
const { checkPassword } = require("../services/passwordCheck");

const { TRIAL_DAYS } = require("../config/product");

const router = express.Router();
router.use((req, res, next) => {
  console.log("AUTH ROUTER REACHED:", req.method, req.originalUrl);
  next();
});

function createToken(user) {
  return jwt.sign(
    {
      userId: user.id,
      // The business in use. Without it, the login's first business is used.
      ...(user.businessId ? { businessId: Number(user.businessId) } : {}),
      tokenVersion: Number(user.token_version ?? 0),
    },
    process.env.JWT_SECRET,
    { expiresIn: "1d" },
  );
}

function generateVerificationToken() {
  return crypto.randomBytes(32).toString("hex");
}

function hashVerificationToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function getPasswordResetUrl(token) {
  return `${getBusinessAppUrl()}/reset-password?token=${encodeURIComponent(token)}`;
}

function getBusinessAppUrl() {
  return (process.env.BUSINESS_APP_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
}

// POST /api/auth/google
// Verifies Google identity and logs in or registers a business owner.
router.post("/google", async (req, res) => {
  const { credential, businessName } = req.body || {};

  if (!process.env.JWT_SECRET) {
    console.error("Google authentication configuration is missing.");

    return res.status(500).json({
      success: false,
      message: "Google authentication is not configured.",
    });
  }

  let connection;

  try {
    const google = await verifyGoogleCredential(credential);

    if (!google.identity) {
      return res
        .status(google.status)
        .json({ success: false, message: google.message });
    }

    const { googleId, email, name } = google.identity;

    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Check whether this Google identity is already linked.
    const [linkedUsers] = await connection.execute(
      `SELECT
         u.id,
         u.business_id,
         u.name,
         u.email,
         u.role,
         u.token_version,
         b.account_status,
         b.name AS business_name
       FROM user_auth_providers p
       INNER JOIN users u ON u.id = p.user_id
       LEFT JOIN businesses b ON b.id = u.business_id
       WHERE p.provider = 'google'
         AND p.provider_user_id = ?
       LIMIT 1
       FOR UPDATE`,
      [googleId],
    );

    // Existing linked Google account: authenticate it.
    if (linkedUsers.length > 0) {
      const row = linkedUsers[0];

      if (!row.business_id || row.account_status !== "ACTIVE") {
        await connection.rollback();

        return res.status(403).json({
          success: false,
          code: "BUSINESS_ACCOUNT_SUSPENDED",
          message: "Your Balnex account is currently suspended.",
        });
      }

      // Preserve Balnex's persistent and temporary security locks.
      await connection.execute(
        `INSERT IGNORE INTO business_user_login_security (user_id)
         VALUES (?)`,
        [row.id],
      );

      const [securityRows] = await connection.execute(
        `SELECT
           lock_stage,
           locked_until,
           (locked_until IS NOT NULL AND locked_until > NOW())
             AS is_temporarily_locked
         FROM business_user_login_security
         WHERE user_id = ?
         FOR UPDATE`,
        [row.id],
      );

      const security = securityRows[0];

      if (security.lock_stage === "SECURITY_LOCKED") {
        await connection.rollback();

        return res.status(423).json({
          success: false,
          code: "BUSINESS_ACCOUNT_SECURITY_LOCKED",
          message: "Security verification is required.",
        });
      }

      if (Number(security.is_temporarily_locked)) {
        await connection.rollback();

        return res.status(423).json({
          success: false,
          code: "BUSINESS_ACCOUNT_TEMPORARILY_LOCKED",
          message: "Your account is temporarily locked. Try again later.",
          lockedUntil: security.locked_until,
        });
      }

      await connection.commit();

      const user = {
        id: Number(row.id),
        businessId: Number(row.business_id),
        name: row.name,
        email: row.email,
        role: row.role,
        token_version: Number(row.token_version),
      };

      return res.json({
        success: true,
        message: "Google login successful.",
        token: createToken(user),
        user,
      });
    }

    // Do not automatically link Google to an existing password account.
    const [existingUsers] = await connection.execute(
      `SELECT id FROM users WHERE email = ? LIMIT 1`,
      [email],
    );

    if (existingUsers.length > 0) {
      await connection.rollback();

      return res.status(409).json({
        success: false,
        code: "GOOGLE_ACCOUNT_LINK_REQUIRED",
        message:
          "An account with this email already exists. Log in using your password before linking Google.",
      });
    }

    // A new Google registration requires a business name.
    const cleanBusinessName =
      typeof businessName === "string" ? businessName.trim() : "";

    if (!cleanBusinessName || cleanBusinessName.length > 150) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        code: "BUSINESS_NAME_REQUIRED",
        message: "Enter a valid business name to create your Balnex account.",
      });
    }

    // Find the active Basic plan.
    const [plans] = await connection.execute(
      `SELECT id
       FROM subscription_plans
       WHERE plan_key = 'BASIC' AND is_active = 1
       LIMIT 1`,
    );

    if (!plans.length) {
      await connection.rollback();

      return res.status(503).json({
        success: false,
        message: "The Basic trial plan is currently unavailable.",
      });
    }

    // Generate an unpredictable password hash for the NOT NULL
    // password_hash column. This random password is never returned.
    const randomPassword = crypto.randomBytes(48).toString("base64url");
    const passwordHash = await bcrypt.hash(randomPassword, 12);

    // Create business.
    const [businessResult] = await connection.execute(
      `INSERT INTO businesses (name) VALUES (?)`,
      [cleanBusinessName],
    );

    const businessId = Number(businessResult.insertId);

    // Create owner.
    const [userResult] = await connection.execute(
      `INSERT INTO users
        (business_id, name, email, password_hash, role)
       VALUES (?, ?, ?, ?, 'OWNER')`,
      [businessId, name, email, passwordHash],
    );

    const userId = Number(userResult.insertId);

    // Link the verified Google identity.
    await connection.execute(
      `INSERT INTO user_auth_providers
        (user_id, provider, provider_user_id)
       VALUES (?, 'google', ?)`,
      [userId, googleId],
    );

    // Create the same Basic trial as normal registration.
    await connection.execute(
      `INSERT INTO business_subscriptions (
         business_id,
         plan_id,
         status,
         billing_cycle,
         trial_starts_at,
         trial_ends_at,
         current_period_starts_at,
         current_period_ends_at
       )
       VALUES (
         ?, ?, 'TRIALING', 'MONTHLY',
         NOW(), DATE_ADD(NOW(), INTERVAL ${TRIAL_DAYS} DAY),
         NOW(), DATE_ADD(NOW(), INTERVAL ${TRIAL_DAYS} DAY)
       )`,
      [businessId, plans[0].id],
    );

    // Create trial usage tracking.
    await connection.execute(
      `INSERT INTO business_trial_usage (
         business_id,
         trial_starts_at,
         trial_ends_at
       )
       SELECT
         business_id,
         trial_starts_at,
         trial_ends_at
       FROM business_subscriptions
       WHERE business_id = ?
       ORDER BY id DESC
       LIMIT 1`,
      [businessId],
    );

    // Initialize login security tracking.
    await connection.execute(
      `INSERT IGNORE INTO business_user_login_security (user_id)
       VALUES (?)`,
      [userId],
    );

    await connection.commit();

    const user = {
      id: userId,
      businessId,
      name,
      email,
      role: "OWNER",
      token_version: 0,
    };

    return res.status(201).json({
      success: true,
      message: "Google registration successful. Your Basic trial has started.",
      token: createToken(user),
      user,
      business: {
        id: businessId,
        name: cleanBusinessName,
      },
    });
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    if (
      error.message?.includes("Token used too early") ||
      error.name === "OAuth2ClientError"
    ) {
      return res.status(401).json({
        success: false,
        message: "Google authentication failed. Please try again.",
      });
    }

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message:
          "This account may already be registered. Please try signing in again.",
      });
    }

    console.error("[GOOGLE AUTH ERROR]", {
      code: error.code,
      message: error.message,
    });

    return res.status(500).json({
      success: false,
      message: "Unable to authenticate with Google.",
    });
  } finally {
    if (connection) connection.release();
  }
});

// POST /api/auth/register
// Creates a business and its owner account.
router.post("/register", async (req, res) => {
  console.log("PUBLIC REGISTER ROUTE REACHED");
  console.log("Registration request body received:", {
    hasBusinessName: Boolean(req.body?.businessName),
    hasName: Boolean(req.body?.name),
    hasEmail: Boolean(req.body?.email),
    hasPassword: Boolean(req.body?.password),
  });

  const { businessName, name, email, password } = req.body || {};

  const cleanBusinessName =
    typeof businessName === "string" ? businessName.trim() : "";
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";

  if (
    !cleanBusinessName ||
    cleanBusinessName.length > 150 ||
    !cleanName ||
    cleanName.length > 150
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid business name and owner name.",
    });
  }

  if (
    cleanEmail.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
  ) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid email address.",
    });
  }

  if (
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 72
  ) {
    return res.status(400).json({
      success: false,
      message: "Password must contain 8 to 72 characters.",
    });
  }

  if (!process.env.JWT_SECRET) {
    console.error("JWT_SECRET is not configured.");

    return res.status(500).json({
      success: false,
      message: "Authentication is not configured.",
    });
  }

  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Check whether the email is already registered.
    const [existingUsers] = await connection.execute(
      "SELECT id FROM users WHERE email = ? LIMIT 1",
      [cleanEmail],
    );

    if (existingUsers.length > 0) {
      await connection.rollback();

      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }

    // Find the active Basic plan before creating any records.
    const [plans] = await connection.execute(
      `SELECT id
     FROM subscription_plans
     WHERE plan_key = 'BASIC' AND is_active = 1
     LIMIT 1`,
    );

    if (plans.length === 0) {
      await connection.rollback();

      return res.status(503).json({
        success: false,
        message:
          "Registration is temporarily unavailable because the Basic trial plan is not configured.",
      });
    }

    const basicPlanId = plans[0].id;
    const passwordHash = await bcrypt.hash(password, 12);

    // Create the business.
    const [businessResult] = await connection.execute(
      "INSERT INTO businesses (name) VALUES (?)",
      [cleanBusinessName],
    );

    const businessId = Number(businessResult.insertId);

    // Create the owner account.
    const [userResult] = await connection.execute(
      `INSERT INTO users
      (business_id, name, email, password_hash, role)
     VALUES (?, ?, ?, ?, 'OWNER')`,
      [businessId, cleanName, cleanEmail, passwordHash],
    );

    // Assign the Basic plan with a free trial.
    await connection.execute(
      `INSERT INTO business_subscriptions (
       business_id,
       plan_id,
       status,
       billing_cycle,
       trial_starts_at,
       trial_ends_at,
       current_period_starts_at,
       current_period_ends_at
     )
     VALUES (
  ?, ?, 'TRIALING', 'MONTHLY',
  NOW(), DATE_ADD(NOW(), INTERVAL ${TRIAL_DAYS} DAY),
  NOW(), DATE_ADD(NOW(), INTERVAL ${TRIAL_DAYS} DAY)
)`,
      [businessId, basicPlanId],
    );

    // Create trial usage tracking for this business.
    await connection.execute(
      `INSERT INTO business_trial_usage (
     business_id,
     trial_starts_at,
     trial_ends_at
   )
   SELECT
     business_id,
     trial_starts_at,
     trial_ends_at
   FROM business_subscriptions
   WHERE business_id = ?
   ORDER BY id DESC
   LIMIT 1`,
      [businessId],
    );

    // Commit all three records together.
    await connection.commit();
    console.log("[REGISTRATION SUCCESS]", {
      businessId,
      userId: Number(userResult.insertId),
    });

    const user = {
      id: Number(userResult.insertId),
      businessId,
      name: cleanName,
      email: cleanEmail,
      role: "OWNER",
      token_version: 0,
    };

    const token = createToken(user);

    return res.status(201).json({
      success: true,
      message: "Business, owner account, and Basic trial created successfully.",
      token,
      user,
      business: {
        id: businessId,
        name: cleanBusinessName,
      },
    });
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    console.error("[REGISTRATION ERROR]", {
      code: error.code,
      message: error.message,
      sqlMessage: error.sqlMessage,
    });

    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to register your business.",
    });
  } finally {
    if (connection) connection.release();
  }
});

// POST /api/auth/login

router.post("/login", async (req, res) => {
  const { email, password } = req.body || {};

  const cleanEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";

  if (!cleanEmail || typeof password !== "string" || !password.length) {
    return res.status(400).json({
      success: false,
      message: "Email and password are required.",
    });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({
      success: false,
      message: "Authentication is not configured.",
    });
  }

  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [users] = await connection.execute(
      `SELECT
         u.id,
         u.business_id,
         u.name,
         u.email,
         u.password_hash,
         u.role,
         u.token_version,
         b.account_status,
         b.name AS business_name
       FROM users u
       LEFT JOIN businesses b ON b.id = u.business_id
       WHERE u.email = ?
       LIMIT 1
       FOR UPDATE`,
      [cleanEmail],
    );

    if (!users.length) {
      await connection.rollback();

      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    const row = users[0];

    const failure = await checkPassword(connection, {
      userId: row.id,
      passwordHash: row.password_hash,
      password,
    });

    if (failure) {
      // This also saves the failed attempt.
      await connection.commit();
      return res.status(failure.status).json(failure.body);
    }

    // Preserve existing business suspension protection.
    if (!row.business_id || row.account_status !== "ACTIVE") {
      await connection.commit();

      return res.status(403).json({
        success: false,
        code: "BUSINESS_ACCOUNT_SUSPENDED",
        message: "Your Balnex account is currently suspended.",
        hint: "Please contact Balnex Support for assistance. Your business data and financial records are preserved.",
      });
    }

    await connection.commit();

    const user = {
      id: Number(row.id),
      businessId: Number(row.business_id),
      name: row.name,
      email: row.email,
      role: row.role,
      token_version: Number(row.token_version),
    };

    return res.json({
      success: true,
      message: "Login successful.",
      token: createToken(user),
      user,
    });
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to log in.",
    });
  } finally {
    if (connection) connection.release();
  }
});

router.post("/request-security-verification", async (req, res) => {
  const genericResponse = {
    success: true,
    message:
      "If your account requires verification, an email will be sent when eligible.",
  };

  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";

  if (!email || email.length > 255) {
    return res.json(genericResponse);
  }

  let connection;
  let token;
  let tokenId;
  let recipient;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [users] = await connection.execute(
      `SELECT id, email, name
       FROM users
       WHERE email = ?
       LIMIT 1`,
      [email],
    );

    if (!users.length) {
      await connection.commit();
      return res.json(genericResponse);
    }

    const user = users[0];

    const [securityRows] = await connection.execute(
      `SELECT lock_stage
       FROM business_user_login_security
       WHERE user_id = ?
       FOR UPDATE`,
      [user.id],
    );

    if (
      !securityRows.length ||
      securityRows[0].lock_stage !== "SECURITY_LOCKED"
    ) {
      await connection.commit();
      return res.json(genericResponse);
    }

    // One verification email request per account per 60 seconds.
    const [recentTokens] = await connection.execute(
      `SELECT id
   FROM business_login_verification_tokens
   WHERE user_id = ?
     AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND)
   ORDER BY id DESC
   LIMIT 1
   FOR UPDATE`,
      [user.id],
    );

    if (recentTokens.length) {
      await connection.commit();
      return res.json(genericResponse);
    }

    token = generateVerificationToken();
    const tokenHash = hashVerificationToken(token);

    // Invalidate older unused verification links.
    await connection.execute(
      `UPDATE business_login_verification_tokens
       SET used_at = NOW()
       WHERE user_id = ?
         AND used_at IS NULL`,
      [user.id],
    );

    const [insertResult] = await connection.execute(
      `INSERT INTO business_login_verification_tokens
       (user_id, token_hash, expires_at)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`,
      [user.id, tokenHash],
    );

    tokenId = insertResult.insertId;
    recipient = user.email;

    await connection.commit();

    const verificationUrl = `${getBusinessAppUrl()}/verify-security?token=${encodeURIComponent(token)}`;
    const mobileVerificationUrl = `balnexmobile://verify-security?token=${encodeURIComponent(token)}`;

    try {
      await sendNotificationEmail({
        to: recipient,
        subject: "Verify your Balnex account",
        text: `Hello ${user.name},

Your Balnex account requires security verification.

Open this link to restore access:
${verificationUrl}

To verify in the Balnex mobile app:
${mobileVerificationUrl}

This link expires in 10 minutes and can only be used once.

If you did not request this verification, you can ignore this email.

Regards,
Balnex Support Team`,
        html: `
          <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1e293b">
            <h2>Balnex account verification</h2>
            <p>Hello ${String(user.name).replace(
              /[&<>"']/g,
              (c) =>
                ({
                  "&": "&amp;",
                  "<": "&lt;",
                  ">": "&gt;",
                  '"': "&quot;",
                  "'": "&#39;",
                })[c],
            )},</p>
            <p>Your account requires security verification.</p>
            <p>
              <a href="${verificationUrl}"
                 style="display:inline-block;padding:12px 22px;background:#4f46e5;color:white;text-decoration:none;border-radius:8px">
                Verify Account
              </a>
            </p>
            <p>
              <a href="${mobileVerificationUrl}">Verify in the Balnex mobile app</a>
            </p>
            <p>This link expires in 10 minutes and can only be used once.</p>
            <p>If you did not request this, ignore this email.</p>
            <p>Balnex Support Team</p>
          </div>
        `,
      });
    } catch (emailError) {
      // Never unlock an account when email delivery fails.
      await pool.execute(
        `UPDATE business_login_verification_tokens
         SET used_at = NOW()
         WHERE id = ? AND used_at IS NULL`,
        [tokenId],
      );

      console.error("[SECURITY VERIFICATION EMAIL FAILED]", {
        userId: user.id,
        message: emailError.message,
      });
    }

    return res.json(genericResponse);
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    console.error("Security verification request error:", error);

    return res.json(genericResponse);
  } finally {
    if (connection) connection.release();
  }
});

router.post("/verify-security-lock", async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";

  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({
      success: false,
      message: "Invalid or expired verification link.",
    });
  }

  const tokenHash = hashVerificationToken(token);
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Initial lookup identifies which user's security row to lock.
    const [initialTokens] = await connection.execute(
      `SELECT user_id
       FROM business_login_verification_tokens
       WHERE token_hash = ?
       LIMIT 1`,
      [tokenHash],
    );

    if (!initialTokens.length) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message: "Invalid or expired verification link.",
      });
    }

    const userId = initialTokens[0].user_id;

    // Keep lock ordering consistent with the request endpoint.
    const [securityRows] = await connection.execute(
      `SELECT lock_stage
       FROM business_user_login_security
       WHERE user_id = ?
       FOR UPDATE`,
      [userId],
    );

    const [tokens] = await connection.execute(
      `SELECT id, used_at, expires_at,
              (expires_at > NOW()) AS is_valid
       FROM business_login_verification_tokens
       WHERE token_hash = ? AND user_id = ?
       LIMIT 1
       FOR UPDATE`,
      [tokenHash, userId],
    );

    if (
      !tokens.length ||
      tokens[0].used_at !== null ||
      !Number(tokens[0].is_valid) ||
      !securityRows.length ||
      securityRows[0].lock_stage !== "SECURITY_LOCKED"
    ) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message: "Invalid or expired verification link.",
      });
    }

    // Consume token and unlock account atomically.
    await connection.execute(
      `UPDATE business_login_verification_tokens
       SET used_at = NOW()
       WHERE id = ? AND used_at IS NULL`,
      [tokens[0].id],
    );

    await connection.execute(
      `UPDATE business_user_login_security
       SET failed_attempts = 0,
           lock_stage = 'INITIAL',
           locked_until = NULL,
           security_locked_at = NULL
       WHERE user_id = ?`,
      [userId],
    );

    await connection.commit();

    return res.json({
      success: true,
      message: "Your Balnex account has been verified. You can now log in.",
    });
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    console.error("Security verification error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify your account.",
    });
  } finally {
    if (connection) connection.release();
  }
});

// POST /api/auth/forgot-password
router.post("/forgot-password", async (req, res) => {
  const genericResponse = {
    success: true,
    message:
      "If an account exists with this email, password reset instructions will be sent.",
  };

  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";

  if (!email || email.length > 255) {
    return res.json(genericResponse);
  }

  let connection;
  let tokenId;
  let user;
  let resetToken;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [users] = await connection.execute(
      `SELECT id, name, email
       FROM users
       WHERE email = ?
       LIMIT 1
       FOR UPDATE`,
      [email],
    );

    if (!users.length) {
      await connection.commit();
      return res.json(genericResponse);
    }

    user = users[0];

    // One reset email per account per 60 seconds.
    const [recentTokens] = await connection.execute(
      `SELECT id
       FROM password_reset_tokens
       WHERE user_id = ?
         AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND)
       ORDER BY id DESC
       LIMIT 1`,
      [user.id],
    );

    if (recentTokens.length) {
      await connection.commit();
      return res.json(genericResponse);
    }

    resetToken = generateVerificationToken();
    const tokenHash = hashVerificationToken(resetToken);

    // Invalidate previous unused reset links.
    await connection.execute(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE user_id = ?
         AND used_at IS NULL`,
      [user.id],
    );

    const [insertResult] = await connection.execute(
      `INSERT INTO password_reset_tokens
       (user_id, token_hash, expires_at)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE))`,
      [user.id, tokenHash],
    );

    tokenId = insertResult.insertId;

    await connection.commit();

    const resetUrl = getPasswordResetUrl(resetToken);
    const mobileResetUrl = `balnexmobile://reset-password?token=${encodeURIComponent(resetToken)}`;

    try {
      await sendPasswordResetEmail({
        to: user.email,
        name: user.name,
        resetUrl,
        mobileUrl: mobileResetUrl,
      });
    } catch (emailError) {
      await pool.execute(
        `UPDATE password_reset_tokens
         SET used_at = NOW()
         WHERE id = ? AND used_at IS NULL`,
        [tokenId],
      );

      console.error("[PASSWORD RESET EMAIL FAILED]", {
        userId: user.id,
        message: emailError.message,
      });
    }

    return res.json(genericResponse);
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    console.error("[FORGOT PASSWORD ERROR]", {
      code: error.code,
      message: error.message,
    });

    return res.json(genericResponse);
  } finally {
    if (connection) connection.release();
  }
});

// POST /api/auth/reset-password
router.post("/reset-password", async (req, res) => {
  const { token, newPassword } = req.body || {};

  if (
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/i.test(token) ||
    typeof newPassword !== "string" ||
    newPassword.length < 8 ||
    newPassword.length > 72
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid or expired reset link, or invalid password.",
    });
  }

  const tokenHash = hashVerificationToken(token);
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Identify the user associated with this token.
    const [initialTokens] = await connection.execute(
      `SELECT user_id
       FROM password_reset_tokens
       WHERE token_hash = ?
       LIMIT 1`,
      [tokenHash],
    );

    if (!initialTokens.length) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message: "Invalid or expired reset link.",
      });
    }

    const userId = initialTokens[0].user_id;

    // Lock user first to serialize password resets for this account.
    const [users] = await connection.execute(
      `SELECT id
       FROM users
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [userId],
    );

    // Lock and validate the reset token.
    const [tokens] = await connection.execute(
      `SELECT id, used_at,
              (expires_at > NOW()) AS is_valid
       FROM password_reset_tokens
       WHERE token_hash = ? AND user_id = ?
       LIMIT 1
       FOR UPDATE`,
      [tokenHash, userId],
    );

    if (
      !users.length ||
      !tokens.length ||
      tokens[0].used_at !== null ||
      !Number(tokens[0].is_valid)
    ) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message: "Invalid or expired reset link.",
      });
    }

    // Hash the new password.
    const passwordHash = await bcrypt.hash(newPassword, 12);

    // Update password and consume token atomically.
    await connection.execute(
      `UPDATE users
   SET password_hash = ?,
       token_version = token_version + 1
   WHERE id = ?`,
      [passwordHash, userId],
    );

    await connection.execute(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE id = ? AND used_at IS NULL`,
      [tokens[0].id],
    );

    await connection.commit();

    return res.json({
      success: true,
      message: "Password reset successfully. You can now log in.",
    });
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }

    console.error("[RESET PASSWORD ERROR]", {
      code: error.code,
      message: error.message,
    });

    return res.status(500).json({
      success: false,
      message: "Unable to reset password.",
    });
  } finally {
    if (connection) connection.release();
  }
});

// GET /api/auth/profile
router.get("/profile", requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
         u.id,
         u.name,
         u.email,
         u.role,
         u.business_id,
         b.name AS business_name
       FROM users u
       LEFT JOIN businesses b ON b.id = ?
       WHERE u.id = ?
       LIMIT 1`,
      [req.user.businessId, req.user.userId],
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User profile not found.",
      });
    }

    const user = rows[0];

    return res.json({
      success: true,
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        businessId: req.user.businessId,
        homeBusinessId: req.user.homeBusinessId,
        businessName: user.business_name,
      },
    });
  } catch (error) {
    console.error("Profile fetch error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load profile.",
    });
  }
});

module.exports = router;
module.exports.createToken = createToken;
