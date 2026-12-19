// CORS_ORIGIN is compared exactly against the browser's Origin header
// (routes/auth.js's /:provider/begin) and spliced into URLs (reset-password
// and invite-email links). Browsers never send a trailing slash on Origin,
// so a trailing slash left in the env var would silently break both.
export function frontendOrigin() {
  return (process.env.CORS_ORIGIN ?? "http://localhost:5173").replace(/\/+$/, "");
}
