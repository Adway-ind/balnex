// State names by GST code, for when a saved name is missing or out of date.
const STATE_NAMES = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  10: "Bihar",
  11: "Sikkim",
  12: "Arunachal Pradesh",
  13: "Nagaland",
  14: "Manipur",
  15: "Mizoram",
  16: "Tripura",
  17: "Meghalaya",
  18: "Assam",
  19: "West Bengal",
  20: "Jharkhand",
  21: "Odisha",
  22: "Chhattisgarh",
  23: "Madhya Pradesh",
  24: "Gujarat",
  26: "Dadra and Nagar Haveli and Daman and Diu",
  27: "Maharashtra",
  29: "Karnataka",
  30: "Goa",
  31: "Lakshadweep",
  32: "Kerala",
  33: "Tamil Nadu",
  34: "Puducherry",
  35: "Andaman and Nicobar Islands",
  36: "Telangana",
  37: "Andhra Pradesh",
  38: "Ladakh",
};

const isCode = (value) => /^\d{2}$/.test(value);
const clean = (value) => String(value ?? "").trim();

/**
 * Return the shop's state. Settings and invoices must both use this, so they
 * can't disagree.
 *
 * The state is saved in both businesses and business_settings. If the shop has
 * a GSTIN, its first two digits are always the state.
 */
function getShopState({
  gst_registration_type: registration,
  gstin,
  business_state_code: businessCode,
  business_state_name: businessName,
  settings_state_code: settingsCode,
  settings_state_name: settingsName,
}) {
  const saved = [
    [clean(businessCode), clean(businessName)],
    [clean(settingsCode), clean(settingsName)],
  ].filter(([code]) => isCode(code));

  const gstinCode = clean(gstin).slice(0, 2);
  const isRegistered = ["REGULAR", "COMPOSITION"].includes(registration);
  const code =
    isRegistered && isCode(gstinCode) ? gstinCode : saved[0]?.[0] || null;

  return {
    state_code: code,
    state_name: code
      ? saved.find(([savedCode, name]) => savedCode === code && name)?.[1] ||
        STATE_NAMES[code] ||
        null
      : null,
  };
}

/** Return the name for a GST state code, or null if it isn't known. */
const getStateName = (code) => STATE_NAMES[code] || null;

// Find a state's GST code from its name, ignoring case, spaces and "&" or "and".
const simpleName = (value) =>
  clean(value).toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");
const getStateCode = (name) => {
  const wanted = simpleName(name);
  if (!wanted) return null;
  const found = Object.entries(STATE_NAMES).find(
    ([, stateName]) => simpleName(stateName) === wanted,
  );
  return found ? String(found[0]).padStart(2, "0") : null;
};

module.exports = { getShopState, getStateCode, getStateName };
