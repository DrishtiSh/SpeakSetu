import nodemailer from "nodemailer";

// Outbound email is optional: a self-hosted deployment may not have SMTP
// configured. When it isn't, callers fall back to logging the content (e.g.
// a password reset link) so the admin can retrieve it from server logs
// instead of the feature silently failing.
const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

const transport = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === "true",
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  : null;

export function isEmailConfigured() {
  return smtpConfigured;
}

export async function sendMail({ to, subject, text }) {
  if (!transport) {
    console.log(`[mailer] SMTP not configured — would send to ${to}: ${subject}\n${text}`);
    return;
  }
  await transport.sendMail({ from: process.env.SMTP_FROM ?? process.env.SMTP_USER, to, subject, text });
}
