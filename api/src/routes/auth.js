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
  signCalendarConnectState,
  signLinkIdentityState,
  verifyOauthState,
  blacklistToken,
  requireAuth,
} from "../auth.js";
import { sendMail } from "../mailer.js";
import { PROVIDERS, isOauthConfigured, getAuthorizeUrl, exchangeCode, exchangeCodeForProfile } from "../oauth/providers.js";
import { setOauthCsrfCookie, readOauthCsrfCookie, clearOauthCsrfCookie } from "../lib/cookies.js";
import { encryptToken } from "../lib/crypto.js";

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
  const csrf = crypto.randomUUID();
  setOauthCsrfCookie(res, csrf);
  res.redirect(getAuthorizeUrl(provider, signOauthState(next, csrf)));
});

// GET /api/auth/:provider/begin?token=... -> the second half of
// calendar-connect/link-identity's two-step start (api/src/routes/account.js
// mints `token`, a signed state with no csrf yet, from an *authenticated
// fetch* — the only way to prove who's asking, since a plain navigation
// can't carry an Authorization header). That fetch is cross-site once the
// API and frontend end up on different sites, and a cookie set on a
// cross-site fetch response is third-party — many browsers block it
// outright regardless of SameSite. So that first step hands back a link to
// here instead of setting the cookie itself: this route is reached by a
// plain top-level navigation to the API's own domain (same as login's own
// /:provider/start above), which is exactly where a cookie this API
// issues is safely first-party. This is where the csrf value actually
// gets minted, cookied, and folded into a fresh, now-complete state before
// finally redirecting to the provider.
authRouter.get("/:provider/begin", (req, res) => {
  const { provider } = req.params;
  const { token } = req.query;
  const frontendUrl = process.env.CORS_ORIGIN ?? "http://localhost:5173";

  if (!PROVIDERS[provider] || typeof token !== "string") {
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  let decoded;
  try {
    decoded = verifyOauthState(token);
  } catch {
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }
  if (decoded.purpose !== "calendar_connect" && decoded.purpose !== "link_identity") {
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  const csrf = crypto.randomUUID();
  setOauthCsrfCookie(res, csrf);
  const calendar = decoded.purpose === "calendar_connect";
  const state = calendar ? signCalendarConnectState(decoded.userId, csrf) : signLinkIdentityState(decoded.userId, csrf);
  res.redirect(getAuthorizeUrl(provider, state, { calendar }));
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

  // The state's signature alone only proves WE issued it, not that this
  // browser is the one that asked us to — without this, a leaked
  // authorize/callback URL could log a victim into someone else's account,
  // or (for calendar-connect) graft a victim's calendar access onto an
  // attacker's account. The matching half lives in an httpOnly cookie set
  // when the flow started (api/src/lib/cookies.js).
  const csrfCookie = readOauthCsrfCookie(req);
  clearOauthCsrfCookie(res);
  if (!csrfCookie || csrfCookie !== decodedState.csrf) {
    console.error(`[oauth] ${provider} callback: csrf cookie mismatch`);
    const errUrl =
      decodedState.purpose === "calendar_connect"
        ? `${frontendUrl}/account?calendarError=1`
        : decodedState.purpose === "link_identity"
          ? `${frontendUrl}/account?linkError=1`
          : `${frontendUrl}/?oauthError=1`;
    return res.redirect(errUrl);
  }

  if (decodedState.purpose === "calendar_connect") {
    return handleCalendarConnectCallback(res, provider, code, decodedState, frontendUrl);
  }
  if (decodedState.purpose === "link_identity") {
    return handleLinkIdentityCallback(res, provider, code, decodedState, frontendUrl);
  }

  let profile;
  try {
    profile = await exchangeCodeForProfile(provider, code);
  } catch (err) {
    console.error(`[oauth] ${provider} exchange failed:`, err.message);
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  let user;
  try {
    user = await findOrCreateOauthUser(provider, profile);
  } catch (err) {
    if (err.code === "account_exists") {
      return res.redirect(`${frontendUrl}/?oauthError=account_exists`);
    }
    console.error(`[oauth] ${provider} findOrCreateOauthUser failed:`, err.message);
    return res.redirect(`${frontendUrl}/?oauthError=1`);
  }

  // The token is a signed credential good for 24h — kept out of the query
  // string (and so out of browser history and any server/proxy access
  // log) by putting it in the URL fragment instead, which browsers never
  // send to a server. `next` isn't sensitive, so it stays in the query.
  const payload = encodeURIComponent(JSON.stringify({ token: signToken(user), user }));
  const nextQuery = decodedState.next ? `?next=${encodeURIComponent(decodedState.next)}` : "";
  res.redirect(`${frontendUrl}/${nextQuery}#oauth=${payload}`);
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
      [provider, profile.providerUserId, decodedState.userId, profile.email, encryptToken(accessToken), encryptToken(refreshToken), expiresAt]
    );
    res.redirect(`${frontendUrl}/account?calendarConnected=${provider}`);
  } catch (err) {
    console.error(`[oauth] ${provider} calendar connect failed:`, err.message);
    res.redirect(`${frontendUrl}/account?calendarError=1`);
  }
}

// Second half of "Link Google/Microsoft" on the Account page — the manual,
// explicit alternative to findOrCreateOauthUser's automatic link-by-email.
// Safe regardless of whether the provider's email is verified: the person
// is already authenticated with their own SpeakSetu session (that's how
// they got a signed state carrying their own userId at all), so there's no
// forged-email risk the way there is during a fresh login.
async function handleLinkIdentityCallback(res, provider, code, decodedState, frontendUrl) {
  try {
    const profile = await exchangeCodeForProfile(provider, code);

    const { rows: existing } = await pool.query(
      "SELECT user_id FROM oauth_identities WHERE provider = $1 AND provider_user_id = $2",
      [provider, profile.providerUserId]
    );
    if (existing.length > 0 && existing[0].user_id !== decodedState.userId) {
      return res.redirect(`${frontendUrl}/account?linkError=1`);
    }

    await pool.query(
      `INSERT INTO oauth_identities (provider, provider_user_id, user_id, email)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (provider, provider_user_id) DO UPDATE SET user_id = EXCLUDED.user_id, email = EXCLUDED.email`,
      [provider, profile.providerUserId, decodedState.userId, profile.email]
    );
    res.redirect(`${frontendUrl}/account?linked=${provider}`);
  } catch (err) {
    console.error(`[oauth] ${provider} link identity failed:`, err.message);
    res.redirect(`${frontendUrl}/account?linkError=1`);
  }
}

async function findOrCreateOauthUser(provider, profile) {
  const { providerUserId, email, displayName, emailVerified } = profile;

  const { rows: linked } = await pool.query(
    `SELECT u.id, u.email, u.display_name, u.spoken_language
     FROM oauth_identities oi JOIN users u ON u.id = oi.user_id
     WHERE oi.provider = $1 AND oi.provider_user_id = $2`,
    [provider, providerUserId]
  );
  if (linked.length > 0) return linked[0];

  // Only a provider-verified email is trusted to auto-link to an existing
  // password account. Microsoft's "common" tenant lets anyone stand up
  // their own tenant and set a user's mail/userPrincipalName to any
  // address they like — there's no equivalent of Google's email_verified,
  // so a Microsoft login is never allowed to claim someone else's account
  // this way (the "nOAuth" account-takeover vector). Refused instead of
  // silently creating a second account with the same email (which the
  // users.email UNIQUE constraint wouldn't allow anyway) — the real owner
  // recovers access the normal way, via "Forgot password" on that email.
  const canLinkByEmail = emailVerified === true;

  const { rows: existing } = await pool.query(
    "SELECT id, email, display_name, spoken_language FROM users WHERE email = $1",
    [email]
  );
  let user = existing[0];

  if (user && !canLinkByEmail) {
    const err = new Error(`refusing to auto-link ${provider} login to existing account by unverified email`);
    err.code = "account_exists";
    throw err;
  }

  if (!user) {
    // email_verified matches canLinkByEmail exactly: true only for a
    // verified Google login. A Microsoft (or unverified) login can still
    // create a fresh account here — refusing to create one outright would
    // leave an attacker simply retrying until they hit an email no one's
    // registered — but it's stamped unverified, which keeps it out of the
    // room_email_invites-driven dashboard join below (rooms.js's GET /) so
    // whoever actually owns that address doesn't have their invites
    // visible to whoever happened to log in with it first. The real owner
    // can still recover the address itself via "Forgot password".
    const passwordHash = await hashPassword(crypto.randomUUID()); // unusable, same trick as guest accounts
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, display_name, email_verified)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, display_name, spoken_language`,
      [email, passwordHash, displayName.slice(0, 80), canLinkByEmail]
    );
    user = rows[0];
  } else {
    // First time linking a verified login to an existing account. Our own
    // sign-up never verifies emails, so this same address could have been
    // pre-registered by someone else — with a password they know, or with
    // an earlier Microsoft/unverified OAuth login — specifically to ride
    // along once the real owner links a verified login. Clearing the
    // password (bumping password_changed_at, which invalidates any session
    // it already issued) only closes the password half of that; every
    // other oauth_identities row on this account (another provider's
    // login, or a connected calendar with its tokens) is a second way in
    // that would otherwise survive this takeover untouched, so it's wiped
    // too — the real owner re-links/re-connects whatever they actually
    // want from here.
    const passwordHash = await hashPassword(crypto.randomUUID());
    await pool.query(
      "UPDATE users SET password_hash = $1, password_changed_at = $2, email_verified = true WHERE id = $3",
      [passwordHash, new Date(), user.id]
    );
    await pool.query("DELETE FROM oauth_identities WHERE user_id = $1", [user.id]);
  }

  await pool.query(
    `INSERT INTO oauth_identities (provider, provider_user_id, user_id, email)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [provider, providerUserId, user.id, email]
  );
  return user;
}
