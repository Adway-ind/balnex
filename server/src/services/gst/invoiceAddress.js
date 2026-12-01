// CGST Rule 46(e): from this taxable value, a tax invoice for a customer without
// a GSTIN must show their address, the delivery address and the state. The value
// is after the discount and before GST. It leaves out exempt and nil-rated items.
const ADDRESS_REQUIRED_FROM = 50000;

/**
 * Return the addresses to save on an invoice. Throw an error if one is required
 * but missing. The website and app have the same rules, so change them together.
 *
 * Only taxable goods have a delivery state and their own delivery address.
 */
function getInvoiceAddresses({
  invoiceType,
  customer,
  customerStateCode,
  deliveryStateCode,
  deliveryAddress,
  hasTaxableGoods,
  taxableValue,
}) {
  const hasGstin = Boolean(String(customer.gstin || "").trim());
  const customerAddress =
    (hasGstin && customer.gst_registered_address) ||
    customer.billing_address ||
    null;
  const entered = hasTaxableGoods ? deliveryAddress : null;

  if (
    hasGstin &&
    !customerAddress &&
    ["GST_TAX_INVOICE", "BILL_OF_SUPPLY"].includes(invoiceType)
  ) {
    throw new Error(
      "Add this customer's address. Invoices for customers with a GSTIN must show it.",
    );
  }

  if (
    invoiceType !== "GST_TAX_INVOICE" ||
    hasGstin ||
    taxableValue < ADDRESS_REQUIRED_FROM
  ) {
    return { customerAddress, deliveryAddress: entered };
  }

  if (!customerAddress) {
    throw new Error(
      "Add this customer's address. It's required when the taxable value is ₹50,000 or more.",
    );
  }

  if (!/^\d{2}$/.test(customerStateCode)) {
    throw new Error(
      "Add this customer's state. It's required when the taxable value is ₹50,000 or more.",
    );
  }

  // Goods going to another state can't be going to the customer's address.
  if (hasTaxableGoods && !entered && deliveryStateCode !== customerStateCode) {
    throw new Error(
      "Enter the delivery address. The goods are going to a different state from the customer's address.",
    );
  }

  return { customerAddress, deliveryAddress: entered || customerAddress };
}

module.exports = { ADDRESS_REQUIRED_FROM, getInvoiceAddresses };
