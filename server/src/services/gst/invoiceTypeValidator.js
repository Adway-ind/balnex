const INVOICE_TYPES = Object.freeze({
  GST_TAX_INVOICE: "GST_TAX_INVOICE",
  NON_GST_INVOICE: "NON_GST_INVOICE",
  BILL_OF_SUPPLY: "BILL_OF_SUPPLY",
});

const REGISTRATION_TYPES = Object.freeze({
  NOT_REGISTERED: "NOT_REGISTERED",
  REGULAR: "REGULAR",
  COMPOSITION: "COMPOSITION",
});

const BILL_OF_SUPPLY_REASONS = Object.freeze({
  EXEMPT_SUPPLY: "EXEMPT_SUPPLY",
  NIL_RATED_SUPPLY: "NIL_RATED_SUPPLY",
  COMPOSITION_SCHEME: "COMPOSITION_SCHEME",
});

const ITEM_TREATMENTS = Object.freeze({
  TAXABLE: "TAXABLE",
  EXEMPT: "EXEMPT",
  NIL_RATED: "NIL_RATED",
  NON_GST: "NON_GST",
  COMPOSITION_SUPPLY: "COMPOSITION_SUPPLY",
});

function validateInvoiceType({
  invoiceType,
  registrationType,
  items,
  billOfSupplyReason = null,
}) {
  if (!Object.values(INVOICE_TYPES).includes(invoiceType)) {
    throw new Error("Invalid invoice type.");
  }

  if (!Object.values(REGISTRATION_TYPES).includes(registrationType)) {
    throw new Error("Invalid GST registration type.");
  }

  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("At least one invoice item is required.");
  }

  for (const item of items) {
    if (!item || !Object.values(ITEM_TREATMENTS).includes(item.tax_treatment)) {
      throw new Error("Every invoice item must have a valid tax treatment.");
    }

    const rate = Number(item.tax_rate ?? 0);

    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw new Error("Invalid item tax rate.");
    }

    if (item.tax_treatment === "TAXABLE" && rate <= 0) {
      throw new Error("Taxable items must have a GST rate greater than zero.");
    }

    if (item.tax_treatment !== "TAXABLE" && rate !== 0) {
      throw new Error("Only taxable items can have a GST rate.");
    }
  }

  const hasTaxableItems = items.some(
    (item) => item.tax_treatment === "TAXABLE",
  );


  // GST Tax Invoice
  if (invoiceType === INVOICE_TYPES.GST_TAX_INVOICE) {
    if (registrationType !== REGISTRATION_TYPES.REGULAR) {
      throw new Error(
        "Only a regular GST-registered business can issue a GST Tax Invoice through this workflow.",
      );
    }

    if (!hasTaxableItems) {
      throw new Error(
        "A GST Tax Invoice must contain at least one taxable item.",
      );
    }

    if (items.some((item) => item.tax_treatment === "NON_GST")) {
      throw new Error(
        "Non-GST items cannot be included in this GST Tax Invoice workflow.",
      );
    }

    if (billOfSupplyReason) {
      throw new Error(
        "Bill of Supply reason is not applicable to a GST Tax Invoice.",
      );
    }

    return {
      invoiceType,
      registrationType,
      billOfSupplyReason: null,
      gstApplicable: true,
    };
  }

  // Regular / Non-GST Invoice
  if (invoiceType === INVOICE_TYPES.NON_GST_INVOICE) {
    if (hasTaxableItems) {
      throw new Error("Non-GST invoices cannot contain taxable GST items.");
    }

    if (items.some((item) => item.tax_treatment !== "NON_GST")) {
      throw new Error(
        "Every item in a Non-GST Invoice must be classified as NON_GST.",
      );
    }

    if (billOfSupplyReason) {
      throw new Error(
        "Bill of Supply reason is not applicable to a Non-GST Invoice.",
      );
    }

    return {
      invoiceType,
      registrationType,
      billOfSupplyReason: null,
      gstApplicable: false,
    };
  }

  // Bill of Supply
  if (invoiceType === INVOICE_TYPES.BILL_OF_SUPPLY) {
    if (!billOfSupplyReason) {
      throw new Error("Select a valid Bill of Supply reason.");
    }

    if (!Object.values(BILL_OF_SUPPLY_REASONS).includes(billOfSupplyReason)) {
      throw new Error("Invalid Bill of Supply reason.");
    }

    if (hasTaxableItems) {
      throw new Error("A Bill of Supply cannot contain taxable GST items.");
    }

    if (items.some((item) => item.tax_treatment === "NON_GST")) {
      throw new Error(
        "Non-GST items must not be classified as Bill of Supply items.",
      );
    }

    if (billOfSupplyReason === "COMPOSITION_SCHEME") {
      if (registrationType !== REGISTRATION_TYPES.COMPOSITION) {
        throw new Error(
          "Composition Scheme Bill of Supply requires composition registration.",
        );
      }

      if (items.some((item) => item.tax_treatment !== "COMPOSITION_SUPPLY")) {
        throw new Error(
          "All items must be classified as COMPOSITION_SUPPLY for this workflow.",
        );
      }
    } else {
      if (registrationType !== REGISTRATION_TYPES.REGULAR) {
        throw new Error(
          "Exempt or nil-rated Bill of Supply requires regular GST registration.",
        );
      }

      if (
        items.some(
          (item) =>
            item.tax_treatment === "NON_GST" ||
            item.tax_treatment === "COMPOSITION_SUPPLY",
        )
      ) {
        throw new Error(
          "Non-GST and composition supplies cannot be included in this Bill of Supply workflow.",
        );
      }

      if (
        billOfSupplyReason === "EXEMPT_SUPPLY" &&
        items.some((item) => item.tax_treatment !== "EXEMPT")
      ) {
        throw new Error("All items must be classified as exempt.");
      }

      if (
        billOfSupplyReason === "NIL_RATED_SUPPLY" &&
        items.some((item) => item.tax_treatment !== "NIL_RATED")
      ) {
        throw new Error("All items must be classified as nil-rated.");
      }
    }

    return {
      invoiceType,
      registrationType,
      billOfSupplyReason,
      gstApplicable: false,
    };
  }

  throw new Error("Unable to validate invoice type.");
}

module.exports = {
  INVOICE_TYPES,
  REGISTRATION_TYPES,
  BILL_OF_SUPPLY_REASONS,
  ITEM_TREATMENTS,
  validateInvoiceType,
};
