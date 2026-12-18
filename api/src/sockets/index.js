// Socket.IO event registration — Week 3: join/lobby/admit/deny, presence,
// chat, typed speech, raise hand. Captions (`set_language`, `subscribeToCaptions`)
// stay stubs; that's Week 4-5's Redis -> Socket.IO relay.
//
// Room layout per call, all keyed by the DB room id (not the LiveKit room name):
//   room:<roomId>   admitted participants — presence/chat/raise-hand land here
//   host:<roomId>   the host's own socket(s) — where lobby_request is sent
//   lobby:<roomId>  guests waiting on admission — held here until admit/deny

import { RoomServiceClient } from "livekit-server-sdk";
import { pool } from "../db/pool.js";
import { verifyJwt } from "../auth.js";

const roomService = new RoomServiceClient(
  process.env.LIVEKIT_URL,
  process.env.LIVEKIT_API_KEY,
  process.env.LIVEKIT_API_SECRET
);

async function getRoom(roomId) {
  const { rows } = await pool.query(
    "SELECT id, host_id, livekit_room, status, require_admission FROM rooms WHERE id = $1",
    [roomId]
  );
  return rows[0] ?? null;
}

async function hasOpenParticipant(roomId, userId) {
  const { rows } = await pool.query(
    "SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL LIMIT 1",
    [roomId, userId]
  );
  return rows.length > 0;
}

// Distinct from hasOpenParticipant: this asks "has the host ever admitted
// this guest to this room before" (any row, open or closed) so a returning
// guest — e.g. after a dropped connection reconnects — skips the lobby
// instead of waiting on the host again every time.
async function hasEverParticipated(roomId, userId) {
  const { rows } = await pool.query(
    "SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 LIMIT 1",
    [roomId, userId]
  );
  return rows.length > 0;
}

// A guest the host explicitly invited is pre-approved — they skip the lobby
// the same as a returning guest, even the first time they join.
async function isInvited(roomId, userId) {
  const { rows } = await pool.query(
    "SELECT 1 FROM room_invites WHERE room_id = $1 AND user_id = $2 LIMIT 1",
    [roomId, userId]
  );
  return rows.length > 0;
}

async function openParticipant(roomId, userId, role) {
  await pool.query(
    `INSERT INTO room_participants (room_id, user_id, role) VALUES ($1, $2, $3)`,
    [roomId, userId, role]
  );
}

async function closeParticipant(roomId, userId) {
  await pool.query(
    `UPDATE room_participants SET left_at = now()
     WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
    [roomId, userId]
  );
}

async function markRoomLive(room) {
  if (room.status === "waiting") {
    await pool.query("UPDATE rooms SET status = 'live' WHERE id = $1", [room.id]);
  }
}

async function getPresence(roomId) {
  const { rows } = await pool.query(
    `SELECT rp.user_id AS "userId", u.display_name AS "displayName", rp.role
     FROM room_participants rp
     JOIN users u ON u.id = rp.user_id
     WHERE rp.room_id = $1 AND rp.left_at IS NULL
     ORDER BY rp.joined_at ASC`,
    [roomId]
  );
  return rows;
}

async function admitToRoom(io, socket, room, isHost) {
  socket.leave(`lobby:${room.id}`);
  socket.data.roomId = room.id;
  socket.data.isHost = isHost;

  if (!(await hasOpenParticipant(room.id, socket.data.userId))) {
    await openParticipant(room.id, socket.data.userId, isHost ? "host" : "guest");
  }
  await markRoomLive(room);

  socket.join(`room:${room.id}`);
  if (isHost) socket.join(`host:${room.id}`);

  socket.emit("join_result", { status: "admitted" });
  io.to(`room:${room.id}`).emit("presence", await getPresence(room.id));
}

async function handleJoinRoom(io, socket, payload) {
  const roomId = payload?.roomId;
  if (!roomId) return;

  const room = await getRoom(roomId);
  if (!room) return socket.emit("join_result", { status: "not_found" });

  const isHost = room.host_id === socket.data.userId;
  const alreadyIn = !isHost && (await hasEverParticipated(roomId, socket.data.userId));
  const invited = !isHost && !alreadyIn && (await isInvited(roomId, socket.data.userId));
  const bypassLobby = isHost || alreadyIn || invited || !room.require_admission;

  if (bypassLobby) {
    await admitToRoom(io, socket, room, isHost);
    return;
  }

  socket.join(`lobby:${roomId}`);
  io.to(`host:${roomId}`).emit("lobby_request", {
    userId: socket.data.userId,
    displayName: socket.data.displayName,
  });
  socket.emit("join_result", { status: "waiting" });
}

async function handleAdmitOrDeny(io, socket, payload, admitted) {
  if (!socket.data.isHost || !socket.data.roomId) return;
  const targetUserId = payload?.userId;
  if (!targetUserId) return;

  const roomId = socket.data.roomId;
  const waiting = await io.in(`lobby:${roomId}`).fetchSockets();
  const targets = waiting.filter((s) => s.data.userId === targetUserId);
  if (targets.length === 0) return;

  if (admitted) {
    const room = await getRoom(roomId);
    if (!room) return;
    for (const target of targets) await admitToRoom(io, target, room, false);
  } else {
    for (const target of targets) {
      target.leave(`lobby:${roomId}`);
      target.emit("join_result", { status: "denied" });
    }
  }
}

async function handleMessage(io, socket, payload, kind) {
  const roomId = socket.data.roomId;
  if (!roomId) return;
  const text = (payload?.text ?? "").trim();
  if (!text) return;

  const { rows } = await pool.query(
    `INSERT INTO messages (room_id, user_id, kind, text) VALUES ($1, $2, $3, $4)
     RETURNING id, created_at`,
    [roomId, socket.data.userId, kind, text]
  );

  io.to(`room:${roomId}`).emit(kind === "chat" ? "chat_message" : "typed_speech", {
    id: rows[0].id,
    userId: socket.data.userId,
    displayName: socket.data.displayName,
    text,
    lang: payload?.lang ?? "en",
    at: rows[0].created_at,
  });
}

function handleHand(io, socket, raised) {
  const roomId = socket.data.roomId;
  if (!roomId) return;
  io.to(`room:${roomId}`).emit(raised ? "raise_hand" : "lower_hand", {
    userId: socket.data.userId,
    displayName: socket.data.displayName,
  });
}

async function handleDisconnect(io, socket) {
  const roomId = socket.data.roomId;
  if (!roomId) return;
  await closeParticipant(roomId, socket.data.userId);
  io.to(`room:${roomId}`).emit("presence", await getPresence(roomId));
}

// Host-only: ends the call for everyone, not just this socket. Force-drops
// every WebRTC participant via LiveKit, closes all open sessions, and marks
// the room ended — distinct from a single person disconnecting/leaving.
async function handleEndCall(io, socket) {
  if (!socket.data.isHost || !socket.data.roomId) return;
  const roomId = socket.data.roomId;
  const room = await getRoom(roomId);
  if (!room) return;

  try {
    await roomService.deleteRoom(room.livekit_room);
  } catch {
    // Already gone on LiveKit's side (e.g. no one had connected media yet) — fine.
  }

  await pool.query("UPDATE rooms SET status = 'ended', ended_at = now() WHERE id = $1", [roomId]);
  await pool.query(
    "UPDATE room_participants SET left_at = now() WHERE room_id = $1 AND left_at IS NULL",
    [roomId]
  );

  io.to(`room:${roomId}`).emit("call_ended");
}

// Host-only: toggles whether new guests wait in the lobby or are auto-admitted.
async function handleSetAdmissionMode(io, socket, payload) {
  if (!socket.data.isHost || !socket.data.roomId) return;
  const requireAdmission = !!payload?.requireAdmission;
  const roomId = socket.data.roomId;
  await pool.query("UPDATE rooms SET require_admission = $1 WHERE id = $2", [requireAdmission, roomId]);
  io.to(`room:${roomId}`).emit("admission_mode", { requireAdmission });
}

export function registerSockets(io) {
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("missing token"));
    try {
      const decoded = await verifyJwt(token);
      socket.data.userId = decoded.sub;
      socket.data.displayName = decoded.displayName;
      next();
    } catch {
      next(new Error("invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    socket.on("join_room", (payload) => handleJoinRoom(io, socket, payload));
    socket.on("admit", (payload) => handleAdmitOrDeny(io, socket, payload, true));
    socket.on("deny", (payload) => handleAdmitOrDeny(io, socket, payload, false));
    socket.on("chat_message", (payload) => handleMessage(io, socket, payload, "chat"));
    socket.on("typed_speech", (payload) => handleMessage(io, socket, payload, "typed_speech"));
    socket.on("raise_hand", () => handleHand(io, socket, true));
    socket.on("lower_hand", () => handleHand(io, socket, false));
    socket.on("end_call", () => handleEndCall(io, socket));
    socket.on("set_admission_mode", (payload) => handleSetAdmissionMode(io, socket, payload));
    socket.on("set_language", (_payload) => {
      // TODO (Week 4+): forward to the captions service via Redis.
    });
    socket.on("disconnect", () => handleDisconnect(io, socket));
  });
}

// TODO (Week 4+): subscribe to Redis channel `captions:<roomId>` per active room and
// re-emit as a `caption` event to that room's Socket.IO clients.
export function subscribeToCaptions(_io, _subClient) {}
