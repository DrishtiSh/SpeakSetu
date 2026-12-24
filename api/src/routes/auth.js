import crypto from "node:crypto";
import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { shouldSkipRateLimits } from "../lib/rateLimits.js";

import { pool } from "../db/pool.js";
import {
  hashPassword,
  comparePassword,
  signToken,
  signResetToken,
  verifyResetToken,
  signEmailVerifyToken,
  verifyEmailVerifyToken,
  signOauthState,
  signCalendarConnectState,
  signLinkIdentityState,
  verifyOauthState,
  verifyJwt,
  blacklistToken,
  requireAuth,
} from "../auth.js";
import { sendMail } from "../mailer.js";
import { PROVIDERS, isOauthConfigured, getAuthorizeUrl, exchangeCode, exchangeCodeForProfile } from "../oauth/providers.js";
import { setOauthCsrfCookie, readOauthCsrfCookie, clearOauthCsrfCookie } from "../lib/cookies.js";
import { encryptToken, isTokenEncryptionConfigured } from "../lib/crypto.js";
import { frontendOrigin } from "../lib/env.js";
import { SPOKEN_LANGUAGES } from "../lib/languages.js";

export const authRouter = Router();

// Shared by /register (right after signup) and /resend-verification — a
// fresh signed link each time, not a stored/reusable code, matching the
// password-reset flow's pattern. Never lets a failed send (SMTP down, bad
// credentials) fail the caller: with no SMTP configured this just logs,
// same as every other optional-email path in this file, and an actual send
// failure after the account already exists (register) or after we've
// already told the user "sent" (resend) shouldn't surface as a 500.
async function sendVerificationEmail(user) {
  const token = signEmailVerifyToken(user);
  const verifyUrl = `${frontendOrigin()}/?verify=${encodeURIComponent(token)}`;
  try {
    await sendMail({
      to: user.email,
      subject: "Verify your SpeakSetu email",
      text: `Hi ${user.display_name},\n\nVerify your email: ${verifyUrl}\n\nThis link expires in 24 hours. If you didn't create a SpeakSetu account, ignore this email.`,
    });
  } catch (err) {
    console.error("[auth] failed to send verification email:", err.message);
  }
}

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
     RETURNING id, email, display_name, spoken_language, email_verified`,
    [email, passwordHash, displayName.trim(), spokenLanguage ?? "en"]
  );
  const user = rows[0];
  await sendVerificationEmail(user);
  res.status(201).json({ token: signToken(user), user });
});

authRouter.post("/login", async (req, res) => {
  const { password } = req.body ?? {};
  const email = (req.body?.email ?? "").trim().toLowerCase();
  if (!email || !password) {
    return res.status(400).json({ error: "login_fields_required" });
  }

  const { rows } = await pool.query(
    "SELECT id, email, display_name, spoken_language, email_verified, password_hash FROM users WHERE email = $1",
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
      const resetUrl = `${frontendOrigin()}/?reset=${encodeURIComponent(token)}`;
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

  // Successfully resetting the password via a link emailed to this
  // address proves whoever just did this controls that inbox — the same
  // bar findOrCreateOauthUser uses for a verified OAuth login. If the
  // email wasn't already verified (e.g. this account was created by a
  // Microsoft login that squatted someone else's address, or by plain
  // registration that nobody's verified yet), check that before updating
  // so any oauth_identities row already on it — an attacker's own linked
  // login, or a connected calendar with its tokens — can be wiped: it was
  // put there before anyone had proven ownership of this address, so it
  // shouldn't survive the real owner proving it now. An already-verified
  // account's linked logins are untouched.
  const { rows: beforeRows } = await pool.query("SELECT email_verified FROM users WHERE id = $1", [decoded.sub]);
  if (beforeRows.length === 0) return res.status(400).json({ error: "reset_link_invalid" });
  const wasVerified = beforeRows[0].email_verified;

  const passwordHash = await hashPassword(password);
  await pool.query("UPDATE users SET password_hash = $1, password_changed_at = $2, email_verified = true WHERE id = $3", [
    passwordHash,
    new Date(),
    decoded.sub,
  ]);
  if (!wasVerified) {
    await pool.query("DELETE FROM oauth_identities WHERE user_id = $1", [decoded.sub]);
  }

  await blacklistToken(decoded); // the link is single-use
  res.json({ message: "Password updated. You can log in now." });
});

// POST /api/auth/verify-email -> { token } => marks the account's email verified.
authRouter.post("/verify-email", async (req, res) => {
  const { token } = req.body ?? {};
  if (!token) return res.status(400).json({ error: "verify_token_required" });

  let decoded;
  try {
    decoded = await verifyEmailVerifyToken(token);
  } catch {
    return res.status(400).json({ error: "verify_link_invalid" });
  }

  const { rows } = await pool.query(
    "UPDATE users SET email_verified = true WHERE id = $1 RETURNING id, email, display_name, spoken_language, email_verified",
    [decoded.sub]
  );
  if (rows.length === 0) return res.status(400).json({ error: "verify_link_invalid" });

  await blacklistToken(decoded); // the link is single-use
  res.json({ message: "Email verified.", user: rows[0] });
});

// Keyed by user id, not IP: this route is authenticated (requireAuth runs
// first, so req.user is already set), and several different people on one
// shared IP (college Wi-Fi, an office) each resending their own
// verification email should each get their own 5/hour quota, not fight
// over one shared bucket the way an IP-keyed limiter would force on them.
const resendVerificationLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: "rate_limited_1h" },
});

// POST /api/auth/resend-verification -> (authenticated) resends a fresh
// verification link to my own account's email.
authRouter.post("/resend-verification", requireAuth, resendVerificationLimiter, async (req, res) => {
  if (req.user.isGuest) return res.status(400).json({ error: "guests_have_no_email" });

  const { rows } = await pool.query("SELECT id, email, display_name, email_verified FROM users WHERE id = $1", [
    req.user.id,
  ]);
  const user = rows[0];
  if (!user) return res.status(404).json({ error: "account_not_found" });
  if (user.email_verified) return res.status(409).json({ error: "already_verified" });

  await sendVerificationEmail(user);
  res.json({ message: "Verification email sent." });
});

// GET /api/auth/:provider/start -> redirects to Google/Microsoft's own
// login page. A plain browser navigation, not a fetch — the frontend just
// links to this. ?next= is an optional deep-link target (e.g. a call to
// join) carried through the whole round trip via the signed state token.
// GET /api/auth/providers -> { google: bool, microsoft: bool }
// Which Google/Microsoft sign-in options are actually set up on this server
// (both a client id and secret present), so the web app only shows buttons
// that will work -- leave a provider's keys out of the server's .env and its
// button disappears everywhere (sign-in, linking accounts, calendar).
authRouter.get("/providers", (_req, res) => {
  res.json({ google: isOauthConfigured("google"), microsoft: isOauthConfigured("microsoft") });
});

authRouter.get("/:provider/start", (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) return res.status(404).json({ error: "not_found" });
  if (!isOauthConfigured(provider)) return res.status(503).json({ error: "oauth_not_configured" });

  const next = typeof req.query.next === "string" && req.query.next ? req.query.next : null;
  const csrf = crypto.randomUUID();
  setOauthCsrfCookie(res, csrf);
  res.redirect(getAuthorizeUrl(provider, signOauthState(next, csrf)));
});

// POST /api/auth/:provider/begin -> the second half of calendar-connect/
// identity-link. Must be a POST with the requester's own login token in
// the body, not a GET with any id in the query string: a GET link,
// wherever its userId came from, can be opened by ANYONE — including a
// victim an attacker sends it to — and whoever opens it gets a fresh,
// correctly-matching CSRF cookie in THEIR OWN browser, since the cookie
// and the state are minted together on whatever request arrives here.
// That's exactly the hijack the CSRF cookie was built to stop, just moved
// one step earlier: the attacker gets their own calendar-connect link (or
// link-identity link) from the Account page, sends the raw URL to a
// victim, and the victim's own approval on Google's real consent screen
// would otherwise end up saved onto the attacker's account.
//
// The fix is to make this route re-authenticate whoever's actually
// navigating, the same way requireAuth does elsewhere — just via a form
// body instead of an Authorization header, since a real page navigation
// (needed so the CSRF cookie below is first-party, not third-party; see
// the two /start routes in routes/account.js) can't carry a custom
// header. The Account page submits a hidden form directly with its own
// login token (web/src/lib/auth.js's beginOauthFlow) — a URL an attacker
// could construct or share never contains it, since only the already-
// logged-in browser holds it (localStorage), so there's no token value an
// attacker can put in a link for someone else's browser to submit.
authRouter.post("/:provider/begin", express.urlencoded({ extended: false }), async (req, res) => {
  const { provider } = req.params;
  const frontendUrl = frontendOrigin();
  const { token, purpose } = req.body ?? {};
  const calendar = purpose === "calendar_connect";
  const errUrl =
    calendar
      ? `${frontendUrl}/account?calendarError=1`
      : purpose === "link_identity"
        ? `${frontendUrl}/account?linkError=1`
        : `${frontendUrl}/?oauthError=1`;

  // A valid token alone isn't enough: a page an attacker hosts elsewhere
  // can embed a hidden form with the ATTACKER'S OWN token and auto-submit
  // it from a victim's browser. The server would see a valid token and
  // mint a CSRF cookie in the victim's browser, then send the victim to
  // Google's real consent screen — if they approve, the calendar/identity
  // ends up linked to the attacker's account. A cross-site form POST still
  // carries a real Origin header that no page can spoof, so only our own
  // frontend's origin is allowed to drive this endpoint.
  if (req.get("origin") !== frontendUrl) {
    console.error(`[oauth] begin: rejected origin ${req.get("origin")}`);
    return res.redirect(errUrl);
  }

  if (!PROVIDERS[provider] || (!calendar && purpose !== "link_identity")) {
    return res.redirect(errUrl);
  }
  if (!isOauthConfigured(provider)) return res.redirect(errUrl);
  if (calendar && !isTokenEncryptionConfigured()) return res.redirect(errUrl);

  let decoded;
  try {
    decoded = await verifyJwt(typeof token === "string" ? token : "");
  } catch {
    return res.redirect(errUrl);
  }

  const csrf = crypto.randomUUID();
  setOauthCsrfCookie(res, csrf);
  const state = calendar ? signCalendarConnectState(decoded.sub, csrf) : signLinkIdentityState(decoded.sub, csrf);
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
  const frontendUrl = frontendOrigin();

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
    "SELECT id, email, display_name, spoken_language, email_verified FROM users WHERE email = $1",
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
       RETURNING id, email, display_name, spoken_language, email_verified`,
      [email, passwordHash, displayName.slice(0, 80), canLinkByEmail]
    );
    user = rows[0];
  } else if (!user.email_verified) {
    // First time linking a verified login to an existing account whose own
    // email was never independently verified. Our own sign-up never checks
    // it, so this same address could have been pre-registered by someone
    // else — with a password they know, or with an earlier Microsoft/
    // unverified OAuth login — specifically to ride along once the real
    // owner links a verified login. Clearing the password (bumping
    // password_changed_at, which invalidates any session it already
    // issued) only closes the password half of that; every other
    // oauth_identities row on this account (another provider's login, or a
    // connected calendar with its tokens) is a second way in that would
    // otherwise survive this takeover untouched, so it's wiped too — the
    // real owner re-links/re-connects whatever they actually want from
    // here.
    //
    // An already-verified account's email ownership was already proven
    // through another channel (password reset, or the verify-email flow),
    // so this login is just more proof of the same thing, not evidence of
    // a takeover — its password and any other linked logins are left
    // alone (see POST /reset-password's wasVerified check for the same
    // reasoning applied the other direction).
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
