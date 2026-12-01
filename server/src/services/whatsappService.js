const axios = require("axios");

async function sendWhatsAppMessage(to, message) {
  const version = process.env.WHATSAPP_API_VERSION;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;

  if (!version || !phoneNumberId || !accessToken) {
    throw new Error("WhatsApp environment variables are missing");
  }

  const url =
    `https://graph.facebook.com/${version}/` + `${phoneNumberId}/messages`;

  const response = await axios.post(
    url,
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { body: message },
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    },
  );
  console.log("WhatsApp environment check:", {
    tokenLoaded: Boolean(process.env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberIdLoaded: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID),
    apiVersion: process.env.WHATSAPP_API_VERSION,
  });

  return response.data;
}

module.exports = { sendWhatsAppMessage };
