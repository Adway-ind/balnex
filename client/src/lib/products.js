import api from "../services/api";

/**
 * Load every stock product, 100 at a time. The API sends at most 100 in one
 * reply, and many shops have more items than that.
 */
export async function loadAllProducts({ includeInactive = false } = {}) {
  const products = [];
  let pages = 1;

  for (let page = 1; page <= pages; page += 1) {
    const { data } = await api.get("/stock/products", {
      params: {
        page,
        limit: 100,
        include_inactive: includeInactive ? "true" : "false",
      },
    });
    if (!data?.success || !Array.isArray(data?.data)) {
      throw new Error(data?.message || "Unexpected products API response.");
    }
    products.push(...data.data);
    pages = data.pagination?.pages || 1;
  }

  return products;
}

// Common units, offered as suggestions. A shop can type any other unit.
export const UNIT_SUGGESTIONS = [
  "pcs", "Nos", "box", "pack", "set", "pair", "dozen", "sheet", "ream",
  "bottle", "bag", "roll", "strip", "can", "carton", "kg", "g", "quintal",
  "ltr", "ml", "m", "cm", "ft", "sq ft", "sq m",
];

// Units that are counted, so a new product with one of these starts as
// whole numbers only. Weights, lengths and volumes can have decimals.
const COUNTED_UNITS = new Set([
  "pcs", "nos", "box", "pack", "set", "pair", "dozen", "sheet", "ream",
  "bottle", "bag", "roll", "strip", "can", "carton",
]);

export const isCountedUnit = (unit) =>
  COUNTED_UNITS.has(String(unit || "").trim().toLowerCase());

/** True when a product's quantities must be whole numbers. */
export const isWholeOnly = (product) => Number(product?.whole_numbers) === 1;
