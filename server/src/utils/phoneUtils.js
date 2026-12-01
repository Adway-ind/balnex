function normalizePhoneNumber(phone, countryCode = "91") {
  if (!phone) {
    throw new Error("Customer phone number is required.");
  }

  const raw = String(phone).trim();
  const digits = raw.replace(/\D/g, "");

  let normalized;

  if (raw.startsWith("+")) {
    // Already contains an international country code.
    normalized = `+${digits}`;
  } else if (digits.length === 10) {
    // Local Indian mobile number.
    normalized = `+${countryCode}${digits}`;
  } else if (digits.length === 12 && digits.startsWith(countryCode)) {
    // Indian number already includes the country code.
    normalized = `+${digits}`;
  } else {
    throw new Error(
      "Invalid phone number. Please include a valid country code."
    );
  }

  // Basic E.164 format validation.
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error("Invalid international phone number format.");
  }

  return normalized;
}

module.exports = { normalizePhoneNumber };