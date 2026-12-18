// Socket.IO event registration — join/lobby/admit/deny, presence, chat,
// typed speech, raise hand, host controls. Captions (`set_language`,
// subscribeToCaptions) stay stubs; that's Week 4-5's Redis -> Socket.IO relay.
//
// Room layout per call, all keyed by the DB room id (not the LiveKit room name):
//   room:<roomId>   admitted participants — presence/chat/raise-hand land here
//   host:<roomId>   the host's own socket(s) — where lobby_request is sent
//   lobby:<roomId>  guests waiting on admission — held here until admit/deny
//
// A few pieces of per-room state live only in this process' memory (pending
// lobby requests, raised hands, per-user tab counts) rather than the
// database, since they're ephemeral and only ever need to be read back by
// sockets connected to this same server. That's fine at this project's
// self-hosted, single-instance scale; a future horizontally-scaled
// deployment would need to move these into Redis alongside the adapter.

import { RoomServiceClient } from "livekit-server-sdk";
import { pool } from "../db/pool.js";
import { verifyJwt } from "../auth.js";
import { isUuid } from "../lib/validate.js";

const roomService = new RoomServiceClient(
  process.env.LIVEKIT_URL,
  process.env.LIVEKIT_API_KEY,
  process.env.LIVEKIT_API_SECRET
);

const MAX_MESSAGE_LENGTH = 2000;
const MESSAGE_RATE_LIMIT = { max: 10, windowMs: 10_000 };
const MESSAGE_HISTORY_LIMIT = 50;

// roomId -> Map<userId, { displayName }> — guests currently waiting on the host.
const pendingLobbyRequests = new Map();
// roomId -> Map<userId, displayName> — who currently has a hand raised.
const raisedHandsByRoom = new Map();
// "roomId:userId" -> number of connected tabs/sockets, so closing one tab
// doesn't mark someone as having left while another tab is still connected.
const activeConnections = new Map();
// socket.id -> timestamps[] — per-socket chat rate limiting.
const messageTimestamps = new Map();

function connectionKey(roomId, userId) {
  return `${roomId}:${userId}`;
}

// Wraps a socket event handler so a thrown error or rejected promise is
// logged instead of becoming an unhandled rejection that can crash the
// whole process for every other connected user.
function safe(fn) {
  return async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      console.error("socket handler error:", err);
    }
  };
}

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

async function getMessageHistory(roomId) {
  const { rows } = await pool.query(
    `SELECT m.id, m.user_id AS "userId", u.display_name AS "displayName", m.kind, m.text, m.created_at AS "at"
     FROM messages m
     JOIN users u ON u.id = m.user_id
     WHERE m.room_id = $1
     ORDER BY m.created_at DESC
     LIMIT $2`,
    [roomId, MESSAGE_HISTORY_LIMIT]
  );
  return rows.reverse();
}

function getRaisedHands(roomId) {
  const hands = raisedHandsByRoom.get(roomId);
  if (!hands) return [];
  return Array.from(hands, ([userId, displayName]) => ({ userId, displayName }));
}

async function admitToRoom(io, socket, room, isHost) {
  socket.leave(`lobby:${room.id}`);
  pendingLobbyRequests.get(room.id)?.delete(socket.data.userId);
  socket.data.pendingRoomId = null;
  socket.data.roomId = room.id;
  socket.data.isHost = isHost;

  const key = connectionKey(room.id, socket.data.userId);
  const count = activeConnections.get(key) ?? 0;
  activeConnections.set(key, count + 1);

  if (count === 0 && !(await hasOpenParticipant(room.id, socket.data.userId))) {
    await openParticipant(room.id, socket.data.userId, isHost ? "host" : "guest");
  }
  await markRoomLive(room);

  socket.join(`room:${room.id}`);
  if (isHost) socket.join(`host:${room.id}`);

  socket.emit("join_result", { status: "admitted" });
  socket.emit("message_history", await getMessageHistory(room.id));
  socket.emit("hand_state", getRaisedHands(room.id));
  io.to(`room:${room.id}`).emit("presence", await getPresence(room.id));

  // A host connecting after guests already requested entry — e.g. the host's
  // tab reloaded — needs those pending requests replayed, not lost.
  if (isHost) {
    for (const [userId, info] of pendingLobbyRequests.get(room.id) ?? []) {
      socket.emit("lobby_request", { userId, displayName: info.displayName });
    }
  }
}

async function handleJoinRoom(io, socket, payload) {
  const roomId = payload?.roomId;
  if (!isUuid(roomId)) return socket.emit("join_result", { status: "not_found" });

  const room = await getRoom(roomId);
  if (!room) return socket.emit("join_result", { status: "not_found" });
  if (room.status === "ended") return socket.emit("join_result", { status: "ended" });

  const isHost = room.host_id === socket.data.userId;
  const alreadyIn = !isHost && (await hasEverParticipated(roomId, socket.data.userId));
  const invited = !isHost && !alreadyIn && (await isInvited(roomId, socket.data.userId));
  const bypassLobby = isHost || alreadyIn || invited || !room.require_admission;

  if (bypassLobby) {
    await admitToRoom(io, socket, room, isHost);
    return;
  }

  socket.join(`lobby:${roomId}`);
  socket.data.pendingRoomId = roomId;
  if (!pendingLobbyRequests.has(roomId)) pendingLobbyRequests.set(roomId, new Map());
  pendingLobbyRequests.get(roomId).set(socket.data.userId, { displayName: socket.data.displayName });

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

  pendingLobbyRequests.get(roomId)?.delete(targetUserId);
  if (targets.length === 0) return;

  if (admitted) {
    const room = await getRoom(roomId);
    if (!room) return;
    for (const target of targets) await admitToRoom(io, target, room, false);
  } else {
    for (const target of targets) {
      target.leave(`lobby:${roomId}`);
      target.data.pendingRoomId = null;
      target.emit("join_result", { status: "denied" });
    }
  }
}

function isRateLimited(socket) {
  const now = Date.now();
  const timestamps = (messageTimestamps.get(socket.id) ?? []).filter(
    (at) => now - at < MESSAGE_RATE_LIMIT.windowMs
  );
  timestamps.push(now);
  messageTimestamps.set(socket.id, timestamps);
  return timestamps.length > MESSAGE_RATE_LIMIT.max;
}

async function handleMessage(io, socket, payload, kind) {
  const roomId = socket.data.roomId;
  if (!roomId) return;
  if (isRateLimited(socket)) return;

  const text = (payload?.text ?? "").trim().slice(0, MAX_MESSAGE_LENGTH);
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

  if (!raisedHandsByRoom.has(roomId)) raisedHandsByRoom.set(roomId, new Map());
  const hands = raisedHandsByRoom.get(roomId);
  if (raised) hands.set(socket.data.userId, socket.data.displayName);
  else hands.delete(socket.data.userId);

  io.to(`room:${roomId}`).emit(raised ? "raise_hand" : "lower_hand", {
    userId: socket.data.userId,
    displayName: socket.data.displayName,
  });
}

async function handleDisconnect(io, socket) {
  messageTimestamps.delete(socket.id);

  // Still waiting in the lobby when the tab closed — let the host's panel
  // drop the stale request instead of showing someone who already left.
  if (socket.data.pendingRoomId) {
    const roomId = socket.data.pendingRoomId;
    pendingLobbyRequests.get(roomId)?.delete(socket.data.userId);
    io.to(`host:${roomId}`).emit("lobby_request_cancelled", { userId: socket.data.userId });
  }

  const roomId = socket.data.roomId;
  if (!roomId) return;

  const key = connectionKey(roomId, socket.data.userId);
  const count = (activeConnections.get(key) ?? 1) - 1;
  if (count > 0) {
    activeConnections.set(key, count);
    return; // another tab for the same person is still connected
  }
  activeConnections.delete(key);

  await closeParticipant(roomId, socket.data.userId);

  const hands = raisedHandsByRoom.get(roomId);
  if (hands?.delete(socket.data.userId)) {
    io.to(`room:${roomId}`).emit("lower_hand", {
      userId: socket.data.userId,
      displayName: socket.data.displayName,
    });
  }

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
  io.to(`lobby:${roomId}`).emit("call_ended");

  for (const key of Array.from(activeConnections.keys())) {
    if (key.startsWith(`${roomId}:`)) activeConnections.delete(key);
  }
  pendingLobbyRequests.delete(roomId);
  raisedHandsByRoom.delete(roomId);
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
    socket.on("join_room", safe((payload) => handleJoinRoom(io, socket, payload)));
    socket.on("admit", safe((payload) => handleAdmitOrDeny(io, socket, payload, true)));
    socket.on("deny", safe((payload) => handleAdmitOrDeny(io, socket, payload, false)));
    socket.on("chat_message", safe((payload) => handleMessage(io, socket, payload, "chat")));
    socket.on("typed_speech", safe((payload) => handleMessage(io, socket, payload, "typed_speech")));
    socket.on("raise_hand", safe(() => handleHand(io, socket, true)));
    socket.on("lower_hand", safe(() => handleHand(io, socket, false)));
    socket.on("end_call", safe(() => handleEndCall(io, socket)));
    socket.on("set_admission_mode", safe((payload) => handleSetAdmissionMode(io, socket, payload)));
    socket.on("set_language", (_payload) => {
      // TODO (Week 4+): forward to the captions service via Redis.
    });
    socket.on("disconnect", safe(() => handleDisconnect(io, socket)));
  });
}

// TODO (Week 4+): subscribe to Redis channel `captions:<roomId>` per active room and
// re-emit as a `caption` event to that room's Socket.IO clients.
export function subscribeToCaptions(_io, _subClient) {}
