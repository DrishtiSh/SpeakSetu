import crypto from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

import { pubClient } from "./redis.js";
import { pool } from "./db/pool.js";

const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_TTL = "24h";

export function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export function comparePassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      displayName: user.display_name,
      isGuest: !!user.is_guest,
      // JWT's standard `iat` claim only has 1-second resolution, too coarse
      // to tell a token issued right after a password change from the
      // change itself. This claim carries millisecond precision instead.
      issuedAtMs: Date.now(),
    },
    JWT_SECRET,
    { expiresIn: TOKEN_TTL, jwtid: crypto.randomUUID() }
  );
}

// CSRF protection for the Google/Microsoft redirect dance — no server-side
// storage needed, just a short-lived signed token round-tripped through
// the provider. Carries `next` (the deep-link target, if any) through the
// whole OAuth detour so "log in to join this call" survives it.
const OAUTH_STATE_TTL = "10m";

export function signOauthState(next) {
  return jwt.sign({ purpose: "login", next: next ?? null, nonce: crypto.randomUUID() }, JWT_SECRET, {
    expiresIn: OAUTH_STATE_TTL,
  });
}

// Same round trip, but for an already-logged-in user granting calendar
// access on top of login — the callback can't read an Authorization header
// (it's a provider-initiated redirect, not a fetch from our own frontend),
// so the user id rides inside this signed state instead.
export function signCalendarConnectState(userId) {
  return jwt.sign({ purpose: "calendar_connect", userId, nonce: crypto.randomUUID() }, JWT_SECRET, {
    expiresIn: OAUTH_STATE_TTL,
  });
}

export function verifyOauthState(state) {
  const decoded = jwt.verify(state, JWT_SECRET);
  if (decoded.purpose !== "login" && decoded.purpose !== "calendar_connect") {
    throw new Error("not an oauth state token");
  }
  return decoded;
}

const RESET_TOKEN_TTL = "30m";

export function signResetToken(user) {
  return jwt.sign({ sub: user.id, purpose: "reset" }, JWT_SECRET, {
    expiresIn: RESET_TOKEN_TTL,
    jwtid: crypto.randomUUID(),
  });
}

export async function verifyResetToken(token) {
  const decoded = jwt.verify(token, JWT_SECRET);
  if (decoded.purpose !== "reset") throw new Error("not a reset token");

  const blacklisted = await pubClient.exists(`bl:${decoded.jti}`);
  if (blacklisted) throw new Error("reset link already used");

  return decoded;
}

// A JWT can't be "un-issued" before it expires, so logout blacklists its
// jti in Redis for exactly the time it would otherwise still be valid.
export async function blacklistToken(decoded) {
  const ttlSeconds = decoded.exp - Math.floor(Date.now() / 1000);
  if (ttlSeconds > 0) {
    await pubClient.set(`bl:${decoded.jti}`, "1", "EX", ttlSeconds);
  }
}

// Shared by the HTTP middleware below and the Socket.IO auth middleware
// (api/src/sockets/index.js) — one place that knows what makes a token valid.
export async function verifyJwt(token) {
  const decoded = jwt.verify(token, JWT_SECRET); // throws on invalid/expired

  const blacklisted = await pubClient.exists(`bl:${decoded.jti}`);
  if (blacklisted) throw new Error("token revoked");

  // A password change/reset bumps password_changed_at, which silently
  // invalidates every token issued before it — no need to track each one.
  const { rows } = await pool.query("SELECT password_changed_at FROM users WHERE id = $1", [decoded.sub]);
  const changedAt = rows[0]?.password_changed_at;
  if (changedAt && (decoded.issuedAtMs ?? decoded.iat * 1000) < new Date(changedAt).getTime()) {
    throw new Error("token issued before password change");
  }

  return decoded;
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "missing_token" });

  let decoded;
  try {
    decoded = await verifyJwt(token);
  } catch {
    return res.status(401).json({ error: "invalid_token" });
  }

  req.auth = decoded;
  req.user = { id: decoded.sub, email: decoded.email, displayName: decoded.displayName, isGuest: !!decoded.isGuest };
  next();
}
