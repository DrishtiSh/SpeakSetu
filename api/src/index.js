import "dotenv/config";
// Patches Express so a rejected promise inside an async route handler is
// forwarded to the error middleware below instead of becoming an unhandled
// rejection that can take the whole process down.
import "express-async-errors";
import http from "node:http";
import express from "express";
import cors from "cors";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { shouldSkipRateLimits } from "./lib/rateLimits.js";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";

import { pubClient, subClient, captionsSubClient } from "./redis.js";
import { runMigrations } from "./db/migrate.js";
import { authRouter } from "./routes/auth.js";
import { accountRouter } from "./routes/account.js";
import { roomsRouter } from "./routes/rooms.js";
import { usersRouter } from "./routes/users.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { registerSockets, subscribeToCaptions } from "./sockets/index.js";
import { setIo } from "./io.js";
import { cleanupOldGuestAccounts } from "./jobs/cleanupGuests.js";
import { cleanupOldTranscripts } from "./jobs/cleanupOldTranscripts.js";
import { frontendOrigin } from "./lib/env.js";

const REQUIRED_ENV = [
  "JWT_SECRET",
  "DATABASE_URL",
  "REDIS_URL",
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
];
const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(`Missing required environment variable(s): ${missing.join(", ")}`);
  process.exit(1);
}

const app = express();
// Behind a reverse proxy (deploy/Caddyfile), req.ip would otherwise be the
// proxy's own address for every visitor -- and the rate limits are keyed by
// IP, so everyone would share one quota. TRUST_PROXY is the number of proxy
// hops in front of the API: 1 in the Docker deployment, unset locally.
if (process.env.TRUST_PROXY) {
  app.set("trust proxy", Number(process.env.TRUST_PROXY));
}
app.use(cors({ origin: frontendOrigin() }));

// Mounted ahead of express.json(): LiveKit signs the raw request body, and
// the webhook route parses it itself (see routes/webhooks.js) — by the time
// a route after express.json() saw it, the raw bytes needed for that check
// would already be gone.
app.use("/api/webhooks", webhooksRouter);

app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true }));

// One blanket limit covered log-in, sign-up, guest joins, password reset and
// even log-out — 30 people joining the same call as guests on one Wi-Fi (one
// shared IP) would lock each other out. Split per the actual abuse each
// endpoint invites; log-out gets no limit at all.
const loginLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  // Per IP *and* per email, so a password-guessing script can't lock out
  // every other account on the same network, and a mistyped password can't
  // lock the account out for everyone else on that network either.
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${(req.body?.email ?? "").trim().toLowerCase()}`,
  message: { error: "rate_limited_15m" },
});

const signupLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "rate_limited_1h" },
});

const guestLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "rate_limited_15m" },
});

// Each of forgot-password/reset-password/verify-email used to share one
// limiter. That meant 5 requests/hour *total* across all three per IP — on
// a shared IP (college Wi-Fi, an office), a handful of people verifying
// their email could exhaust the quota and lock everyone else out of
// resetting a forgotten password too, even though the two are unrelated.
// Split so each route's quota is its own.
const forgotPasswordLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  // Per IP *and* per email, same reasoning as loginLimiter above --
  // otherwise everyone on one shared IP fights over one quota just because
  // they're all asking to reset different accounts.
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:${(req.body?.email ?? "").trim().toLowerCase()}`,
  message: { error: "rate_limited_1h" },
});

// forgotPasswordLimiter alone caps each *address* at 5/hour from a given
// IP, but places no cap on how many different addresses that same IP can
// target -- one machine could still work through a long list of emails,
// each well under its own 5/hour limit, and get a reset email sent for
// every one of them. This looser, IP-only backstop catches that: it has no
// per-email key, so it counts every request from an IP regardless of which
// address it's for.
const forgotPasswordIpLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "rate_limited_1h" },
});

const resetPasswordLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "rate_limited_1h" },
});

const verifyEmailLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "rate_limited_1h" },
});

app.use("/api/auth/login", loginLimiter);
app.use("/api/auth/register", signupLimiter);
app.use("/api/auth/guest", guestLimiter);
app.use("/api/auth/forgot-password", forgotPasswordIpLimiter, forgotPasswordLimiter);
app.use("/api/auth/reset-password", resetPasswordLimiter);
app.use("/api/auth/verify-email", verifyEmailLimiter);
// resend-verification is authenticated (requireAuth runs first) and keyed
// by user id, not IP -- see its own limiter definition in routes/auth.js --
// so it isn't bound here the way the unauthenticated routes above are.
app.use("/api/auth", authRouter);
app.use("/api/account", accountRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api/users", usersRouter);

app.use((req, res) => {
  res.status(404).json({ error: "not_found" });
});

// Final error handler — anything thrown or rejected in a route (including a
// malformed UUID reaching Postgres) lands here as a clean response instead of
// crashing the server for every other user.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "server_error" });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: frontendOrigin() },
});
io.adapter(createAdapter(pubClient, subClient));
setIo(io);

registerSockets(io);
subscribeToCaptions(io, captionsSubClient);

const port = process.env.PORT ?? 4000;

if (shouldSkipRateLimits()) {
  console.warn("[rate-limit] DISABLE_RATE_LIMITS=true -- every rate limit is OFF. Local development only.");
}

runMigrations()
  .then(() => {
    server.listen(port, () => console.log(`api listening on :${port}`));

    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    cleanupOldGuestAccounts().catch((err) => console.error("[cleanupGuests] failed:", err));
    cleanupOldTranscripts().catch((err) => console.error("[cleanupTranscripts] failed:", err));
    setInterval(() => {
      cleanupOldGuestAccounts().catch((err) => console.error("[cleanupGuests] failed:", err));
      cleanupOldTranscripts().catch((err) => console.error("[cleanupTranscripts] failed:", err));
    }, ONE_DAY_MS);
  })
  .catch((err) => {
    console.error("failed to run migrations:", err);
    process.exit(1);
  });
