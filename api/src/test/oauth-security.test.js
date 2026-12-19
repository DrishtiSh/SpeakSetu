// Regression tests for two account-takeover vectors found and fixed in
// routes/auth.js:
//
//  1. POST /:provider/begin must bind the OAuth state to whoever's own
//     login token is in the request body — never to an id supplied any
//     other way (a query param, an extra body field) — otherwise an
//     attacker can get their own "Connect calendar"/"Link account" link,
//     send it to a victim, and have the victim's approval on the
//     provider's real consent screen saved onto the attacker's account.
//  2. Resetting a password must revoke any oauth_identities row linked
//     while the email was still unverified (e.g. an attacker's own
//     Microsoft login on a squatted address) — otherwise the real owner
//     regaining the account via "Forgot password" still shares it with
//     whoever linked a login to it first. An already-verified account's
//     linked logins must NOT be touched by its own reset.
//  3. POST /:provider/begin must only be reachable from our own frontend's
//     origin — otherwise a token alone isn't enough to stop the hijack in
//     (1): an attacker can host a page with a hidden form carrying their
//     OWN token, auto-submitted from a victim's browser. The server would
//     see a valid token (the attacker's) and still mint a CSRF cookie and
//     a real Google redirect in the victim's browser. A cross-site form
//     POST always carries a real, unspoofable Origin header, so only our
//     own frontend's origin may drive this endpoint.
//
// There's no test harness here that spins up its own server/DB yet — this
// hits the already-running dev stack directly, same as this project's own
// manual verification throughout. Start both first:
//   cd infra && docker compose up -d
//   cd api && npm run dev      # separate terminal, left running
//   cd api && npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import "dotenv/config";

import { pool } from "../db/pool.js";
import { signResetToken } from "../auth.js";
import { frontendOrigin } from "../lib/env.js";

const API = process.env.API_BASE_URL ?? "http://localhost:4000";
// Same helper the server uses, so this matches what the server actually
// expects even if CORS_ORIGIN is ever set with a trailing slash.
const FRONTEND_ORIGIN = frontendOrigin();

// An idle pg Pool keeps the process alive — without this, `node --test`
// never exits on its own once the tests finish.
after(() => pool.end());

async function registerUser(email) {
  const res = await fetch(`${API}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", displayName: "Test User" }),
  });
  const body = await res.json().catch(() => null);
  assert.equal(res.status, 201, `register ${email} failed: ${JSON.stringify(body)}`);
  return body; // { token, user }
}

async function deleteTestUser(id) {
  await pool.query("DELETE FROM room_email_invites WHERE invited_by = $1", [id]);
  await pool.query("DELETE FROM room_invites WHERE invited_by = $1 OR user_id = $1", [id]);
  await pool.query("DELETE FROM room_participants WHERE user_id = $1", [id]);
  await pool.query("DELETE FROM rooms WHERE host_id = $1", [id]);
  await pool.query("DELETE FROM oauth_identities WHERE user_id = $1", [id]);
  await pool.query("DELETE FROM users WHERE id = $1", [id]);
}

test("POST /:provider/begin binds the OAuth state to whoever's token was submitted, never an attacker-supplied id", async (t) => {
  const stamp = Date.now();
  const attacker = await registerUser(`begin-attacker-${stamp}@example.com`);
  const victim = await registerUser(`begin-victim-${stamp}@example.com`);
  t.after(async () => {
    await deleteTestUser(attacker.user.id);
    await deleteTestUser(victim.user.id);
  });

  // The attack this guards against: an attacker gets their own
  // calendar-connect link, sends the raw request (or a page that submits
  // it) to a victim, hoping the victim's approval lands on the attacker's
  // account. Submitting with the VICTIM's own token, plus a tampered
  // extra field trying to smuggle the attacker's id in under a different
  // name, must still bind to the victim — the attacker's id must be
  // ignored entirely.
  const res = await fetch(`${API}/api/auth/google/begin`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: FRONTEND_ORIGIN },
    redirect: "manual",
    body: new URLSearchParams({
      token: victim.token,
      purpose: "calendar_connect",
      userId: attacker.user.id, // tampered: must be ignored
    }),
  });
  assert.equal(res.status, 302, "expected a redirect to Google");
  const location = res.headers.get("location");
  assert.ok(location?.startsWith("https://accounts.google.com/"), `expected a Google redirect, got ${location}`);
  const decoded = jwt.decode(new URL(location).searchParams.get("state"));
  assert.equal(decoded.userId, victim.user.id, "state must bind to whoever's token was submitted");
  assert.notEqual(decoded.userId, attacker.user.id, "must never bind to an id supplied any other way");

  // No valid token at all (the old vulnerable shape: a bare id with
  // nothing proving who's asking) must be rejected, not quietly accepted.
  const forged = await fetch(`${API}/api/auth/google/begin`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: FRONTEND_ORIGIN },
    redirect: "manual",
    body: new URLSearchParams({ purpose: "calendar_connect", userId: attacker.user.id }),
  });
  assert.equal(forged.status, 302);
  assert.ok(
    !forged.headers.get("location")?.startsWith("https://accounts.google.com/"),
    "a request with no valid token must not reach Google"
  );

  // The attack a token check alone can't stop: an attacker hosts a page
  // with a hidden form carrying their OWN (valid) token, auto-submitted
  // from a victim's browser. A cross-site form POST still carries the
  // real page's Origin, which can't be spoofed by the page itself — that
  // must be rejected even though the token is genuine.
  const spoofedOrigin = await fetch(`${API}/api/auth/google/begin`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example" },
    redirect: "manual",
    body: new URLSearchParams({ token: attacker.token, purpose: "calendar_connect" }),
  });
  assert.equal(spoofedOrigin.status, 302);
  assert.ok(
    !spoofedOrigin.headers.get("location")?.startsWith("https://accounts.google.com/"),
    "a request from a foreign Origin must not reach Google even with a valid token"
  );

  // The old vulnerable shape — a GET with everything in the query string,
  // so any link is openable (and completable) by anyone — must not exist.
  const getAttempt = await fetch(`${API}/api/auth/google/begin?token=x&purpose=calendar_connect`, {
    redirect: "manual",
  });
  assert.equal(getAttempt.status, 404, "GET /:provider/begin must not be routed — POST with the token in the body only");
});

test("password reset revokes oauth_identities linked while the email was unverified, but leaves an already-verified account's links alone", async (t) => {
  const stamp = Date.now();

  // Account A: an attacker-squatted address (e.g. created by an
  // unverified Microsoft login) with the attacker's own identity linked.
  const emailA = `reset-unverified-${stamp}@example.com`;
  const userA = await registerUser(emailA);
  await pool.query("UPDATE users SET email_verified = false WHERE id = $1", [userA.user.id]);
  await pool.query(
    "INSERT INTO oauth_identities (provider, provider_user_id, user_id, email) VALUES ('microsoft', $1, $2, $3)",
    [`attacker-ms-${stamp}`, userA.user.id, emailA]
  );

  // Account B: already verified (e.g. the real owner already linked a
  // real Google login) — must keep that link after its own reset.
  const emailB = `reset-verified-${stamp}@example.com`;
  const userB = await registerUser(emailB);
  await pool.query("UPDATE users SET email_verified = true WHERE id = $1", [userB.user.id]);
  await pool.query(
    "INSERT INTO oauth_identities (provider, provider_user_id, user_id, email) VALUES ('google', $1, $2, $3)",
    [`real-owner-google-${stamp}`, userB.user.id, emailB]
  );

  t.after(async () => {
    await deleteTestUser(userA.user.id);
    await deleteTestUser(userB.user.id);
  });

  async function resetPassword(userId) {
    const res = await fetch(`${API}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: signResetToken({ id: userId }), password: "brandnewpass123" }),
    });
    const body = await res.text();
    assert.equal(res.status, 200, `reset-password failed: ${body}`);
  }

  await resetPassword(userA.user.id);
  await resetPassword(userB.user.id);

  const { rows: afterA } = await pool.query("SELECT email_verified FROM users WHERE id = $1", [userA.user.id]);
  const { rows: identitiesA } = await pool.query("SELECT provider FROM oauth_identities WHERE user_id = $1", [
    userA.user.id,
  ]);
  assert.equal(afterA[0].email_verified, true, "resetting the password must mark the email verified");
  assert.deepEqual(identitiesA, [], "an identity linked before verification must be wiped by a successful reset");

  const { rows: identitiesB } = await pool.query("SELECT provider FROM oauth_identities WHERE user_id = $1", [
    userB.user.id,
  ]);
  assert.deepEqual(
    identitiesB.map((r) => r.provider),
    ["google"],
    "an already-verified account's linked login must survive its own password reset"
  );
});
