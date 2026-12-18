import { apiFetch } from "./api.js";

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

export function getUser() {
  const raw = localStorage.getItem("user");
  return raw ? JSON.parse(raw) : null;
}

function store({ token, user }) {
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(user));
}
