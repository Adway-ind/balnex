const crypto = require("crypto");

// The server and the signup page in the browser both use this version.
const GRAPH_VERSION = process.env.WHATSAPP_GRAPH_API_VERSION || "v25.0";

const MAX_PAGES = 10;

// `expose` marks messages that are safe to show to the user.
function whatsappError(status, code, message) {
  return Object.assign(new Error(message), { status, code, expose: true });
}

function createAppSecretProof(token) {
  const appSecret = process.env.META_APP_SECRET;

  if (!appSecret) {
    throw whatsappError(
      503,
      "META_APP_SECRET_NOT_CONFIGURED",
      "Meta is not set up on the server.",
    );
  }

  return crypto.createHmac("sha256", appSecret).update(token).digest("hex");
}

async function graphRequest(
  path,
  { token = null, method = "GET", params = {}, body = null } = {},
) {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`);

  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }

  if (token) {
    url.searchParams.set("appsecret_proof", createAppSecretProof(token));
  }

  const response = await fetch(url, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => null);

  if (!response.ok || !data) {
    // Never include the URL here, because it can contain secrets.
    throw Object.assign(
      new Error(data?.error?.message || "Meta request failed"),
      { status: 502, code: "META_API_ERROR", metaCode: data?.error?.code },
    );
  }

  return data;
}

// Read every page. An incomplete list must never be treated as complete.
async function graphList(path, { token, params = {} }) {
  const items = [];
  let after = null;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await graphRequest(path, {
      token,
      params: { ...params, limit: "100", ...(after ? { after } : {}) },
    });

    if (!Array.isArray(data.data)) {
      throw Object.assign(new Error("Meta returned an invalid list"), {
        status: 502,
        code: "META_API_ERROR",
      });
    }

    items.push(...data.data);

    if (!data.paging?.next) return items;

    after = data.paging.cursors?.after;
    if (!after) break;
  }

  throw Object.assign(new Error("Meta returned an incomplete list"), {
    status: 502,
    code: "META_API_ERROR",
  });
}

module.exports = { GRAPH_VERSION, whatsappError, graphRequest, graphList };
