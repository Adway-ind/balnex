const { localDateKey } = require("./analyticsDataService");
const { getIndiaTime } = require("./automaticReminderService");

const DAY_MS = 24 * 60 * 60 * 1000;

function dateKey(value) {
  // Dates from the database are midnight in the server's time zone. Changing
  // them to UTC can move them back a day in India.
  const key =
    value instanceof Date ? localDateKey(value) : String(value || "").slice(0, 10);

  return Number.isNaN(Date.parse(`${key}T00:00:00Z`)) ? "" : key;
}

/**
 * The dates for an AI call, as YYYY-MM-DD or "". An invoice is overdue from the
 * day after its due date, in India.
 */
function getCallDates(invoice, now = new Date()) {
  const dueDate = dateKey(invoice.due_date);
  // Both are calendar days, so the difference is always a whole number.
  const days = dueDate
    ? (Date.parse(getIndiaTime(now).date) - Date.parse(dueDate)) / DAY_MS
    : 0;

  return {
    invoiceDate: dateKey(invoice.invoice_date),
    dueDate,
    daysPastDue: Math.max(0, days),
  };
}

module.exports = { getCallDates };
