import crypto from "node:crypto";
import { Router } from "express";
import { AccessToken } from "livekit-server-sdk";

import { pool } from "../db/pool.js";
import { requireAuth } from "../auth.js";
import { isUuid } from "../lib/validate.js";

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

// Every :id below is a room id — reject non-UUID-shaped ones up front so a
// mistyped link (e.g. /rooms/abc/lobby) gets a clean 404 instead of an
// "invalid input syntax for type uuid" error reaching Postgres.
roomsRouter.param("id", (req, res, next, id) => {
  if (!isUuid(id)) return res.status(404).json({ error: "room not found" });
  next();
});

// POST /api/rooms -> { title, scheduledFor?, requireAdmission?, participantIds? } => room
roomsRouter.post("/", async (req, res) => {
  const { title, scheduledFor, requireAdmission, participantIds } = req.body ?? {};
  if (!title || typeof title !== "string" || !title.trim()) {
    return res.status(400).json({ error: "title is required" });
  }
  if (title.trim().length > 200) {
    return res.status(400).json({ error: "title is too long" });
  }
  if (scheduledFor != null && Number.isNaN(Date.parse(scheduledFor))) {
    return res.status(400).json({ error: "scheduledFor must be a valid date" });
  }

  const livekitRoom = `room-${crypto.randomUUID()}`;
  const { rows } = await pool.query(
    `INSERT INTO rooms (host_id, title, livekit_room, scheduled_for, require_admission)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, title, status, scheduled_for, require_admission`,
    [req.user.id, title.trim(), livekitRoom, scheduledFor ?? null, requireAdmission ?? true]
  );
  const room = rows[0];

  if (Array.isArray(participantIds) && participantIds.length > 0) {
    // SELECT ... FROM users WHERE id = ANY(...) both validates the ids are
    // real users and drops any bogus ones; excludes the host just in case.
    await pool.query(
      `INSERT INTO room_invites (room_id, user_id, invited_by)
       SELECT $1, u.id, $2 FROM users u WHERE u.id = ANY($3::uuid[]) AND u.id != $2
       ON CONFLICT DO NOTHING`,
      [room.id, req.user.id, participantIds]
    );
  }

  res.status(201).json(room);
});

// GET /api/rooms -> rooms I host, am invited to, or have joined before
roomsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT r.id, r.title, r.status, r.scheduled_for, r.require_admission, r.created_at, r.ended_at,
            (r.host_id = $1) AS is_host, h.display_name AS host_display_name
     FROM rooms r
     JOIN users h ON h.id = r.host_id
     WHERE r.host_id = $1
        OR EXISTS (SELECT 1 FROM room_invites ri WHERE ri.room_id = r.id AND ri.user_id = $1)
        OR EXISTS (SELECT 1 FROM room_participants rp WHERE rp.room_id = r.id AND rp.user_id = $1)
     ORDER BY r.created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

// GET /api/rooms/:id -> call details and status
roomsRouter.get("/:id", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, host_id, title, status, scheduled_for, require_admission, created_at, ended_at
     FROM rooms WHERE id = $1`,
    [req.params.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: "room not found" });
  res.json(rows[0]);
});

// POST /api/rooms/:id/token -> LiveKit access token for this person
// Requires the caller to already be an admitted participant (host, or a guest
// the host let in from the lobby via Socket.IO's join_room/admit flow) — this
// endpoint only issues media credentials, it doesn't decide who gets in.
roomsRouter.post("/:id/token", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, host_id, livekit_room, status FROM rooms WHERE id = $1",
    [req.params.id]
  );
  const room = rows[0];
  if (!room) return res.status(404).json({ error: "room not found" });
  if (room.status === "ended") return res.status(410).json({ error: "this call has ended" });

  const isHost = room.host_id === req.user.id;
  if (!isHost) {
    const { rowCount } = await pool.query(
      "SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL",
      [room.id, req.user.id]
    );
    if (rowCount === 0) return res.status(403).json({ error: "join the lobby first" });
  }

  // tabId (one random id per browser tab, generated client-side) keeps each
  // tab's LiveKit media session distinct, so closing one tab doesn't knock
  // another tab for the same person off the call.
  const tabId = typeof req.body?.tabId === "string" ? req.body.tabId.slice(0, 64) : null;
  const identity = tabId ? `${req.user.id}:${tabId}` : req.user.id;

  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity,
    name: req.user.displayName,
  });
  at.addGrant({ roomJoin: true, room: room.livekit_room, canPublish: true, canSubscribe: true });

  res.json({ token: await at.toJwt(), url: process.env.LIVEKIT_URL, roomId: room.id });
});

// GET /api/rooms/:id/transcript?q= -> captions + chat in time order, optional search
roomsRouter.get("/:id/transcript", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});

// GET /api/rooms/:id/summary -> the AI summary
roomsRouter.get("/:id/summary", (req, res) => {
  res.status(501).json({ error: "not implemented" });
});
