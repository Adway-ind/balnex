const PDFDocument = require("pdfkit");
const { GRAPH_VERSION, graphRequest, whatsappError } = require("./metaGraph");

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

// Meta deletes uploaded media after 30 days; a reminder uses it at once.
const UPLOAD_TIMEOUT_MS = 60000;

function metaFailure(data, fallback) {
  // Never include the URL here, because it can contain secrets.
  return Object.assign(new Error(data?.error?.message || fallback), {
    status: 502,
    code: "META_API_ERROR",
    metaCode: data?.error?.code,
  });
}

/**
 * Upload a PDF for one message from this shop's number. Returns the media ID
 * to put in the template's document header.
 */
async function uploadMessagePdf({ phoneNumberId, token, buffer, fileName }) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append(
    "file",
    new Blob([buffer], { type: "application/pdf" }),
    fileName,
  );

  const response = await fetch(`${GRAPH}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => null);

  if (!response.ok || !data?.id) {
    throw metaFailure(data, "WhatsApp did not accept the invoice PDF.");
  }

  return String(data.id);
}

// A one-page sample invoice. Meta's reviewers see it, never a customer.
function samplePdf() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks = [];

    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(22).text("Invoice INV-1001");
    doc.moveDown().fontSize(12).text("Billed to: Asha");
    doc.text("Balance due: Rs. 500.00");
    doc
      .moveDown()
      .fillColor("#555555")
      .text("Sample invoice for a payment reminder.");
    doc.end();
  });
}

/**
 * Upload a sample PDF with Meta's Resumable Upload API, for a new template's
 * header example. Returns the file handle Meta asks for.
 */
async function uploadTemplateSample(token) {
  const appId = process.env.META_APP_ID;

  if (!appId) {
    throw whatsappError(
      503,
      "META_APP_CONFIG_MISSING",
      "Meta is not set up on the server.",
    );
  }

  const buffer = await samplePdf();
  const session = await graphRequest(`${appId}/uploads`, {
    token,
    method: "POST",
    params: {
      file_name: "sample-invoice.pdf",
      file_length: String(buffer.length),
      file_type: "application/pdf",
    },
  });

  if (!/^upload:/.test(String(session?.id || ""))) {
    throw metaFailure(null, "Meta did not start the sample upload.");
  }

  const response = await fetch(`${GRAPH}/${session.id}`, {
    method: "POST",
    headers: {
      Authorization: `OAuth ${token}`,
      file_offset: "0",
      "Content-Type": "application/pdf",
    },
    body: buffer,
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => null);

  if (!response.ok || !data?.h) {
    throw metaFailure(data, "Meta did not accept the sample invoice.");
  }

  return String(data.h);
}

module.exports = { uploadMessagePdf, uploadTemplateSample, samplePdf };
