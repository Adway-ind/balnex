// Run from the server folder with:
//   node --test test/quotations.test.js
// Every test uses a fake database. No real data is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const proxyquire = require("proxyquire").noCallThru();
const { createInvoicePdf } = require("../src/services/invoicePdfService");

const quotes = proxyquire("../src/routes/quotationRoutes", {
  "../config/db": {},
  "../middleware/authMiddleware": { requireAuth: (req, res, next) => next() },
});
const { markInvoiced, readQuote, shownStatus } = quotes;

const item = {
  description: "Printing",
  quantity: 2,
  unit_price: 150,
  tax_treatment: "NON_GST",
  tax_rate: 0,
};

test("a quote needs a customer, type, items and valid dates", () => {
  assert.match(readQuote({}).error, /customer/);
  assert.match(
    readQuote({ customer_id: 3, invoice_type: "OTHER" }).error,
    /invoice type/,
  );
  assert.match(
    readQuote({ customer_id: 3, invoice_type: "NON_GST_INVOICE", items: [] })
      .error,
    /at least one item/,
  );
  assert.match(
    readQuote({
      customer_id: 3,
      invoice_type: "NON_GST_INVOICE",
      quote_date: "2026-12-05",
      valid_until: "2026-12-01",
      items: [item],
    }).error,
    /valid-till/,
  );
  assert.match(
    readQuote({
      customer_id: 3,
      invoice_type: "NON_GST_INVOICE",
      items: [{ ...item, quantity: 0 }],
    }).error,
    /quantity/,
  );
});

test("a good quote is cleaned up", () => {
  const quote = readQuote({
    customer_id: "3",
    invoice_type: "NON_GST_INVOICE",
    quote_date: "2026-12-05",
    valid_until: "2026-12-20",
    items: [{ ...item, description: "  Printing  ", product_id: 9 }],
    discount_value: 10,
    form: { lines: [] },
  });

  assert.equal(quote.error, undefined);
  assert.equal(quote.customerId, 3);
  assert.equal(quote.items[0].description, "Printing");
  assert.equal(quote.items[0].product_id, 9);
  assert.equal(quote.discount, 10);
  assert.equal(quote.form, '{"lines":[]}');
});

test("an open quote past its valid-till date shows as expired", () => {
  const day = "2026-12-05";
  assert.equal(shownStatus({ status: "OPEN", valid_until: "2026-12-04" }, day), "EXPIRED");
  assert.equal(shownStatus({ status: "OPEN", valid_until: "2026-12-05" }, day), "OPEN");
  assert.equal(shownStatus({ status: "OPEN", valid_until: null }, day), "OPEN");
  assert.equal(
    shownStatus({ status: "ACCEPTED", valid_until: "2026-12-01" }, day),
    "ACCEPTED",
  );
});

function fakeConnection(quote) {
  const updates = [];
  return {
    updates,
    execute: async (sql, params) => {
      if (sql.includes("FROM quotations")) {
        assert.match(sql, /FOR UPDATE/);
        return [quote && params[1] === quote.business_id ? [quote] : []];
      }
      updates.push(params);
      return [{ affectedRows: 1 }];
    },
  };
}

test("a bill marks its quote as invoiced", async () => {
  const connection = fakeConnection({ id: 5, business_id: 1, customer_id: 3, status: "ACCEPTED" });
  await markInvoiced(connection, { businessId: 1, quotationId: 5, customerId: 3, invoiceId: 40 });
  assert.deepEqual(connection.updates, [[40, 5]]);
});

test("a quote can't be invoiced twice, or for another customer or shop", async () => {
  await assert.rejects(
    markInvoiced(
      fakeConnection({ id: 5, business_id: 1, customer_id: 3, status: "INVOICED", invoice_id: 40 }),
      { businessId: 1, quotationId: 5, customerId: 3, invoiceId: 41 },
    ),
    (error) => error.quoteInvoiced === true,
  );
  await assert.rejects(
    markInvoiced(
      fakeConnection({ id: 5, business_id: 1, customer_id: 3, status: "OPEN" }),
      { businessId: 1, quotationId: 5, customerId: 4, invoiceId: 41 },
    ),
    /same customer/,
  );
  await assert.rejects(
    markInvoiced(
      fakeConnection({ id: 5, business_id: 1, customer_id: 3, status: "OPEN" }),
      { businessId: 2, quotationId: 5, customerId: 3, invoiceId: 41 },
    ),
    /not found/,
  );
  await assert.rejects(
    markInvoiced(
      fakeConnection({ id: 5, business_id: 1, customer_id: 3, status: "CANCELLED" }),
      { businessId: 1, quotationId: 5, customerId: 3, invoiceId: 41 },
    ),
    /cancelled/,
  );
});

test("a quotation PDF is made with no payment details", async () => {
  const pdf = await createInvoicePdf(
    {
      is_quotation: true,
      invoice_number: "QT-0001",
      invoice_date: "2026-12-05",
      valid_until: "2026-12-20",
      business_name: "Test shop",
      customer_name: "Anu",
      subtotal_amount: 300,
      total_amount: 300,
      payment_details_enabled: 0,
    },
    [{ ...item, line_total: 300 }],
  );
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
});
