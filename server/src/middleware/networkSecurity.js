// Settings for running the API behind Cloudflare and the Vercel admin panel.
// Every setting is optional. Without them, the API works as it did before.
const crypto = require("crypto");
const net = require("net");

const PROXY_KEY_HEADER = "x-balnex-proxy-key";
const CLIENT_IP_HEADER = "x-balnex-client-ip";
const MIN_PROXY_KEY_LENGTH = 32;
const DEFAULT_ORIGINS = ["http://localhost:3000", "http://localhost:5173"];

/**
 * Which proxies may say who the visitor is. The default, "loopback", trusts
 * only programs on this server, such as Cloudflare's tunnel. Use an address
 * list, such as "loopback, 192.168.1.20", if the tunnel runs on another
 * computer. Never "true", which would let anyone fake their address.
 */
function getTrustProxy(value = process.env.TRUST_PROXY) {
  const text = String(value ?? "").trim();
  if (!text) return "loopback";
  if (/^(true|\*)$/i.test(text)) {
    throw new Error('TRUST_PROXY can\'t be "true". List the proxies instead.');
  }
  if (/^\d+$/.test(text)) return Number(text);

  const names = ["loopback", "linklocal", "uniquelocal"];
  const list = text.split(",").map((item) => item.trim()).filter(Boolean);
  for (const item of list) {
    const [address, bits] = item.split("/");
    const ok =
      names.includes(item) ||
      (net.isIP(address) &&
        (bits === undefined ||
          (/^\d+$/.test(bits) && Number(bits) <= (net.isIPv4(address) ? 32 : 128))));
    if (!ok) throw new Error(`TRUST_PROXY has an invalid entry: ${item}`);
  }
  return list;
}

/** The websites that may call the API from a browser. Apps aren't affected. */
function getAllowedOrigins(value = process.env.ALLOWED_ORIGINS) {
  const text = String(value ?? "").trim();
  if (!text) return DEFAULT_ORIGINS;

  return text.split(",").map((item) => {
    const origin = item.trim().replace(/\/+$/, "");
    let url;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(`ALLOWED_ORIGINS has an invalid address: ${origin}`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin) {
      throw new Error(`ALLOWED_ORIGINS needs addresses like https://app.example.com, not ${origin}`);
    }
    return origin;
  });
}

function getProxyKey(value = process.env.BALNEX_PROXY_KEY) {
  const key = String(value ?? "");
  if (!key) return "";
  if (key.length < MIN_PROXY_KEY_LENGTH) {
    throw new Error(`BALNEX_PROXY_KEY must have at least ${MIN_PROXY_KEY_LENGTH} characters.`);
  }
  return key;
}

const sameText = (a, b) => {
  const first = crypto.createHash("sha256").update(String(a)).digest();
  const second = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(first, second);
};

/**
 * The admin panel runs on Vercel, so every admin request comes from Vercel's
 * servers. It sends the person's address with a secret key. Only a request
 * with the right key can set the address. These headers are always removed,
 * so nothing later can use them.
 */
function createClientIpFromAdminPanel(key = getProxyKey()) {
  return (req, res, next) => {
    const sentKey = req.headers[PROXY_KEY_HEADER];
    const sentIp = String(req.headers[CLIENT_IP_HEADER] ?? "").trim();
    delete req.headers[PROXY_KEY_HEADER];
    delete req.headers[CLIENT_IP_HEADER];

    if (key && typeof sentKey === "string" && sameText(sentKey, key) && net.isIP(sentIp)) {
      Object.defineProperty(req, "ip", { value: sentIp, configurable: true, enumerable: true });
    }
    next();
  };
}

/** Refuse requests that didn't use HTTPS, if REQUIRE_HTTPS is "true". */
function createRequireHttps(on = process.env.REQUIRE_HTTPS === "true") {
  return (req, res, next) => {
    if (!on || req.secure) return next();
    return res.status(403).json({
      success: false,
      code: "HTTPS_REQUIRED",
      message: "Use https:// to connect to Balnex.",
    });
  };
}

module.exports = {
  createClientIpFromAdminPanel,
  createRequireHttps,
  getAllowedOrigins,
  getProxyKey,
  getTrustProxy,
};
