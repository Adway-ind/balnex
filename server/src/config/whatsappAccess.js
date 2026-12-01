// Lets chosen shops use WhatsApp while the platform switch is off for everyone
// else. Set business IDs in server/.env and restart the server:
//   WHATSAPP_TEST_BUSINESS_IDS=12,34
//
// These shops can send real messages even when the switch is off. To stop
// them, remove their IDs and restart the server. Anything that is not a plain
// business ID is ignored. This never adds WhatsApp to public plan lists.
function isWhatsAppTestShop(businessId) {
  const id = String(businessId ?? "");

  return (
    /^[1-9]\d*$/.test(id) &&
    String(process.env.WHATSAPP_TEST_BUSINESS_IDS || "")
      .split(",")
      .some((value) => value.trim() === id)
  );
}

module.exports = { isWhatsAppTestShop };
