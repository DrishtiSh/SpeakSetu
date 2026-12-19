// A short-lived httpOnly cookie that ties an OAuth state token to the
// browser that actually started the flow — the state JWT itself is signed
// but, on its own, not bound to anything in the browser, so a leaked
// authorize/callback URL could otherwise be replayed in someone else's
// browser (login CSRF, or — worse, with calendar-connect — grafting a
// victim's calendar access onto an attacker's account). See auth.js's
// signOauthState/signCalendarConnectState/signLinkIdentityState, which
// embed the same random value this cookie carries as a `csrf` claim.
const OAUTH_CSRF_COOKIE = "ss_oauth_csrf";
const isHttps = (process.env.API_BASE_URL ?? "").startsWith("https://");

export function setOauthCsrfCookie(res, value) {
  res.cookie(OAUTH_CSRF_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax", // a top-level GET redirect back from the provider is still "lax"-safe
    secure: isHttps,
    maxAge: 10 * 60 * 1000, // matches auth.js's OAUTH_STATE_TTL
    path: "/",
  });
}

export function readOauthCsrfCookie(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === OAUTH_CSRF_COOKIE) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function clearOauthCsrfCookie(res) {
  res.clearCookie(OAUTH_CSRF_COOKIE, { path: "/" });
}
