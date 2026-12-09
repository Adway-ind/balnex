const crypto = require("crypto");
const pool = require("../config/db");

// How long a link keeps working.
const LINK_DAYS = 30;
// Links made at once, as for one customer's unpaid invoices.
const MAX_LINKS = 10;
// 24 random bytes, written as 32 URL-safe characters.
const TOKEN = /^[A-Za-z0-9_-]{32}$/;

const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

/** Where customers open links: the API's public address. */
function publicBaseUrl(req) {
  const configured = String(process.env.PUBLIC_API_URL || "").trim();
  if (configured) return configured.replace(/\/+$/, "");
  return `${req.protocol}://${req.get("host")}`;
}

/**
 * Make a private link for each of this business's invoices. Cancelled
 * invoices get none. Returns [{ invoice_id, invoice_number, url }] in the
 * order asked, or null if any invoice isn't this business's.
 */
async function createShareLinks({ req, businessId, userId, invoiceIds }) {
  const ids = [...new Set(invoiceIds)].slice(0, MAX_LINKS);
  if (!ids.length) return [];

  const [invoices] = await pool.query(
    `SELECT id, invoice_number, status
       FROM invoices
      WHERE business_id = ? AND id IN (?)`,
    [businessId, ids],
  );
  if (invoices.length !== ids.length) return null;

  const byId = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const base = publicBaseUrl(req);
  const links = [];
  const rows = [];

  for (const id of ids) {
    const invoice = byId.get(id);
    if (String(invoice.status || "").toUpperCase() === "CANCELLED") continue;
    const token = crypto.randomBytes(24).toString("base64url");
    rows.push([businessId, id, hashToken(token), userId || null]);
    links.push({
      invoice_id: id,
      invoice_number: invoice.invoice_number,
      url: `${base}/api/share/i/${token}`,
    });
  }

  if (rows.length) {
    await pool.query(
      `INSERT INTO invoice_share_links
         (business_id, invoice_id, token_hash, created_by_user_id, expires_at)
       VALUES ${rows.map(() => `(?, ?, ?, ?, NOW() + INTERVAL ${LINK_DAYS} DAY)`).join(", ")}`,
      rows.flat(),
    );
  }

  return links;
}

/**
 * The invoice a link opens, or null if the link isn't valid or has
 * expired. Counts the visit.
 */
async function openShareLink(token) {
  if (typeof token !== "string" || !TOKEN.test(token)) return null;

  const [rows] = await pool.execute(
    `SELECT id, business_id, invoice_id
       FROM invoice_share_links
      WHERE token_hash = ? AND expires_at > NOW()
      LIMIT 1`,
    [hashToken(token)],
  );
  if (!rows.length) return null;

  await pool.execute(
    `UPDATE invoice_share_links
        SET open_count = open_count + 1, last_opened_at = NOW()
      WHERE id = ?`,
    [rows[0].id],
  );
  return { businessId: rows[0].business_id, invoiceId: rows[0].invoice_id };
}

module.exports = { createShareLinks, openShareLink, LINK_DAYS, MAX_LINKS };
