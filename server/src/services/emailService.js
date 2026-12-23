const dns = require("node:dns");
dns.setDefaultResultOrder("ipv4first");

const nodemailer = require("nodemailer");

if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) {
  throw new Error(
    "Missing EMAIL_USER or EMAIL_APP_PASSWORD. Check the server .env file.",
  );
}

const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
  connectionTimeout: 30000,
  greetingTimeout: 15000,
  socketTimeout: 30000,
});

async function sendInvoiceEmail({ to, subject, text, pdfBuffer, filename }) {
  return transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to,
    subject,
    text,
    attachments: pdfBuffer
      ? [
          {
            filename: filename || "invoice.pdf",
            content: pdfBuffer,
            contentType: "application/pdf",
          },
        ]
      : [],
  });
}

async function sendSubscriptionReminderEmail({ to, subject, text }) {
  return transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to,
    subject,
    text,
  });
}

async function sendAccountSuspensionEmail({ to, businessName }) {
  const subject = "Important: Your Balnex business account has been suspended";

  const text = `
Hello,

We are writing to inform you that your Balnex business account${
    businessName ? ` (${businessName})` : ""
  } has been suspended by the Balnex administration team.

What this means:
- You will temporarily be unable to log in to your Balnex account.
- Your invoices, customers, payment records, and other business data remain safe.
- Your existing financial records have not been deleted or modified.
- Your subscription status is managed separately and is not changed by this account suspension.

To restore access, please contact Balnex Support.

Once your business account is reactivated, you can log in again and continue using Balnex.

If you believe this suspension was made in error, please contact our support team.

Regards,
Balnex Support Team
  `.trim();

  return transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to,
    subject,
    text,
  });
}

async function sendAccountActivationEmail({ to, businessName }) {
  const subject =
    "Good news! Your Balnex business account has been reactivated";

  const text = `
Hello,

Good news! Your Balnex business account${
    businessName ? ` (${businessName})` : ""
  } has been successfully reactivated by the Balnex administration team.

You can now log in to your Balnex account and continue managing your business.

Your business data remains safe and available, including:
- Invoices
- Customer records
- Payment history
- Outstanding balances
- Other business records

Please note that your subscription status is managed separately and has not been changed by this account reactivation.

You can log in using your registered email address and password.

Regards,
Balnex Support Team
  `.trim();

  return transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to,
    subject,
    text,
  });
}

async function sendNotificationEmail({ to, subject, text, html }) {
  if (!to || !subject || (!text && !html)) {
    throw new Error("Missing required notification email fields.");
  }

  const result = await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to,
    subject,
    text,
    ...(html ? { html } : {}),
  });

  if (
    !result.accepted ||
    result.accepted.length === 0 ||
    result.rejected?.length > 0
  ) {
    throw new Error("SMTP did not accept the notification recipient.");
  }

  return result;
}

async function sendPasswordResetEmail({ to, name, resetUrl, mobileUrl }) {
  if (!to || !resetUrl) {
    throw new Error("Missing password reset email fields.");
  }

  const safeName = String(name || "there").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );

  const result = await sendNotificationEmail({
    to,
    subject: "Reset your Balnex password",
    text: `Hello ${name || "there"},

We received a request to reset your Balnex account password.

Use this link to create a new password:

${resetUrl}

To reset your password in the Balnex mobile app:
${mobileUrl || "Open the reset link above and choose the mobile app option."}

This link expires in 15 minutes and can only be used once.

If you did not request this, you can ignore this email.

Regards,
Balnex Support Team`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1e293b">
        <h2>Reset your Balnex password</h2>
        <p>Hello ${safeName},</p>
        <p>We received a request to reset your Balnex account password.</p>
        <p>
          <a href="${resetUrl}"
             style="display:inline-block;padding:12px 22px;background:#2563eb;color:#fff;text-decoration:none;border-radius:8px">
            Reset Password
          </a>
        </p>
        ${
          mobileUrl
            ? `<p><a href="${mobileUrl}">Reset password in the Balnex mobile app</a></p>`
            : ""
        }
        <p>This link expires in 15 minutes and can only be used once.</p>
        <p>If you did not request this, you can ignore this email.</p>
        <p>Balnex Support Team</p>
      </div>
    `,
  });

  return result;
}

async function verifyEmailConnection() {
  try {
    await transporter.verify();
    console.log("[Email Service] Gmail SMTP connection verified.");
  } catch (error) {
    console.error("[Email Service] SMTP verification failed:", {
      code: error.code,
      command: error.command,
      message: error.message,
    });
  }
}

module.exports = {
  sendInvoiceEmail,
  sendSubscriptionReminderEmail,
  sendAccountSuspensionEmail,
  sendAccountActivationEmail,
  sendNotificationEmail,
  verifyEmailConnection,
  sendPasswordResetEmail,
};
