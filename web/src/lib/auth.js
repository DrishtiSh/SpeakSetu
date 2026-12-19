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
