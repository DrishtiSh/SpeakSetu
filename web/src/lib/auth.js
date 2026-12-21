import { apiFetch, API_BASE } from "./api.js";

// Plain navigation links, not fetches — clicking one takes the whole
// browser to the backend, which redirects to Google/Microsoft's own login
// page. `next` (a deep-link target, e.g. "join this call") rides along
// through the state token and comes back on the final redirect.
export function oauthStartUrl(provider, next) {
  const q = next ? `?next=${encodeURIComponent(next)}` : "";
  return `${API_BASE}/api/auth/${provider}/start${q}`;
}

// Called once on app load if the URL carries ?oauth=... (see Home.jsx) —
// that query value is the same {token, user} shape register/login already
// return, so this just reuses the same storage path.
export function completeOAuth(raw) {
  const data = JSON.parse(raw);
  store(data);
  return data;
}

// Starts "Connect calendar" / "Link Google/Microsoft" from the Account
// page (api/src/routes/auth.js's POST /:provider/begin). A real form POST,
// not a fetch — the resulting CSRF cookie needs to be set on a plain
// top-level navigation to be first-party once the API and frontend are
// ever on different sites — carrying this browser's own login token in
// the body, not a query string anyone could put in a link and hand to
// someone else: a URL built from it would have no way to prove who's
// actually opening it, which is exactly the hijack /begin's own comment
// describes.
export function beginOauthFlow(provider, purpose) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = `${API_BASE}/api/auth/${provider}/begin`;
  form.style.display = "none";
  for (const [name, value] of Object.entries({ token: getToken() ?? "", purpose })) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

export async function register({ email, password, displayName, spokenLanguage }) {
  const data = await apiFetch("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password, displayName, spokenLanguage }),
  });
  store(data);
  return data;
}

export async function login({ email, password }) {
  const data = await apiFetch("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  store(data);
  return data;
}

// Join without creating an account: a throwaway identity good for this
// browser only, scoped to whatever call the person follows a link into.
export async function joinAsGuest(displayName) {
  const data = await apiFetch("/api/auth/guest", {
    method: "POST",
    body: JSON.stringify({ displayName }),
  });
  store(data);
  return data;
}

export async function forgotPassword(email) {
  return apiFetch("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) });
}

export async function resetPassword(token, password) {
  return apiFetch("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) });
}

// If this browser is already logged in as the same account the link
// verifies, patch the cached user so the "verify your email" banner
// disappears immediately instead of waiting for a refetch.
export async function verifyEmail(token) {
  const data = await apiFetch("/api/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) });
  const stored = getUser();
  if (stored && data.user && stored.id === data.user.id) {
    localStorage.setItem("user", JSON.stringify({ ...stored, email_verified: true }));
  }
  return data;
}

export async function resendVerificationEmail() {
  return apiFetch("/api/auth/resend-verification", { method: "POST" });
}

export async function logout() {
  if (getToken()) {
    // best-effort: clear local state regardless of whether this succeeds
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  }
  localStorage.removeItem("token");
  localStorage.removeItem("user");
}

export function getToken() {
  return localStorage.getItem("token");
}

// Changing your password invalidates every token already issued for this
// account, this browser's included — swap in the fresh one the endpoint
// hands back so this session doesn't get logged out too.
export function setToken(token) {
  localStorage.setItem("token", token);
}

export function getUser() {
  const raw = localStorage.getItem("user");
  return raw ? JSON.parse(raw) : null;
}

function store({ token, user }) {
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(user));
}
