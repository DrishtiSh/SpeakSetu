// Google/Microsoft sign-in (and, on top of it, calendar access), all
// implemented as plain authorization-code exchanges against each
// provider's own REST endpoints — no OAuth library, consistent with the
// rest of this app's hand-rolled auth (api/src/auth.js,
// api/src/routes/auth.js) rather than pulling in Passport or openid-client.

const API_BASE_URL = process.env.API_BASE_URL ?? "http://localhost:4000";

export const PROVIDERS = {
  google: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "openid email profile",
    // Calendar is requested as an incremental, separate consent (see
    // getAuthorizeUrl's `calendar` option) — logging in never asks for it.
    calendarScope: "openid email profile https://www.googleapis.com/auth/calendar.events",
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: `${API_BASE_URL}/api/auth/google/callback`,
    async fetchProfile(accessToken) {
      const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new Error(`google userinfo failed: ${res.status}`);
      const data = await res.json();
      if (!data.email) throw new Error("google account has no email");
      return {
        providerUserId: data.sub,
        email: data.email.toLowerCase(),
        displayName: data.name ?? data.email,
        // Google itself vouches this address belongs to whoever just
        // authenticated — the one signal findOrCreateOauthUser trusts
        // enough to link to an existing password account by email.
        emailVerified: data.email_verified === true || data.email_verified === "true",
      };
    },
    async createEvent(accessToken, { summary, description, startISO, endISO, attendees }) {
      const res = await fetch("https://www.googleapis.com/calendar/v3/events?sendUpdates=all", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          summary,
          description,
          start: { dateTime: startISO },
          end: { dateTime: endISO },
          attendees: attendees.map((email) => ({ email })),
        }),
      });
      if (!res.ok) throw new Error(`google calendar insert failed: ${res.status} ${await res.text()}`);
      return res.json();
    },
  },
  microsoft: {
    // The "common" tenant accepts both personal Microsoft accounts
    // (Outlook/Hotmail/Live) and work/school accounts — not just one.
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "openid email profile User.Read",
    // offline_access is what makes Microsoft hand back a refresh token.
    calendarScope: "openid email profile offline_access Calendars.ReadWrite",
    clientId: process.env.MICROSOFT_CLIENT_ID,
    clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
    redirectUri: `${API_BASE_URL}/api/auth/microsoft/callback`,
    async fetchProfile(accessToken) {
      const res = await fetch("https://graph.microsoft.com/v1.0/me", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new Error(`microsoft graph /me failed: ${res.status}`);
      const data = await res.json();
      // Personal accounts put a usable address in `mail`; some work/school
      // accounts leave `mail` null and only set `userPrincipalName`.
      const email = data.mail ?? data.userPrincipalName;
      if (!email) throw new Error("microsoft account has no email");
      return {
        providerUserId: data.id,
        email: email.toLowerCase(),
        displayName: data.displayName ?? email,
        // Microsoft Graph has no equivalent of Google's email_verified —
        // on the "common" tenant, mail/userPrincipalName are whatever that
        // tenant's own admin set, so never trusted for linking by email
        // (the "nOAuth" account-takeover vector: anyone can stand up their
        // own tenant and set a user's email to someone else's address).
        emailVerified: false,
      };
    },
    async createEvent(accessToken, { summary, description, startISO, endISO, attendees }) {
      // Graph wants a local-format datetime paired with a separate
      // timeZone field, not a trailing "Z" — strip it since startISO/endISO
      // are always built in UTC.
      const res = await fetch("https://graph.microsoft.com/v1.0/me/events", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: summary,
          body: { contentType: "text", content: description },
          start: { dateTime: startISO.replace("Z", ""), timeZone: "UTC" },
          end: { dateTime: endISO.replace("Z", ""), timeZone: "UTC" },
          attendees: attendees.map((email) => ({ emailAddress: { address: email }, type: "required" })),
        }),
      });
      if (!res.ok) throw new Error(`microsoft calendar insert failed: ${res.status} ${await res.text()}`);
      return res.json();
    },
  },
};

export function isOauthConfigured(provider) {
  const p = PROVIDERS[provider];
  return Boolean(p?.clientId && p?.clientSecret);
}

// `calendar: true` requests the broader, separate calendar scope instead of
// the login one, plus whatever each provider needs to actually hand back a
// refresh token (Google needs access_type=offline + prompt=consent to do
// this reliably even on a repeat consent; Microsoft just needs
// offline_access in the scope, already in calendarScope above).
export function getAuthorizeUrl(provider, state, { calendar = false } = {}) {
  const p = PROVIDERS[provider];
  const url = new URL(p.authorizeUrl);
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", p.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", calendar ? p.calendarScope : p.scope);
  url.searchParams.set("state", state);
  if (calendar && provider === "google") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
  }
  return url.toString();
}

// Exchanges a code for raw tokens — used directly by the calendar-connect
// flow (which needs the refresh token itself), and wrapped by
// exchangeCodeForProfile below for the plain login flow (which only needs
// the access token, just long enough to fetch a profile with it).
export async function exchangeCode(provider, code) {
  const p = PROVIDERS[provider];
  const res = await fetch(p.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: p.clientId,
      client_secret: p.clientSecret,
      redirect_uri: p.redirectUri,
    }),
  });
  if (!res.ok) throw new Error(`${provider} token exchange failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in };
}

export async function exchangeCodeForProfile(provider, code) {
  const { accessToken } = await exchangeCode(provider, code);
  return PROVIDERS[provider].fetchProfile(accessToken);
}

export async function refreshAccessToken(provider, refreshToken) {
  const p = PROVIDERS[provider];
  const res = await fetch(p.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: p.clientId,
      client_secret: p.clientSecret,
    }),
  });
  if (!res.ok) throw new Error(`${provider} token refresh failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  // Google never re-sends a refresh token on refresh; Microsoft sometimes
  // rotates it. Keep the old one unless a new one actually comes back.
  return {
    accessToken: data.access_token,
    expiresIn: data.expires_in,
    refreshToken: data.refresh_token ?? refreshToken,
  };
}

export function createCalendarEvent(provider, accessToken, details) {
  return PROVIDERS[provider].createEvent(accessToken, details);
}
