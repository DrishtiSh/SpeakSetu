import crypto from "node:crypto";

// Calendar refresh/access tokens can create events on someone's real
// calendar on our behalf — encrypted at rest (AES-256-GCM) so a database
// dump alone isn't enough to use them. Key comes from the environment,
// never from the database itself.
const ALGORITHM = "aes-256-gcm";
const key = process.env.CALENDAR_TOKEN_ENCRYPTION_KEY
  ? Buffer.from(process.env.CALENDAR_TOKEN_ENCRYPTION_KEY, "base64")
  : null;

export function isTokenEncryptionConfigured() {
  return Boolean(key && key.length === 32);
}

// Output layout: base64(iv[12] || authTag[16] || ciphertext) — self-contained,
// nothing else needs to be stored alongside it.
export function encryptToken(plaintext) {
  if (!isTokenEncryptionConfigured()) throw new Error("CALENDAR_TOKEN_ENCRYPTION_KEY is not set");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

export function decryptToken(encoded) {
  if (!isTokenEncryptionConfigured()) throw new Error("CALENDAR_TOKEN_ENCRYPTION_KEY is not set");
  const buf = Buffer.from(encoded, "base64");
  const iv = buf.subarray(0, 12);
  const authTag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
