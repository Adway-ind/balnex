import { addDays, toDay } from "./shop.js";

/**
 * Return the first and last day for a filter, or null for all dates. Days are
 * YYYY-MM-DD, and `today` is today's date in India.
 */
export function getDateRange(filter, customRange, today) {
  switch (filter) {
    case "TODAY":
      return { from: today, to: today };
    case "WEEK": {
      // Weeks start on Monday. Sunday is day 0, so move it to the end.
      const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
      const from = addDays(today, -weekday);
      return { from, to: addDays(from, 6) };
    }
    case "MONTH":
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case "YEAR":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "CUSTOM":
      return customRange;
    default:
      return null;
  }
}

/** Return true if a date from the API is in the range. Either end can be empty. */
export function isInRange(value, range) {
  if (!range) return true;

  const day = toDay(value);
  return (
    Boolean(day) &&
    (!range.from || day >= range.from) &&
    (!range.to || day <= range.to)
  );
}
