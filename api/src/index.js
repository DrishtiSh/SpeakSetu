import "dotenv/config";
// Patches Express so a rejected promise inside an async route handler is
// forwarded to the error middleware below instead of becoming an unhandled
// rejection that can take the whole process down.
import "express-async-errors";
import http from "node:http";
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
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
app.use(cors({ origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" }));
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "too many attempts, try again later" },
});

app.use("/api/auth", authLimiter, authRouter);
app.use("/api/account", accountRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api/users", usersRouter);
app.use("/api/webhooks", webhooksRouter);

app.use((req, res) => {
  res.status(404).json({ error: "not found" });
});

// Final error handler — anything thrown or rejected in a route (including a
// malformed UUID reaching Postgres) lands here as a clean response instead of
// crashing the server for every other user.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "something went wrong" });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" },
});
io.adapter(createAdapter(pubClient, subClient));
setIo(io);

registerSockets(io);
subscribeToCaptions(io, captionsSubClient);

const port = process.env.PORT ?? 4000;

runMigrations()
  .then(() => {
    server.listen(port, () => console.log(`api listening on :${port}`));
  })
  .catch((err) => {
    console.error("failed to run migrations:", err);
    process.exit(1);
  });
