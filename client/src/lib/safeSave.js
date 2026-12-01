import { useSyncExternalStore } from "react";
import api from "../services/api";

const TIMEOUT_MS = 30000;

/**
 * Save invoices and stock changes without duplicates.
 *
 * Each save has a key. If its result is unknown, the request is kept so that a
 * retry sends exactly the same details. The server then returns the first
 * result instead of saving it again. There can be one unconfirmed save of each
 * kind: "invoice" or "stock".
 */

// Used if the browser can't save them. These last until the page is reloaded.
const inMemory = {};
const running = {};
const listeners = new Set();

function storageKey(kind) {
  let userId = "user";

  try {
    userId = JSON.parse(localStorage.getItem("balnex_user"))?.id ?? "user";
  } catch {
    // Use the shared name.
  }

  return `balnex:pending-${kind}:${userId}`;
}

function readText(kind) {
  const name = storageKey(kind);

  try {
    return sessionStorage.getItem(name) ?? inMemory[name] ?? null;
  } catch {
    return inMemory[name] ?? null;
  }
}

function write(kind, pending) {
  const name = storageKey(kind);
  const text = pending ? JSON.stringify(pending) : null;

  if (text) inMemory[name] = text;
  else delete inMemory[name];

  try {
    if (text) sessionStorage.setItem(name, text);
    else sessionStorage.removeItem(name);
  } catch {
    // The copy in memory still works until the page is reloaded.
  }

  listeners.forEach((listener) => listener());
}

function parse(text) {
  try {
    const pending = JSON.parse(text);
    return pending?.key && pending.path && pending.body ? pending : null;
  } catch {
    return null;
  }
}

/** Return this user's unconfirmed save, and update when it changes. */
export function usePendingSave(kind) {
  const text = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => readText(kind),
  );

  return parse(text);
}

const problem = (message) => Object.assign(new Error(message), { safe: true });

async function send(kind, pending) {
  try {
    const response = await api.post(pending.path, pending.body, {
      headers: { "Idempotency-Key": pending.key },
      timeout: TIMEOUT_MS,
    });

    // An unreadable reply does not prove that anything was saved.
    if (response.data?.success === true) {
      write(kind, null);
      return response;
    }
  } catch (error) {
    // Only the server can prove that nothing was saved.
    if (error.response?.data?.not_saved === true) {
      write(kind, null);
      throw error;
    }
  }

  throw problem(
    "Balnex couldn't confirm this. It may have been saved, so don't enter it again. Use the Check button.",
  );
}

// Send one request of each kind at a time. A fast double-click on the same
// details shares one request.
function runOnce(kind, details, action) {
  const current = running[kind];

  if (current) {
    return current.details === details
      ? current.promise
      : Promise.reject(
          problem("Balnex is still saving your last change. Please wait."),
        );
  }

  const promise = action().finally(() => {
    delete running[kind];
  });

  running[kind] = { details, promise };
  return promise;
}

/**
 * Save something new. Returns the API response, or throws an error with a
 * message for the user.
 */
export function saveSafely(kind, { path, body, label }) {
  return runOnce(kind, JSON.stringify([path, body]), async () => {
    const earlier = parse(readText(kind));

    if (earlier) {
      throw problem(
        `Nothing new was sent. First, check the earlier one: ${earlier.label}.`,
      );
    }

    if (!globalThis.crypto?.randomUUID) {
      throw problem(
        "This browser can't save this safely. Open Balnex using HTTPS, or update your browser.",
      );
    }

    // A copy, so that later changes to the form can't change a retry.
    const pending = JSON.parse(
      JSON.stringify({ key: crypto.randomUUID(), path, body, label }),
    );

    // Keep it before sending, in case the reply never arrives.
    write(kind, pending);
    return send(kind, pending);
  });
}

/** Send the unconfirmed save again. The server saves it only once. */
export function checkPendingSave(kind) {
  return runOnce(kind, "check", async () => {
    const pending = parse(readText(kind));

    if (!pending) throw problem("There's nothing left to check.");
    return send(kind, pending);
  });
}

/** Get a message for the user without showing technical errors. */
export const saveError = (error, fallback) =>
  error.response?.data?.message || (error.safe ? error.message : fallback);
