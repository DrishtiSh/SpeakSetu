import { Router } from "express";
import { pool } from "../db/pool.js";
import { hashPassword, comparePassword, requireAuth, signToken, signCalendarConnectState, signLinkIdentityState } from "../auth.js";
import { PROVIDERS, isOauthConfigured } from "../oauth/providers.js";
import { isTokenEncryptionConfigured } from "../lib/crypto.js";

const API_BASE_URL = process.env.API_BASE_URL ?? "http://localhost:4000";

export const accountRouter = Router();
accountRouter.use(requireAuth);

// GET /api/account/calendar -> which providers (if any) have calendar access granted
accountRouter.get("/calendar", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT provider FROM oauth_identities WHERE user_id = $1 AND calendar_refresh_token IS NOT NULL",
    [req.user.id]
  );
  res.json({ connected: rows.map((r) => r.provider) });
});

// GET /api/account/calendar/:provider/start -> { url } for the frontend to
// navigate to. An authenticated step — the eventual provider callback
// can't carry an Authorization header, so this is where the user id gets
// bound into a signed (but not yet CSRF-cookied) state. The URL handed
// back points at our own GET /api/auth/:provider/begin, not straight at
// the provider: this request is a fetch from the frontend's origin, which
// is cross-site once the API and frontend are ever deployed on different
// sites — a cookie set on a cross-site fetch response is third-party and
// many browsers block it outright. /begin is reached by a plain top-level
// navigation to the API's own domain instead, where setting that cookie
// is safe, and is where the csrf value actually gets minted.
accountRouter.get("/calendar/:provider/start", (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) return res.status(404).json({ error: "not_found" });
  if (!isOauthConfigured(provider)) return res.status(503).json({ error: "oauth_not_configured" });
  if (!isTokenEncryptionConfigured()) return res.status(503).json({ error: "calendar_not_configured" });

  const token = signCalendarConnectState(req.user.id);
  res.json({ url: `${API_BASE_URL}/api/auth/${provider}/begin?token=${encodeURIComponent(token)}` });
});

// POST /api/account/calendar/:provider/disconnect
accountRouter.post("/calendar/:provider/disconnect", async (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) return res.status(404).json({ error: "not_found" });
  await pool.query(
    `UPDATE oauth_identities
     SET calendar_access_token = NULL, calendar_refresh_token = NULL, calendar_token_expires_at = NULL
     WHERE provider = $1 AND user_id = $2`,
    [provider, req.user.id]
  );
  res.status(204).end();
});

// GET /api/account/identities -> which providers are linked for login
accountRouter.get("/identities", async (req, res) => {
  const { rows } = await pool.query("SELECT provider FROM oauth_identities WHERE user_id = $1", [req.user.id]);
  res.json({ linked: rows.map((r) => r.provider) });
});

// GET /api/account/identities/:provider/start -> { url }. The explicit,
// manual way to attach a Google/Microsoft identity to the account you're
// already logged into — the safe alternative to auto-linking by email,
// which routes/auth.js's findOrCreateOauthUser refuses for Microsoft (and
// for an unverified Google email) specifically to avoid the "nOAuth"
// account-takeover vector. Routed through /api/auth/:provider/begin for
// the same cross-site-cookie reason as calendar/:provider/start above.
accountRouter.get("/identities/:provider/start", (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) return res.status(404).json({ error: "not_found" });
  if (!isOauthConfigured(provider)) return res.status(503).json({ error: "oauth_not_configured" });

  const token = signLinkIdentityState(req.user.id);
  res.json({ url: `${API_BASE_URL}/api/auth/${provider}/begin?token=${encodeURIComponent(token)}` });
});

accountRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, email, display_name, spoken_language, caption_settings, is_guest FROM users WHERE id = $1",
    [req.user.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: "account_not_found" });
  res.json(rows[0]);
});

const SPOKEN_LANGUAGES = ["en", "hi"];
const CAPTION_TEXT_SIZES = ["sm", "md", "lg"];

function isValidCaptionSettings(captionSettings) {
  if (captionSettings == null) return true;
  if (typeof captionSettings !== "object" || Array.isArray(captionSettings)) return false;
  const { language, enabled, textSize, ...rest } = captionSettings;
  if (Object.keys(rest).length > 0) return false;
  if (language !== undefined && !SPOKEN_LANGUAGES.includes(language)) return false;
  if (enabled !== undefined && typeof enabled !== "boolean") return false;
  if (textSize !== undefined && !CAPTION_TEXT_SIZES.includes(textSize)) return false;
  return true;
}

// PATCH /api/account -> { displayName?, spokenLanguage?, captionSettings? }
accountRouter.patch("/", async (req, res) => {
  const { displayName, spokenLanguage, captionSettings } = req.body ?? {};
  if (displayName != null && !displayName.trim()) {
    return res.status(400).json({ error: "name_required" });
  }
  if (displayName != null && displayName.trim().length > 80) {
    return res.status(400).json({ error: "name_too_long" });
  }
  if (spokenLanguage != null && !SPOKEN_LANGUAGES.includes(spokenLanguage)) {
    return res.status(400).json({ error: "invalid_language" });
  }
  if (!isValidCaptionSettings(captionSettings)) {
    return res.status(400).json({ error: "invalid_caption_settings" });
  }

  const { rows } = await pool.query(
    `UPDATE users SET
       display_name = COALESCE($2, display_name),
       spoken_language = COALESCE($3, spoken_language),
       caption_settings = COALESCE($4, caption_settings)
     WHERE id = $1
     RETURNING id, email, display_name, spoken_language, caption_settings, is_guest`,
    [req.user.id, displayName?.trim(), spokenLanguage, captionSettings ? JSON.stringify(captionSettings) : null]
  );
  res.json(rows[0]);
});

// POST /api/account/change-password -> { currentPassword, newPassword }
accountRouter.post("/change-password", async (req, res) => {
  if (req.user.isGuest) return res.status(400).json({ error: "guest_no_password" });

  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "password_change_fields_required" });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: "password_too_short" });
  }

  const { rows } = await pool.query(
    "SELECT email, display_name, is_guest, password_hash FROM users WHERE id = $1",
    [req.user.id]
  );
  const user = rows[0];
  if (!user || !(await comparePassword(currentPassword, user.password_hash))) {
    return res.status(401).json({ error: "wrong_current_password" });
  }

  const passwordHash = await hashPassword(newPassword);
  // Bumping password_changed_at invalidates every token already issued for
  // this account (other devices included) the next time it's checked — so
  // hand back a fresh token here, or this request's own session would be
  // logged out too. Timestamped from Node (not SQL now()) so it shares the
  // same clock as signToken's issuedAtMs, with no cross-clock skew risk of
  // rejecting the very token being issued to replace it.
  await pool.query("UPDATE users SET password_hash = $1, password_changed_at = $2 WHERE id = $3", [
    passwordHash,
    new Date(),
    req.user.id,
  ]);
  const token = signToken({ id: req.user.id, email: user.email, display_name: user.display_name, is_guest: user.is_guest });
  res.json({ message: "Password updated.", token });
});
