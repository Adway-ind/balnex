const INDIA = "IN";

const PLACE_OF_SUPPLY_METHODS = Object.freeze({
  GENERAL_B2B_SERVICE: "GENERAL_B2B_SERVICE",
  GENERAL_B2C_SERVICE: "GENERAL_B2C_SERVICE",
  SUPPLIER_FALLBACK: "SUPPLIER_FALLBACK",
  GOODS_DELIVERY_DESTINATION: "GOODS_DELIVERY_DESTINATION",
  MANUAL_REVIEW: "MANUAL_REVIEW",
});

function normalizeStateCode(value) {
  if (value === null || value === undefined || value === "") return null;
  const code = String(value).trim();
  return /^\d{2}$/.test(code) ? code : null;
}

function determinePlaceOfSupply({
  supplyType = "SERVICE",
  serviceCategory = "GENERAL",
  supplierCountryCode = INDIA,
  supplierStateCode,
  recipientCountryCode = INDIA,
  recipientStateCode,
  recipientIsRegistered = false,
  recipientAddressAvailable = false,
  deliveryStateCode = null,
}) {
  const supplierCountry = String(supplierCountryCode || "").toUpperCase();
  const recipientCountry = String(recipientCountryCode || "").toUpperCase();
  const supplierState = normalizeStateCode(supplierStateCode);
  const recipientState = normalizeStateCode(recipientStateCode);
  const deliveryState = normalizeStateCode(deliveryStateCode);

  const review = (reason) => ({
    placeOfSupplyStateCode: null,
    taxType: null,
    placeOfSupplyRule: null,
    placeOfSupplyMethod: PLACE_OF_SUPPLY_METHODS.MANUAL_REVIEW,
    reviewStatus: "REVIEW_REQUIRED",
    reviewReason: reason,
  });

  if (supplierCountry !== INDIA || recipientCountry !== INDIA) {
    return review("International transactions are not supported yet.");
  }
  if (!supplierState) {
    return review("Supplier state code is missing or invalid.");
  }

  // General domestic movement-of-goods rule: location where movement terminates
  // for delivery to the recipient (IGST Act, Section 10(1)(a)). Other Section 10
  // scenarios require separate handling.
  if (supplyType === "GOODS") {
    if (!deliveryState) return review("Delivery state is required for goods.");
    const placeOfSupplyStateCode = deliveryState;
    const taxType = supplierState === deliveryState ? "INTRA_STATE" : "INTER_STATE";
    return {
      placeOfSupplyStateCode,
      taxType,
      placeOfSupplyRule: "IGST_ACT_SECTION_10_1_A",
      placeOfSupplyMethod: PLACE_OF_SUPPLY_METHODS.GOODS_DELIVERY_DESTINATION,
      reviewStatus: "NOT_REQUIRED",
      reviewReason: null,
    };
  }

  if (supplyType === "MIXED") {
    return review("Goods and mixed supplies require separate place-of-supply rules.");
  }
  if (supplyType !== "SERVICE") return review("Unsupported supply type.");
  if (serviceCategory !== "GENERAL") {
    return review("Special-category services require a separate place-of-supply rule.");
  }

  let placeOfSupplyStateCode;
  let placeOfSupplyMethod;
  if (recipientIsRegistered) {
    if (!recipientState) {
      return review("Registered recipient's relevant GST registration state is missing.");
    }
    placeOfSupplyStateCode = recipientState;
    placeOfSupplyMethod = PLACE_OF_SUPPLY_METHODS.GENERAL_B2B_SERVICE;
  } else if (recipientAddressAvailable && recipientState) {
    placeOfSupplyStateCode = recipientState;
    placeOfSupplyMethod = PLACE_OF_SUPPLY_METHODS.GENERAL_B2C_SERVICE;
  } else {
    placeOfSupplyStateCode = supplierState;
    placeOfSupplyMethod = PLACE_OF_SUPPLY_METHODS.SUPPLIER_FALLBACK;
  }

  const taxType = supplierState === placeOfSupplyStateCode ? "INTRA_STATE" : "INTER_STATE";
  return {
    placeOfSupplyStateCode,
    taxType,
    placeOfSupplyRule: "IGST_ACT_SECTION_12_2",
    placeOfSupplyMethod,
    reviewStatus: "NOT_REQUIRED",
    reviewReason: null,
  };
}

module.exports = { INDIA, PLACE_OF_SUPPLY_METHODS, determinePlaceOfSupply };
