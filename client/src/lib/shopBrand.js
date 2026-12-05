import { useEffect, useState } from "react";
import api from "../services/api";

// The shop's name and logo, shown at the top of the dashboard.
const CHANGED = "balnex:shop-changed";

let shop = null;
let shopToken = null;
let request = null;

const currentToken = () => localStorage.getItem("balnex_token");

function loadShop(force = false) {
  const token = currentToken();

  // Another account signed in, so forget the last shop.
  if (token !== shopToken) {
    shop = null;
    request = null;
    shopToken = token;
  }

  if (request && !force) return request;

  request = api
    .get("/settings")
    .then(({ data }) => {
      if (currentToken() !== token) return shop;
      const saved = data?.data || {};
      shop = {
        name: String(saved.business_name || "").trim(),
        logo: String(saved.logo_url || "").trim(),
      };
      return shop;
    })
    .catch((error) => {
      console.error("Shop name load error:", error);
      request = null;
      return shop;
    });

  return request;
}

/** Load the shop again, after Settings saves a change. */
export function refreshShop() {
  loadShop(true).then(() => window.dispatchEvent(new Event(CHANGED)));
}

/** Return { name, logo } for the signed-in shop, or null until it loads. */
export function useShop() {
  const [value, setValue] = useState(() =>
    currentToken() === shopToken ? shop : null,
  );

  useEffect(() => {
    let active = true;
    const update = () => {
      if (active) setValue(shop);
    };

    loadShop().then(update);
    window.addEventListener(CHANGED, update);

    return () => {
      active = false;
      window.removeEventListener(CHANGED, update);
    };
  }, []);

  return value;
}

/** Up to two letters for a shop without a logo, like "SP". */
export function shopInitials(name) {
  const words = String(name || "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (!words.length) return "";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
