export const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4000";

// Paths where a 401 is a normal "wrong credentials" response, not an expired
// session — don't wipe storage or redirect for these.
const AUTH_EXEMPT_PATHS = ["/api/auth/login", "/api/auth/register"];

// The API never sends user-facing text, only a short code in `error` (e.g.
// "email_taken") — this is the one place that text lives, so wording stays
// consistent and a raw, developer-style string can never reach the screen.
// A code with no entry here (a typo, or a new backend code this map hasn't
// caught up with yet) falls through to the generic message below, not to
// the code itself.
const ERROR_MESSAGES = {
  missing_token: "You need to log in to do that.",
  invalid_token: "Your session has expired. Log in again.",
  register_fields_required: "Fill in your email, password and name.",
  login_fields_required: "Enter your email and password.",
  password_too_short: "Use at least 8 characters for your password.",
  name_required: "Enter your name.",
  name_too_long: "Use a shorter name (up to 80 characters).",
  invalid_language: "Pick English or Hindi.",
  invalid_caption_settings: "Those caption settings aren't valid.",
  email_taken: "An account with this email already exists. Log in instead?",
  invalid_credentials: "That email or password isn't right.",
  account_not_found: "We couldn't find your account.",
  guest_no_password: "Guest accounts don't have a password.",
  password_change_fields_required: "Enter your current password and a new one.",
  wrong_current_password: "Your current password isn't right.",
  reset_fields_required: "Enter the reset link and a new password.",
  reset_link_invalid: "This reset link has expired or was already used. Ask for a new one.",
  room_not_found: "We couldn't find this call.",
  not_host: "Only the host can change this call.",
  call_already_started: "This call has already started, so it can't be changed.",
  call_name_required: "Give the call a name (up to 200 characters).",
  invalid_date: "Pick a valid date and time.",
  date_in_past: "Pick a time in the future.",
  call_in_progress: "This call is in progress. End it from inside the call.",
  call_already_over: "This call has already ended.",
  call_ended: "This call has ended.",
  call_cancelled: "This call was cancelled.",
  not_admitted: "The host hasn't let you in yet.",
  not_a_participant: "You weren't in this call, so there's nothing to show you here.",
  not_implemented: "This isn't available yet.",
  rate_limited_15m: "Too many attempts. Wait 15 minutes and try again.",
  rate_limited_1h: "Too many attempts. Wait an hour and try again.",
  not_found: "We couldn't find that.",
  server_error: "Something went wrong on our side. Try again.",
  guests_cannot_invite_by_email: "Guests can't invite people by email. Create an account to do that.",
  oauth_not_configured: "That sign-in option isn't set up on this server yet.",
  calendar_not_configured: "Calendar connections aren't set up on this server yet.",
};
const GENERIC_ERROR_MESSAGE = "Something went wrong. Try again.";

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch(path, options = {}) {
  const token = localStorage.getItem("token");
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      // Needed for the OAuth CSRF cookie (api/src/lib/cookies.js) to
      // round-trip on the calendar-connect/identity-link "start" calls,
      // which return JSON rather than redirecting directly.
      credentials: "include",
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
    throw new ApiError(401, ERROR_MESSAGES.invalid_token, "invalid_token");
  }

  if (!res.ok) {
    let code;
    try {
      const body = await res.json();
      code = body?.error;
    } catch {
      // Non-JSON error body — fall through to the generic message.
    }
    throw new ApiError(res.status, ERROR_MESSAGES[code] ?? GENERIC_ERROR_MESSAGE, code);
  }

  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
