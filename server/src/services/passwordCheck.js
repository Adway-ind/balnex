const bcrypt = require("bcryptjs");

const failed = (status, code, message, extra = {}) => ({
  status,
  body: { success: false, ...(code ? { code } : {}), message, ...extra },
});

const temporarilyLocked = (message, extra) =>
  failed(423, "BUSINESS_ACCOUNT_TEMPORARILY_LOCKED", message, extra);

const securityLocked = () =>
  failed(
    423,
    "BUSINESS_ACCOUNT_SECURITY_LOCKED",
    "Security verification is required.",
  );

/**
 * Check a password and update the account's failed attempts and locks.
 *
 * Logging in and linking Google must both use this, so that neither can be used
 * to get around the limit on wrong passwords. Call it inside a transaction that
 * has locked the user's row. Always commit afterwards, even if it fails, or the
 * failed attempt won't be counted.
 *
 * Return null if the password is correct. Otherwise, return the reply to send.
 */
async function checkPassword(connection, { userId, passwordHash, password }) {
  // Create a security record the first time it's needed.
  await connection.execute(
    "INSERT IGNORE INTO business_user_login_security (user_id) VALUES (?)",
    [userId],
  );

  const [rows] = await connection.execute(
    `SELECT
       failed_attempts,
       lock_stage,
       locked_until,
       (locked_until IS NOT NULL AND locked_until > NOW())
         AS is_temporarily_locked
     FROM business_user_login_security
     WHERE user_id = ?
     FOR UPDATE`,
    [userId],
  );
  const security = rows[0];

  if (security.lock_stage === "SECURITY_LOCKED") return securityLocked();

  if (Number(security.is_temporarily_locked)) {
    return temporarilyLocked(
      "Too many failed login attempts. Try again after one minute.",
      { lockedUntil: security.locked_until },
    );
  }

  if (await bcrypt.compare(password, passwordHash)) {
    // Clear earlier failed attempts.
    await connection.execute(
      `UPDATE business_user_login_security
       SET failed_attempts = 0,
           lock_stage = 'INITIAL',
           locked_until = NULL,
           security_locked_at = NULL
       WHERE user_id = ?`,
      [userId],
    );
    return null;
  }

  const attempts = Number(security.failed_attempts) + 1;

  // Three wrong passwords lock the account for one minute. Five more lock it
  // until the user verifies their email.
  if (security.lock_stage === "INITIAL" && attempts >= 3) {
    await connection.execute(
      `UPDATE business_user_login_security
       SET failed_attempts = 0,
           lock_stage = 'SECOND_STAGE',
           locked_until = DATE_ADD(NOW(), INTERVAL 1 MINUTE)
       WHERE user_id = ?`,
      [userId],
    );
    return temporarilyLocked(
      "Three failed attempts. Your account is locked for one minute.",
    );
  }

  if (security.lock_stage === "SECOND_STAGE" && attempts >= 5) {
    await connection.execute(
      `UPDATE business_user_login_security
       SET failed_attempts = 5,
           lock_stage = 'SECURITY_LOCKED',
           locked_until = NULL,
           security_locked_at = NOW()
       WHERE user_id = ?`,
      [userId],
    );
    return securityLocked();
  }

  // A lock that has ended can be cleared.
  await connection.execute(
    `UPDATE business_user_login_security
     SET failed_attempts = ?, locked_until = NULL
     WHERE user_id = ?`,
    [attempts, userId],
  );

  return failed(401, "", "Invalid email or password.");
}

module.exports = { checkPassword };
