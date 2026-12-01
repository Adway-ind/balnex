// Run from the server folder with: node --test test/aiCallDates.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { getCallDates } = require("../src/services/aiCallDates");

// The database returns a date as midnight in the server's time zone.
const saved = (year, month, day) => new Date(year, month - 1, day);

const invoice = {
  invoice_date: saved(2026, 11, 1),
  due_date: saved(2026, 12, 1),
};

const daysPastDue = (time) => getCallDates(invoice, new Date(time)).daysPastDue;

test("calls use the same dates as the invoice", () => {
  const dates = getCallDates(invoice, new Date("2026-12-01T10:00:00+05:30"));

  assert.equal(dates.invoiceDate, "2026-11-01");
  assert.equal(dates.dueDate, "2026-12-01");
});

test("an invoice is not overdue on or before its due date", () => {
  assert.equal(daysPastDue("2026-11-20T10:00:00+05:30"), 0);
  assert.equal(daysPastDue("2026-12-01T00:00:00+05:30"), 0);
  assert.equal(daysPastDue("2026-12-01T10:00:00+05:30"), 0);
  assert.equal(daysPastDue("2026-12-01T23:59:59+05:30"), 0);
});

test("overdue days change at midnight in India", () => {
  assert.equal(daysPastDue("2026-12-02T00:00:00+05:30"), 1);
  assert.equal(daysPastDue("2026-12-02T03:00:00+05:30"), 1);
  assert.equal(daysPastDue("2026-12-02T23:59:59+05:30"), 1);
  assert.equal(daysPastDue("2027-01-01T09:00:00+05:30"), 31);
});

test("dates saved as text stay the same", () => {
  const dates = getCallDates(
    { invoice_date: "2026-11-01", due_date: "2026-12-01" },
    new Date("2026-12-03T10:00:00+05:30"),
  );

  assert.deepEqual(dates, {
    invoiceDate: "2026-11-01",
    dueDate: "2026-12-01",
    daysPastDue: 2,
  });
});

test("missing or invalid dates are left empty and never overdue", () => {
  for (const value of [null, undefined, "", "not a date", new Date(NaN)]) {
    assert.deepEqual(getCallDates({ invoice_date: value, due_date: value }), {
      invoiceDate: "",
      dueDate: "",
      daysPastDue: 0,
    });
  }
});
