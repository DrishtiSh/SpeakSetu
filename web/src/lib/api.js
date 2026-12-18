const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4000";

// Paths where a 401 is a normal "wrong credentials" response, not an expired
// session — don't wipe storage or redirect for these.
const AUTH_EXEMPT_PATHS = ["/api/auth/login", "/api/auth/register"];

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiFetch(path, options = {}) {
  const token = localStorage.getItem("token");
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
      ...options,
    });
  } catch {
    throw new ApiError(0, "Can't reach SpeakSetu right now. Check your connection and try again.");
  }

  if (res.status === 401 && token && !AUTH_EXEMPT_PATHS.includes(path)) {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    window.location.assign("/?sessionExpired=1");
    throw new ApiError(401, "Your session has expired. Please sign in again.");
  }

  if (!res.ok) {
    let message = `Something went wrong (${res.status}).`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    throw new ApiError(res.status, message);
  }

  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
