// India has no daylight saving time, so its offset is always +05:30.
const OFFSET_MS = 330 * 60 * 1000;

const toIndia = (date) => new Date(date.getTime() + OFFSET_MS);

/** Return the day in India as YYYY-MM-DD. */
const getIndiaDay = (now = new Date()) => toIndia(now).toISOString().slice(0, 10);

/** Return this month in India as YYYY-MM, and when it starts and ends. */
function getIndiaMonth(now = new Date()) {
  const india = toIndia(now);
  const year = india.getUTCFullYear();
  const month = india.getUTCMonth();
  const startOf = (value) => new Date(Date.UTC(year, value, 1) - OFFSET_MS);

  return {
    month: india.toISOString().slice(0, 7),
    start: startOf(month),
    end: startOf(month + 1),
  };
}

/** Return when the next day starts in India. */
const getNextIndiaDay = (now = new Date()) =>
  new Date(Date.parse(`${getIndiaDay(now)}T00:00:00+05:30`) + 24 * 3600 * 1000);

module.exports = { getIndiaDay, getIndiaMonth, getNextIndiaDay };
