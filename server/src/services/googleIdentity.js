const { OAuth2Client } = require("google-auth-library");

const client = new OAuth2Client();

const NETWORK_ERRORS = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENOTFOUND",
]);

/**
 * Check a Google ID token from the website or app. Both must request it for
 * GOOGLE_CLIENT_ID, which is the Web client ID.
 *
 * Return `{ identity }`, or the `{ status, message }` to send. The status is
 * 503 if Google couldn't be reached.
 */
async function verifyGoogleCredential(credential) {
  if (
    typeof credential !== "string" ||
    !credential ||
    credential.length > 10000
  ) {
    return { status: 400, message: "A valid Google credential is required." };
  }

  if (!process.env.GOOGLE_CLIENT_ID) {
    console.error("Google authentication configuration is missing.");
    return { status: 500, message: "Google authentication is not configured." };
  }

  let payload;

  try {
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch (error) {
    const status = error.response?.status;
    const unavailable =
      (status && status >= 500) || NETWORK_ERRORS.has(error.code);

    // Don't log the error itself, because it can include the token.
    console.warn("[GOOGLE TOKEN VERIFICATION FAILED]", {
      code: error.code,
      status,
    });

    return unavailable
      ? {
          status: 503,
          message:
            "Google authentication is temporarily unavailable. Please try again.",
        }
      : {
          status: 401,
          message: "Google authentication failed. Please sign in again.",
        };
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    return { status: 401, message: "Google account verification failed." };
  }

  const email = String(payload.email).trim().toLowerCase();

  if (email.length > 255) {
    return { status: 401, message: "Invalid Google account email." };
  }

  return {
    identity: {
      // Google never changes this ID, but an email can change.
      googleId: String(payload.sub),
      email,
      name:
        typeof payload.name === "string" && payload.name.trim()
          ? payload.name.trim().slice(0, 150)
          : email.split("@")[0].slice(0, 150),
    },
  };
}

module.exports = { verifyGoogleCredential };
