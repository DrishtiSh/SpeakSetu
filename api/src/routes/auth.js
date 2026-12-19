import crypto from "node:crypto";
import { Router } from "express";

import { pool } from "../db/pool.js";
import {
  hashPassword,
  comparePassword,
  signToken,
  signResetToken,
  verifyResetToken,
  signOauthState,
  verifyOauthState,
  blacklistToken,
  requireAuth,
} from "../auth.js";
import { sendMail } from "../mailer.js";
import { PROVIDERS, isOauthConfigured, getAuthorizeUrl, exchangeCode, exchangeCodeForProfile } from "../oauth/providers.js";

const SPOKEN_LANGUAGES = ["en", "hi"];

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const { password, displayName, spokenLanguage } = req.body ?? {};
  const email = (req.body?.email ?? "").trim().toLowerCase();
  if (!email || !password || !displayName) {
    return res.status(400).json({ error: "register_fields_required" });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "password_too_short" });
  }
  if (displayName.trim().length > 80) {
    return res.status(400).json({ error: "name_too_long" });
  }
  if (spokenLanguage != null && !SPOKEN_LANGUAGES.includes(spokenLanguage)) {
    return res.status(400).json({ error: "invalid_language" });
  }

  const existing = await pool.query("SELECT 1 FROM users WHERE email = $1", [email]);
  if (existing.rowCount > 0) {
    return res.status(409).json({ error: "email_taken" });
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
    return res.status(400).json({ error: "login_fields_required" });
  }

  const { rows } = await pool.query(
    "SELECT id, email, display_name, spoken_language, password_hash FROM users WHERE email = $1",
    [email]
  );
  const user = rows[0];
  if (!user || !(await comparePassword(password, user.password_hash))) {
    return res.status(401).json({ error: "invalid_credentials" });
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
  if (!displayName) return res.status(400).json({ error: "name_required" });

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
  if (!token || !password) return res.status(400).json({ error: "reset_fields_required" });
  if (password.length < 8) return res.status(400).json({ error: "password_too_short" });

  let decoded;
  try {
    decoded = await verifyResetToken(token);
  } catch {
    return res.status(400).json({ error: "reset_link_invalid" });
  }

  const passwordHash = await hashPassword(password);
  const { rowCount } = await pool.query(
    "UPDATE users SET password_hash = $1, password_changed_at = $2 WHERE id = $3",
    [passwordHash, new Date(), decoded.sub]
  );
  if (rowCount === 0) return res.status(400).json({ error: "reset_link_invalid" });

  await blacklistToken(decoded); // the link is single-use
  res.json({ message: "Password updated. You can log in now." });
});

// GET /api/auth/:provider/start -> redirects to Google/Microsoft's own
// login page. A plain browser navigation, not a fetch — the frontend just
// links to this. ?next= is an optional deep-link target (e.g. a call to
// join) carried through the whole round trip via the signed state token.
authRouter.get("/:provider/start", (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) return res.status(404).json({ error: "not_found" });
  if (!isOauthConfigured(provider)) return res.status(503).json({ error: "oauth_not_configured" });

  const next = typeof req.query.next === "string" && req.query.next ? req.query.next : null;
  res.redirect(getAuthorizeUrl(provider, signOauthState(next)));
});

// GET /api/auth/:provider/callback -> Google/Microsoft redirect back here
// with a code. Finds or creates the local account, then redirects to the
// frontend with our own {token, user} in the query — same shape
// register/login already return — so the frontend can reuse its existing
// storage path (see web/src/lib/auth.js's completeOAuth).
authRouter.get("/:provider/callback", async (req, res) => {
  const { provider } = req.params;
  const { code, state, error } = req.query;
  const frontendUrl = process.env.CORS_ORIGIN ?? "http://localhost:5173";

  if (!PROVIDERS[provider] || error || !code || !state) {
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  let decodedState;
  try {
    decodedState = verifyOauthState(state);
  } catch {
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  if (decodedState.purpose === "calendar_connect") {
    return handleCalendarConnectCallback(res, provider, code, decodedState, frontendUrl);
  }

  let profile;
  try {
    profile = await exchangeCodeForProfile(provider, code);
  } catch (err) {
    console.error(`[oauth] ${provider} exchange failed:`, err.message);
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  const user = await findOrCreateOauthUser(provider, profile);
  const payload = encodeURIComponent(JSON.stringify({ token: signToken(user), user }));
  const nextParam = decodedState.next ? `&next=${encodeURIComponent(decodedState.next)}` : "";
  res.redirect(`${frontendUrl}/?oauth=${payload}${nextParam}`);
});

// Second half of "Connect Google/Outlook Calendar" on the Account page —
// stores the refresh token on the same oauth_identities row a login would
// use, creating it if this provider was never used for login at all.
async function handleCalendarConnectCallback(res, provider, code, decodedState, frontendUrl) {
  try {
    const { accessToken, refreshToken, expiresIn } = await exchangeCode(provider, code);
    if (!refreshToken) {
      // Google only hands one back on first consent, or (as we always
      // request) with prompt=consent forced — missing here means we can't
      // act on this host's calendar later without bothering them again.
      console.error(`[oauth] ${provider} calendar connect: no refresh token returned`);
      return res.redirect(`${frontendUrl}/account?calendarError=1`);
    }
    const profile = await PROVIDERS[provider].fetchProfile(accessToken);

    const { rows: existing } = await pool.query(
      "SELECT user_id FROM oauth_identities WHERE provider = $1 AND provider_user_id = $2",
      [provider, profile.providerUserId]
    );
    if (existing.length > 0 && existing[0].user_id !== decodedState.userId) {
      // That Google/Microsoft account is already linked to a different
      // SpeakSetu account — refuse rather than silently moving the link.
      return res.redirect(`${frontendUrl}/account?calendarError=1`);
    }

    const expiresAt = new Date(Date.now() + expiresIn * 1000);
    await pool.query(
      `INSERT INTO oauth_identities (provider, provider_user_id, user_id, email, calendar_access_token, calendar_refresh_token, calendar_token_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (provider, provider_user_id) DO UPDATE SET
         calendar_access_token = EXCLUDED.calendar_access_token,
         calendar_refresh_token = EXCLUDED.calendar_refresh_token,
         calendar_token_expires_at = EXCLUDED.calendar_token_expires_at`,
      [provider, profile.providerUserId, decodedState.userId, profile.email, accessToken, refreshToken, expiresAt]
    );
    res.redirect(`${frontendUrl}/account?calendarConnected=${provider}`);
  } catch (err) {
    console.error(`[oauth] ${provider} calendar connect failed:`, err.message);
    res.redirect(`${frontendUrl}/account?calendarError=1`);
  }
}

async function findOrCreateOauthUser(provider, profile) {
  const { providerUserId, email, displayName } = profile;

  const { rows: linked } = await pool.query(
    `SELECT u.id, u.email, u.display_name, u.spoken_language
     FROM oauth_identities oi JOIN users u ON u.id = oi.user_id
     WHERE oi.provider = $1 AND oi.provider_user_id = $2`,
    [provider, providerUserId]
  );
  if (linked.length > 0) return linked[0];

  // Google/Microsoft both guarantee this email belongs to the account that
  // just authenticated — trusting it for linking is standard practice even
  // though our own password signup doesn't verify emails.
  const { rows: existing } = await pool.query(
    "SELECT id, email, display_name, spoken_language FROM users WHERE email = $1",
    [email]
  );
  let user = existing[0];
  if (!user) {
    const passwordHash = await hashPassword(crypto.randomUUID()); // unusable, same trick as guest accounts
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, display_name)
       VALUES ($1, $2, $3)
       RETURNING id, email, display_name, spoken_language`,
      [email, passwordHash, displayName.slice(0, 80)]
    );
    user = rows[0];
  }

  await pool.query(
    `INSERT INTO oauth_identities (provider, provider_user_id, user_id, email)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [provider, providerUserId, user.id, email]
  );
  return user;
}
