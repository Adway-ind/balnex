import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

/**
 * Keep an unfinished invoice or quotation while the user adds a customer or
 * company on another page. It is kept in sessionStorage for the signed-in
 * account, and removed as soon as the form opens again with it.
 */

const STORE = "balnex:invoice-draft";
// Used if the browser can't save it. This lasts until the page is reloaded.
let inMemory = {};

function storageKey() {
  let userId = "user";

  try {
    userId = JSON.parse(localStorage.getItem("balnex_user"))?.id ?? "user";
  } catch {
    // Use the shared name.
  }

  return `${STORE}:${userId}`;
}

function read() {
  const name = storageKey();
  let text = inMemory[name] ?? null;

  try {
    text = sessionStorage.getItem(name) ?? text;
  } catch {
    // Use the copy in memory.
  }

  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function write(draft) {
  const name = storageKey();
  const text = draft ? JSON.stringify(draft) : null;

  if (text) inMemory[name] = text;
  else delete inMemory[name];

  try {
    if (text) sessionStorage.setItem(name, text);
    else sessionStorage.removeItem(name);
  } catch {
    // The copy in memory still works until the page is reloaded.
  }
}

/** The query value that tells the Customers or Companies page to come back. */
export const RETURN_PARAM = "returnTo";
/** The query value that tells the invoice page to open the kept form. */
export const RESUME_PARAM = "resumeDraft";

/** Only go back to a page of this website. */
export function safeReturnPath(value) {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\")
    ? value
    : "";
}

/**
 * Keep the form and give the link to the page that adds a customer or
 * company. `page` is the page that opens the form again.
 */
export function keepDraft({ page, ...draft }, type) {
  write({ ...draft, page, newCustomerId: null });
  const back = `${page}?${RESUME_PARAM}=1`;
  const target = type === "COMPANY" ? "/companies" : "/customers";
  return `${target}?add=1&${RETURN_PARAM}=${encodeURIComponent(back)}`;
}

/** Choose the customer or company that was just added. */
export function setDraftCustomer(id) {
  const draft = read();
  if (draft && id) write({ ...draft, newCustomerId: id });
}

/** Take the kept form for this page, removing it so it's only used once. */
export function takeDraft(page) {
  const draft = read();
  if (!draft || draft.page !== page) return null;
  write(null);
  return draft;
}

/**
 * For the Customers and Companies pages. With ?add=1 it opens the add form
 * straight away. With a returnTo value too, the user came from an invoice:
 * `finish(id)` goes back to it with the new customer chosen, and `finish()`
 * goes back without one. Both return false when there's no invoice to go to.
 */
export function useAddFromInvoice(openAdd) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [returnTo, setReturnTo] = useState("");
  const open = useRef(openAdd);
  open.current = openAdd;

  useEffect(() => {
    if (params.get("add") !== "1") return;
    setReturnTo(safeReturnPath(params.get(RETURN_PARAM)));
    open.current();
    setParams({}, { replace: true });
  }, [params, setParams]);

  const finish = (id) => {
    if (!returnTo) return false;
    if (id) setDraftCustomer(id);
    setReturnTo("");
    navigate(returnTo);
    return true;
  };

  return { returnTo, finish };
}
