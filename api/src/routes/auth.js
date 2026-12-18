import crypto from "node:crypto";
import { Router } from "express";

import { pool } from "../db/pool.js";
import {
  hashPassword,
  comparePassword,
  signToken,
  signResetToken,
  verifyResetToken,
  blacklistToken,
  requireAuth,
} from "../auth.js";
import { sendMail } from "../mailer.js";

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const { password, displayName, spokenLanguage } = req.body ?? {};
  const email = (req.body?.email ?? "").trim().toLowerCase();
  if (!email || !password || !displayName) {
    return res.status(400).json({ error: "email, password and displayName are required" });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "password must be at least 8 characters" });
  }

  const existing = await pool.query("SELECT 1 FROM users WHERE email = $1", [email]);
  if (existing.rowCount > 0) {
    return res.status(409).json({ error: "email already registered" });
  }

  const passwordHash = await hashPassword(password);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, display_name, spoken_language)
     VALUES ($1, $2, $3, $4)
     RETURNING id, email, display_name, spoken_language`,
    [email, passwordHash, displayName.trim(), spokenLanguage ?? "en"]
  );
  const user = rows[0];
  res.status(201).json({ token: signToken(user), user });
});

authRouter.post("/login", async (req, res) => {
  const { password } = req.body ?? {};
  const email = (req.body?.email ?? "").trim().toLowerCase();
  if (!email || !password) {
    return res.status(400).json({ error: "email and password are required" });
  }

  const { rows } = await pool.query(
    "SELECT id, email, display_name, spoken_language, password_hash FROM users WHERE email = $1",
    [email]
  );
  const user = rows[0];
  if (!user || !(await comparePassword(password, user.password_hash))) {
    return res.status(401).json({ error: "invalid email or password" });
  }

  delete user.password_hash;
  res.json({ token: signToken(user), user });
});

authRouter.post("/logout", requireAuth, async (req, res) => {
  await blacklistToken(req.auth);
  res.status(204).end();
});

// POST /api/auth/guest -> { displayName } => token + user, no account needed.
// Backs "join without an account": a throwaway users row (flagged is_guest)
// so every existing feature that joins on users.id — presence, chat,
// invites, room_participants — keeps working unchanged for guests too.
authRouter.post("/guest", async (req, res) => {
  const displayName = (req.body?.displayName ?? "").trim().slice(0, 80);
  if (!displayName) return res.status(400).json({ error: "displayName is required" });

  const email = `guest-${crypto.randomUUID()}@guest.speaksetu.local`;
  const passwordHash = await hashPassword(crypto.randomUUID()); // unusable, guests never log back in by password

  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, display_name, is_guest)
     VALUES ($1, $2, $3, true)
     RETURNING id, email, display_name, spoken_language, is_guest`,
    [email, passwordHash, displayName]
  );
  const user = rows[0];
  res.status(201).json({ token: signToken(user), user });
});

// POST /api/auth/forgot-password -> { email } => always 200, never reveals
// whether the account exists. Sends (or, with no SMTP configured, logs) a
// short-lived reset link.
authRouter.post("/forgot-password", async (req, res) => {
  const email = (req.body?.email ?? "").trim().toLowerCase();
  if (email) {
    const { rows } = await pool.query("SELECT id, email, display_name FROM users WHERE email = $1 AND is_guest = false", [
      email,
    ]);
    const user = rows[0];
    if (user) {
      const token = signResetToken(user);
      const resetUrl = `${process.env.CORS_ORIGIN ?? "http://localhost:5173"}/?reset=${encodeURIComponent(token)}`;
      await sendMail({
        to: user.email,
        subject: "Reset your SpeakSetu password",
        text: `Hi ${user.display_name},\n\nReset your password: ${resetUrl}\n\nThis link expires in 30 minutes. If you didn't ask for this, ignore this email.`,
      });
    }
  }
  res.json({ message: "If that account exists, a reset link has been sent." });
});

// POST /api/auth/reset-password -> { token, password } => sets the new password.
authRouter.post("/reset-password", async (req, res) => {
  const { token, password } = req.body ?? {};
  if (!token || !password) return res.status(400).json({ error: "token and password are required" });
  if (password.length < 8) return res.status(400).json({ error: "password must be at least 8 characters" });

  let decoded;
  try {
    decoded = await verifyResetToken(token);
  } catch {
    return res.status(400).json({ error: "this reset link is invalid or has expired" });
  }

  const passwordHash = await hashPassword(password);
  const { rowCount } = await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [
    passwordHash,
    decoded.sub,
  ]);
  if (rowCount === 0) return res.status(400).json({ error: "this reset link is invalid or has expired" });

  await blacklistToken(decoded); // the link is single-use
  res.json({ message: "Password updated. You can log in now." });
});
