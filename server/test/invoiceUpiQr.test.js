// Run from the server folder with: node --test test/invoiceUpiQr.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createInvoicePdf,
  upiPayLink,
} = require("../src/services/invoicePdfService");

test("the UPI link has the balance and bill number", () => {
  assert.equal(
    upiPayLink({
      upiId: "shop@okexample",
      payee: "Sree Printers & Co",
      amount: 6800,
      invoiceNumber: "BLX7-0041",
    }),
    "upi://pay?pa=shop@okexample&pn=Sree%20Printers%20%26%20Co&am=6800.00&cu=INR&tn=Invoice%20BLX7-0041",
  );
});

test("without an amount, the customer types it", () => {
  assert.equal(
    upiPayLink({ upiId: "shop@okexample", payee: "Shop", invoiceNumber: "7" }),
    "upi://pay?pa=shop@okexample&pn=Shop&cu=INR&tn=Invoice%207",
  );
});

test("no UPI link for a wrong UPI ID", () => {
  const link = (upiId) =>
    upiPayLink({ upiId, payee: "Shop", invoiceNumber: "1" });

  assert.equal(link("not a upi id"), "");
  assert.equal(link("shop@ok&am=1"), "");
  assert.equal(link(""), "");
});

test("a bill with a UPI ID still makes a PDF", async () => {
  const invoice = {
    id: 1,
    invoice_number: "BLX7-0001",
    invoice_date: "2026-12-05",
    business_name: "Shop",
    customer_name: "Customer",
    total_amount: 118,
    subtotal_amount: 100,
    tax_total: 18,
    total_paid: 0,
    outstanding_balance: 118,
    payment_details_enabled: 1,
    payment_upi_id: "shop@okexample",
  };
  const items = [
    { description: "Item", quantity: 1, unit_price: 100, tax_rate: 18, line_total: 118 },
  ];

  const pdf = await createInvoicePdf(invoice, items);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
});
