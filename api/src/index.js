import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";

import { pubClient, subClient, captionsSubClient } from "./redis.js";
import { authRouter } from "./routes/auth.js";
import { roomsRouter } from "./routes/rooms.js";
import { usersRouter } from "./routes/users.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { registerSockets, subscribeToCaptions } from "./sockets/index.js";

const app = express();
app.use(cors({ origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" }));
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use("/api/auth", authRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api/users", usersRouter);
app.use("/api/webhooks", webhooksRouter);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" },
});
io.adapter(createAdapter(pubClient, subClient));

registerSockets(io);
subscribeToCaptions(io, captionsSubClient);

const port = process.env.PORT ?? 4000;
server.listen(port, () => console.log(`api listening on :${port}`));
