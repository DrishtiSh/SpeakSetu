// Google/Microsoft sign-in, implemented as a plain authorization-code
// exchange against each provider's own REST endpoints — no OAuth library,
// consistent with the rest of this app's hand-rolled auth (api/src/auth.js,
// api/src/routes/auth.js) rather than pulling in Passport or openid-client.

const API_BASE_URL = process.env.API_BASE_URL ?? "http://localhost:4000";

export const PROVIDERS = {
  google: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "openid email profile",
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
      return { providerUserId: data.sub, email: data.email.toLowerCase(), displayName: data.name ?? data.email };
    },
  },
  microsoft: {
    // The "common" tenant accepts both personal Microsoft accounts
    // (Outlook/Hotmail/Live) and work/school accounts — not just one.
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "openid email profile User.Read",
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
      return { providerUserId: data.id, email: email.toLowerCase(), displayName: data.displayName ?? email };
    },
  },
};

export function isOauthConfigured(provider) {
  const p = PROVIDERS[provider];
  return Boolean(p?.clientId && p?.clientSecret);
}

export function getAuthorizeUrl(provider, state) {
  const p = PROVIDERS[provider];
  const url = new URL(p.authorizeUrl);
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", p.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", p.scope);
  url.searchParams.set("state", state);
  return url.toString();
}

// Exchanges an authorization code for a profile in one call — the access
// token itself is only ever used for the immediate userinfo/Graph fetch
// below, never stored.
export async function exchangeCodeForProfile(provider, code) {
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
  const { access_token: accessToken } = await res.json();
  return p.fetchProfile(accessToken);
}
