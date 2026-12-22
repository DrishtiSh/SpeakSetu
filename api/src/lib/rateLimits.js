// Local-development escape hatch for the auth/room rate limits.
//
// The Playwright suite (web/e2e) registers a fresh account per test against
// your running dev API, so a couple of full runs exhaust the real 10
// sign-ups/hour/IP limit and later tests fail with 429 -- the limiter doing
// its job, just not a job you want on your own machine. Setting
// DISABLE_RATE_LIMITS=true in api/.env turns every limiter off for local
// development. It's ignored when NODE_ENV=production, so a copied .env can't
// switch the protection off on a real deployment.
//
// Evaluated per request (not once at import), so it doesn't depend on
// dotenv having loaded before this module.
export function shouldSkipRateLimits() {
  return process.env.DISABLE_RATE_LIMITS === "true" && process.env.NODE_ENV !== "production";
}
