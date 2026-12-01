const { determinePlaceOfSupply } = require("./placeOfSupply");

/**
 * Return an invoice's supply type and service category. Throw an error if its
 * items can't be on the same GST invoice or bill of supply.
 */
function classifyItems(items) {
  if (items.some((item) => !item.supplyType || !item.serviceCategory)) {
    throw new Error(
      "Every item on this invoice must be a product, or a saved service marked as a service or goods.",
    );
  }

  const supplyTypes = [...new Set(items.map((item) => item.supplyType))];
  const serviceCategories = [
    ...new Set(items.map((item) => item.serviceCategory)),
  ];

  // Services and goods can share an invoice, because each has its own place of
  // supply rule. Balnex can't choose a rule for mixed items.
  if (
    serviceCategories.length !== 1 ||
    (supplyTypes.length > 1 && supplyTypes.includes("MIXED"))
  ) {
    throw new Error(
      "Mixed items can't be combined with other items on this invoice. Create a separate invoice for them.",
    );
  }

  return {
    supplyType: supplyTypes.length === 1 ? supplyTypes[0] : "GOODS_AND_SERVICES",
    serviceCategory: serviceCategories[0],
  };
}

/**
 * Return a GST tax invoice's place of supply, which decides whether it has CGST
 * and SGST, or IGST. Throw an error if a detail is missing or Balnex can't
 * decide. Previews and saved invoices must both use this.
 */
function getInvoicePlace({
  items,
  serviceCategory,
  supplierStateCode,
  customer,
  deliveryStateCode,
}) {
  const customerStateCode = String(customer.state_code || "").trim();
  const customerGstin = String(customer.gstin || "").trim();
  const isVerified = customer.gst_verification_status === "VERIFIED";

  // Goods use the actual delivery destination for the general Section
  // 10(1)(a) rule. Services use the recipient state under Section 12.
  const supplyTypes = [
    ...new Set(
      items
        .filter((item) => item.taxTreatment === "TAXABLE")
        .map((item) => item.supplyType),
    ),
  ].sort();

  if (supplyTypes.includes("GOODS") && !deliveryStateCode) {
    throw new Error(
      "Delivery state is required for goods. Select the actual delivery state.",
    );
  }

  if (
    supplyTypes.some((type) => type !== "GOODS") &&
    !/^\d{2}$/.test(customerStateCode)
  ) {
    throw new Error(
      "Customer state is required to issue a GST Tax Invoice. Update the customer details and try again.",
    );
  }

  // Do not silently treat an unverified GSTIN as an unregistered customer.
  if (customerGstin && !isVerified) {
    throw new Error(
      "Customer GSTIN is not verified. Verify the GST registration before issuing this GST invoice.",
    );
  }

  const places = supplyTypes.map((supplyType) =>
    determinePlaceOfSupply({
      supplyType,
      serviceCategory,
      supplierStateCode,
      recipientStateCode: customerStateCode,
      recipientIsRegistered: Boolean(customerGstin) && isVerified,
      recipientAddressAvailable: Boolean(customerStateCode),
      deliveryStateCode,
    }),
  );

  const needsReview = places.find(
    (place) => place.reviewStatus === "REVIEW_REQUIRED",
  );

  if (needsReview) {
    throw new Error(
      `Place of supply requires review: ${needsReview.reviewReason}`,
    );
  }

  // An invoice saves one place of supply, so every item must share it.
  if (
    places.some(
      (place) =>
        place.placeOfSupplyStateCode !== places[0].placeOfSupplyStateCode,
    )
  ) {
    throw new Error(
      "The goods and services have different GST states. Create one invoice for the goods and another for the services.",
    );
  }

  return places.length === 1
    ? places[0]
    : {
        ...places[0],
        placeOfSupplyRule: places
          .map((place) => place.placeOfSupplyRule)
          .join(" + "),
        placeOfSupplyMethod: "GOODS_AND_SERVICES",
      };
}

module.exports = { classifyItems, getInvoicePlace };
