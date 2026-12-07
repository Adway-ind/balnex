// Everything is calculated in whole paise with BigInt, so that decimals such as
// 0.1 can't cause rounding errors.

const toPaise = (value) => BigInt(Math.round(Number(value) * 100));
const toRupees = (paise) => Number(paise) / 100;
// Quantities have up to 3 decimal places, for items sold by weight or length.
const toThousandths = (value) => BigInt(Math.round(Number(value) * 1000));

/** Divide two amounts. An exact half is rounded up. Neither can be negative. */
const divide = (amount, by) => (2n * amount + by) / (2n * by);

const add = (lines, key) => lines.reduce((sum, line) => sum + line[key], 0n);

/**
 * Work out the GST for one line. `rate` is the GST rate times 100, so 18% is
 * 1800.
 *
 * CGST and SGST must always be equal. Each is half of the GST before rounding,
 * and is rounded only once. The line's GST is the two added together, so it can
 * be up to 1 paisa more or less than rounding the whole GST once.
 */
function getLineTax(taxable, rate, taxType) {
  if (taxType === "INTRA_STATE") {
    const half = divide(taxable * rate, 20000n);
    return { cgst: half, sgst: half, igst: 0n };
  }
  if (taxType === "INTER_STATE") {
    return { cgst: 0n, sgst: 0n, igst: divide(taxable * rate, 10000n) };
  }
  return { cgst: 0n, sgst: 0n, igst: 0n };
}

/**
 * Work out an invoice's totals. This is the only place Balnex calculates GST,
 * both when saving an invoice and when showing its total before that. The
 * website and app must show these amounts, not calculate their own.
 *
 * Each line has `quantity`, `unitPrice`, `taxRate` and `taxTreatment`. Amounts
 * are in rupees with up to 2 decimal places, and quantities have up to 3. The discount is for the whole
 * invoice, can't be more than the subtotal, and is taken off before GST.
 */
function calculateInvoiceTotals({ lines, discount, taxType }) {
  const gross = lines.map((line) =>
    divide(toThousandths(line.quantity) * toPaise(line.unitPrice), 1000n),
  );
  const subtotal = gross.reduce((sum, amount) => sum + amount, 0n);
  const discountPaise = toPaise(discount);

  if (discountPaise < 0n || discountPaise > subtotal) {
    throw new Error("Invoice discount cannot exceed the invoice subtotal");
  }

  // Share the discount by rounding its running total. The shares always add up
  // to the discount, and none is below zero or more than its line's amount.
  let grossSoFar = 0n;
  let discountSoFar = 0n;

  const results = lines.map((line, index) => {
    grossSoFar += gross[index];
    const nextDiscount =
      subtotal > 0n ? divide(discountPaise * grossSoFar, subtotal) : 0n;
    const share = nextDiscount - discountSoFar;
    discountSoFar = nextDiscount;

    const taxable = gross[index] - share;
    const isTaxed = line.taxTreatment === "TAXABLE";
    const tax = getLineTax(
      taxable,
      isTaxed ? toPaise(line.taxRate) : 0n,
      taxType,
    );
    const taxAmount = tax.cgst + tax.sgst + tax.igst;

    return {
      gross: gross[index],
      invoiceLineDiscount: share,
      taxable,
      taxedValue: isTaxed ? taxable : 0n,
      cgstAmount: tax.cgst,
      sgstAmount: tax.sgst,
      igstAmount: tax.igst,
      tax: taxAmount,
      lineTotal: taxable + taxAmount,
    };
  });

  return {
    subtotal: toRupees(subtotal),
    discount: toRupees(discountPaise),
    afterDiscount: toRupees(subtotal - discountPaise),
    // After the discount and before GST. Leaves out untaxed lines.
    taxableValue: toRupees(add(results, "taxedValue")),
    taxTotal: toRupees(add(results, "tax")),
    cgstTotal: toRupees(add(results, "cgstAmount")),
    sgstTotal: toRupees(add(results, "sgstAmount")),
    igstTotal: toRupees(add(results, "igstAmount")),
    total: toRupees(add(results, "lineTotal")),
    lines: results.map(({ taxedValue: _taxedValue, ...line }) =>
      Object.fromEntries(
        Object.entries(line).map(([key, amount]) => [key, toRupees(amount)]),
      ),
    ),
  };
}

module.exports = { calculateInvoiceTotals };
