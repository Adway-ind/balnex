const crypto = require("crypto");
const pool = require("../config/db");

const VALID_KEY = /^[A-Za-z0-9._:-]{16,100}$/;

// Requests being saved now. A retry must not get an error, such as "plan
// ended", while the first request may still be saved. This only covers one API
// process. The database still stops duplicates when there are several.
const active = new Set();

const hashRequest = (action, body) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify([action, body ?? null]))
    .digest("hex");

async function findReply({ businessId, key }) {
  const [rows] = await pool.execute(
    `SELECT request_hash, response
       FROM saved_requests
      WHERE business_id = ? AND request_key = ?
      LIMIT 1`,
    [businessId, key],
  );

  return rows[0] || null;
}

function sendSavedReply(req, res, saved) {
  const request = req.savedRequest;

  if (saved.request_hash !== request.hash) {
    // The key's first request was saved, so never say that nothing was.
    request.mayBeSaved = true;

    return res.status(409).json({
      success: false,
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "This request was already used with different details.",
    });
  }

  return res.status(200).json({ ...JSON.parse(saved.response), replayed: true });
}

/**
 * Stop a repeated request from being saved twice.
 *
 * Put this after requireAuth, but before checks that can change, such as the
 * plan. Then a retry gets the first reply, even if the plan has since ended.
 * The route must also use claimRequest and saveReply in its transaction.
 *
 * Requests without a key still work, so older apps don't stop working. They
 * aren't protected.
 *
 * `not_saved: true` in a reply proves that this request saved nothing. Without
 * it, clients must keep the key and check again.
 */
function protectRequest(action) {
  return async (req, res, next) => {
    const key = req.get("Idempotency-Key");

    if (key === undefined) return next();

    if (!VALID_KEY.test(key)) {
      return res.status(400).json({
        success: false,
        not_saved: true,
        code: "INVALID_IDEMPOTENCY_KEY",
        message: "A valid Idempotency-Key header is required.",
      });
    }

    const { businessId, userId } = req.user;
    const name = `${businessId}:${key}`;

    if (active.has(name)) {
      return res.status(409).json({
        success: false,
        code: "REQUEST_IN_PROGRESS",
        message: "Balnex is still saving this. Check again shortly.",
      });
    }

    active.add(name);

    const request = {
      businessId,
      userId,
      key,
      action,
      hash: hashRequest(action, req.body),
      mayBeSaved: false,
    };
    const sendJson = res.json.bind(res);

    req.savedRequest = request;

    // Routes reply after they commit or roll back, even if the client has
    // gone. "close" is too early, because the route may still be saving.
    res.json = (body) => {
      active.delete(name);

      const rejected =
        body?.success === false &&
        res.statusCode >= 400 &&
        res.statusCode < 500 &&
        !request.mayBeSaved;

      return sendJson(rejected ? { ...body, not_saved: true } : body);
    };
    // Covers errors that aren't sent as JSON.
    res.once("finish", () => active.delete(name));

    try {
      const saved = await findReply(request);

      return saved ? sendSavedReply(req, res, saved) : next();
    } catch (error) {
      console.error("Saved request check error:", error.message);

      if (error.code === "ER_NO_SUCH_TABLE") {
        // Without the table, no request with a key can have been saved.
        return res.status(503).json({
          success: false,
          not_saved: true,
          code: "REQUEST_PROTECTION_NOT_READY",
          message: "Saving isn't available yet. Run the saved requests migration.",
        });
      }

      return res.status(503).json({
        success: false,
        code: "REQUEST_CHECK_FAILED",
        message: "Unable to check this request. Try again shortly.",
      });
    }
  };
}

/**
 * Reserve the request's key. Call this first in the transaction. If another
 * process is saving the same request, this waits for it to finish.
 */
async function claimRequest(connection, req) {
  const request = req.savedRequest;
  if (!request) return;

  try {
    await connection.execute(
      `INSERT INTO saved_requests
         (business_id, request_key, user_id, action, request_hash)
       VALUES (?, ?, ?, ?, ?)`,
      [
        request.businessId,
        request.key,
        request.userId,
        request.action,
        request.hash,
      ],
    );
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;

    throw Object.assign(new Error("This request was already saved."), {
      code: "REQUEST_ALREADY_SAVED",
    });
  }
}

/** Save the reply with the change. Call this just before committing. */
async function saveReply(connection, req, reply) {
  const request = req.savedRequest;
  if (!request) return;

  const [result] = await connection.execute(
    `UPDATE saved_requests
        SET response = ?
      WHERE business_id = ? AND request_key = ?`,
    [JSON.stringify(reply), request.businessId, request.key],
  );

  if (result.affectedRows !== 1) {
    throw Object.assign(new Error("The reply could not be saved."), {
      code: "REPLY_NOT_SAVED",
    });
  }
}

/**
 * Commit the change. If this fails, the database may still have saved it, so
 * the reply must not say that nothing was saved.
 */
async function commitRequest(connection, req) {
  if (req.savedRequest) req.savedRequest.mayBeSaved = true;

  try {
    await connection.commit();
  } catch (error) {
    error.commitFailed = true;
    throw error;
  }
}

/**
 * Reply to a request that another process has just saved. Roll back first.
 * Returns false if this error is about something else.
 */
async function replyIfSaved(error, req, res) {
  if (error.code !== "REQUEST_ALREADY_SAVED") return false;

  req.savedRequest.mayBeSaved = true;

  try {
    const saved = await findReply(req.savedRequest);
    if (saved) {
      sendSavedReply(req, res, saved);
      return true;
    }
  } catch (readError) {
    console.error("Saved request check error:", readError.message);
  }

  res.status(503).json({
    success: false,
    code: "REQUEST_CHECK_FAILED",
    message: "Unable to check this request. Try again shortly.",
  });
  return true;
}

module.exports = {
  claimRequest,
  commitRequest,
  protectRequest,
  replyIfSaved,
  saveReply,
};
