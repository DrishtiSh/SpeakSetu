// Socket.IO event registration — join/lobby/admit/deny, presence, chat,
// typed speech, raise hand, host controls, and the Redis <-> Socket.IO
// caption bridge in both directions: subscribeToCaptions (below) relays
// captions/agent.py's transcriptions out to the browser, and set_language
// relays a speaker's chosen language back in (captions/agent.py subscribes
// to CAPTION_LANGUAGE_CHANNEL and picks an engine per speaker from it).
//
// Room layout per call, all keyed by the DB room id (not the LiveKit room name):
//   room:<roomId>   admitted participants — presence/chat/raise-hand land here
//   host:<roomId>   the host's own socket(s) — where lobby_request is sent
//   lobby:<roomId>  guests waiting on admission — held here until admit/deny
//
// A few pieces of per-room state live only in this process' memory (pending
// lobby requests, raised hands, per-user tab counts, who has actually joined
// media) rather than the database, since they're ephemeral and only ever
// need to be read back by sockets connected to this same server. That's fine
// at this project's self-hosted, single-instance scale; running more than
// one API server would need these moved into Redis alongside the adapter.

import crypto from "node:crypto";
import { RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { pool } from "../db/pool.js";
import { verifyJwt } from "../auth.js";
import { isUuid } from "../lib/validate.js";
import { generateSummaryForRoom } from "../jobs/generateSummary.js";
import { pubClient } from "../redis.js";
import { SPOKEN_LANGUAGES } from "../lib/languages.js";

const roomService = new RoomServiceClient(
  process.env.LIVEKIT_URL,
  process.env.LIVEKIT_API_KEY,
  process.env.LIVEKIT_API_SECRET
);

const MAX_MESSAGE_LENGTH = 2000;
const MESSAGE_RATE_LIMIT = { max: 10, windowMs: 10_000 };
const MESSAGE_HISTORY_LIMIT = 50;
// Keep in sync with REACTION_EMOJIS in web/src/pages/Call.jsx — the only
// reactions the picker ever sends, so anything else is a forged event.
const ALLOWED_REACTION_EMOJIS = new Set(["👍", "❤️", "😂", "😮", "👏", "🎉"]);
const ALLOWED_MESSAGE_LANGS = new Set(SPOKEN_LANGUAGES);
// One channel for every room, same reason as "captions" below — the
// captions agent only knows the LiveKit room name, not this app's room id.
const CAPTION_LANGUAGE_CHANNEL = "caption_languages";
// How long a room's caption_lang:<livekitRoom> hash survives with no further
// updates — long enough to outlive the agent's 30s empty-room restart (and
// any ordinary reconnect gap) without piling up Redis keys for calls that
// ended long ago.
const CAPTION_LANGUAGE_TTL_S = 24 * 60 * 60;

// roomId -> Map<userId, { displayName }> — guests currently waiting on the host.
const pendingLobbyRequests = new Map();
// roomId -> Map<userId, displayName> — who currently has a hand raised.
const raisedHandsByRoom = new Map();
// "roomId:userId" -> number of connected tabs/sockets, so closing one tab
// doesn't mark someone as having left while another tab is still connected.
const activeConnections = new Map();
// "roomId:userId" -> setTimeout handle for a disconnect's DB close. The
// lobby page handing off to the call page looks like a disconnect
// immediately followed by a new connection for the same person: closing
// the participant row right away races the new connection's own check for
// an already-open row, and can leave them permanently marked as having
// left even though they're still in the call. Delaying the close briefly
// and cancelling it if admitToRoom sees the same key reconnect first
// avoids that race.
const pendingCloses = new Map();
const CLOSE_GRACE_MS = 3000;
// roomId -> Set<userId> — who has actually connected media (LiveKit reported
// Connected), as opposed to merely being admitted past the lobby. Presence
// shows anyone admitted-but-not-in-this-set as still "Joining…".
const mediaJoinedByRoom = new Map();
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

// A removed guest's most recent participant row is marked role='removed'
// (markRemoved, below) — checked ahead of hasEverParticipated so a removal
// always wins over "they've been here before, skip the lobby."
async function wasRemoved(roomId, userId) {
  const { rows } = await pool.query(
    `SELECT role FROM room_participants WHERE room_id = $1 AND user_id = $2
     ORDER BY joined_at DESC LIMIT 1`,
    [roomId, userId]
  );
  return rows[0]?.role === "removed";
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

// Co-host status is stored on room_participants.role so it survives a
// reconnect within the same call (but resets for the next one — a fresh
// grant each time, same as everything else about who's in charge).
async function wasCohost(roomId, userId) {
  const { rows } = await pool.query(
    "SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 AND role = 'cohost' LIMIT 1",
    [roomId, userId]
  );
  return rows.length > 0;
}

function canManage(socket) {
  return !!(socket.data.isHost || socket.data.isCohost);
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

// Marks the most recent participant row (open or already closed) as removed,
// so wasRemoved() can recognize this person even if they'd already left by
// the time the host acted on a stale participant list.
async function markRemoved(roomId, userId) {
  await pool.query(
    `UPDATE room_participants SET role = 'removed', left_at = COALESCE(left_at, now())
     WHERE room_id = $1 AND user_id = $2
       AND joined_at = (SELECT MAX(joined_at) FROM room_participants WHERE room_id = $1 AND user_id = $2)`,
    [roomId, userId]
  );
}

// Clears a removal (host changed their mind) — their next join is then
// treated like any other returning participant's: it skips the lobby, same
// as always, rather than re-admitting them through it.
async function clearRemoval(roomId, userId) {
  await pool.query(
    `UPDATE room_participants SET role = 'guest'
     WHERE room_id = $1 AND user_id = $2 AND role = 'removed'
       AND joined_at = (SELECT MAX(joined_at) FROM room_participants WHERE room_id = $1 AND user_id = $2)`,
    [roomId, userId]
  );
}

// Everyone the host has removed from this call so far, for the host/co-host
// panel that lets them change their mind — a plain list, not a live
// subscription, since clearing one is rare enough not to need its own room.
async function getRemovedParticipants(roomId) {
  const { rows } = await pool.query(
    `SELECT user_id AS "userId", display_name AS "displayName" FROM (
       SELECT DISTINCT ON (rp.user_id) rp.user_id, rp.role, u.display_name
       FROM room_participants rp
       JOIN users u ON u.id = rp.user_id
       WHERE rp.room_id = $1
       ORDER BY rp.user_id, rp.joined_at DESC
     ) latest
     WHERE role = 'removed'`,
    [roomId]
  );
  return rows;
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
  const mediaJoined = mediaJoinedByRoom.get(roomId);
  return rows.map((row) => ({ ...row, mediaJoined: mediaJoined?.has(row.userId) ?? false }));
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

  // Idempotent: re-sending join_room on a socket that's already admitted
  // here (e.g. the call page's "Try again") must not double-count a
  // connection or re-insert a participant row.
  const alreadyAdmitted = socket.rooms.has(`room:${room.id}`);

  socket.data.roomId = room.id;
  socket.data.livekitRoom = room.livekit_room; // set_language needs this to publish to the right agent
  socket.data.isHost = isHost;
  socket.data.isCohost = !isHost && (await wasCohost(room.id, socket.data.userId));

  if (!alreadyAdmitted) {
    const key = connectionKey(room.id, socket.data.userId);

    // A pending close from a just-disconnected tab (e.g. the lobby socket,
    // handing off to this fresh call-page socket) is now moot — this
    // connection is taking over the same open participant row.
    const pending = pendingCloses.get(key);
    if (pending) {
      clearTimeout(pending);
      pendingCloses.delete(key);
    }

    const count = activeConnections.get(key) ?? 0;
    activeConnections.set(key, count + 1);

    if (count === 0 && !pending && !(await hasOpenParticipant(room.id, socket.data.userId))) {
      await openParticipant(room.id, socket.data.userId, isHost ? "host" : socket.data.isCohost ? "cohost" : "guest");
    }
    await markRoomLive(room);

    socket.join(`room:${room.id}`);
    if (isHost || socket.data.isCohost) socket.join(`host:${room.id}`);
  }

  socket.emit("join_result", { status: "admitted" });
  socket.emit("message_history", await getMessageHistory(room.id));
  socket.emit("hand_state", getRaisedHands(room.id));
  io.to(`room:${room.id}`).emit("presence", await getPresence(room.id));

  // A host or co-host connecting after guests already requested entry — e.g.
  // a tab reload, or a reconnect after being granted co-host — needs those
  // pending requests replayed, not lost.
  if (isHost || socket.data.isCohost) {
    for (const [userId, info] of pendingLobbyRequests.get(room.id) ?? []) {
      socket.emit("lobby_request", { userId, displayName: info.displayName });
    }
    socket.emit("removed_list", await getRemovedParticipants(room.id));
  }
}

async function handleJoinRoom(io, socket, payload) {
  const roomId = payload?.roomId;
  if (!isUuid(roomId)) return socket.emit("join_result", { status: "not_found" });

  const room = await getRoom(roomId);
  if (!room) return socket.emit("join_result", { status: "not_found" });
  if (room.status === "ended") return socket.emit("join_result", { status: "ended" });
  if (room.status === "cancelled") return socket.emit("join_result", { status: "cancelled" });

  const isHost = room.host_id === socket.data.userId;
  if (!isHost && (await wasRemoved(roomId, socket.data.userId))) {
    return socket.emit("join_result", { status: "removed" });
  }

  const alreadyIn = !isHost && (await hasEverParticipated(roomId, socket.data.userId));
  // A bare-email invite (room_email_invites) is deliberately NOT checked
  // here — our own sign-up never verifies emails, so anyone could register
  // with an invited address and skip the lobby for a call they were never
  // actually sent. An email invite only puts the call on that address's
  // dashboard once they register (see GET /api/rooms); it never bypasses
  // admission the way a by-account invite (room_invites) does.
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
  if (!canManage(socket) || !socket.data.roomId) return;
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
  const lang = ALLOWED_MESSAGE_LANGS.has(payload?.lang) ? payload.lang : "en";

  // Always relayed live so chat/typed-speech keeps working regardless —
  // only the save-transcript toggle decides whether it's also written to
  // the database for the post-call transcript/summary to read later.
  let id, createdAt;
  if (await saveTranscriptEnabled(roomId)) {
    const { rows } = await pool.query(
      `INSERT INTO messages (room_id, user_id, kind, text) VALUES ($1, $2, $3, $4)
       RETURNING id, created_at`,
      [roomId, socket.data.userId, kind, text]
    );
    id = rows[0].id;
    createdAt = rows[0].created_at;
  } else {
    id = crypto.randomUUID();
    createdAt = new Date();
  }

  io.to(`room:${roomId}`).emit(kind === "chat" ? "chat_message" : "typed_speech", {
    id,
    userId: socket.data.userId,
    displayName: socket.data.displayName,
    text,
    lang,
    at: createdAt,
  });
}

// A speaker telling us (and, via Redis, captions/agent.py) what language
// they're speaking right now — sent once on joining a call, seeded from
// their saved account default, and again whenever they change it from the
// in-call caption-settings panel. Not gated on canManage: this is about the
// sender's OWN voice, not a room-wide control, so anyone admitted can set it
// for themselves.
async function handleSetLanguage(socket, payload) {
  // Socket.IO doesn't await one listener before dispatching the next event
  // on the same socket, so two calls close together (e.g. quickly toggling
  // the in-call language picker) could otherwise have their DB write + Redis
  // publish race and land in the wrong order. Chaining onto the socket's own
  // previous call forces them to apply in the order they were sent.
  const previous = socket.data.setLanguageQueue ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => applySetLanguage(socket, payload));
  socket.data.setLanguageQueue = next;
  await next;
}

async function applySetLanguage(socket, payload) {
  const roomId = socket.data.roomId;
  if (!roomId || !socket.data.livekitRoom) return; // not actually in a call yet
  const language = SPOKEN_LANGUAGES.includes(payload?.language) ? payload.language : "en";

  await pool.query(
    `UPDATE room_participants SET spoken_language = $3
     WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
    [roomId, socket.data.userId, language]
  );

  // Redis pub/sub only reaches a subscriber that's listening at the exact
  // moment of the publish — the captions agent isn't listening yet when the
  // FIRST person's choice arrives (LiveKit only starts the agent once
  // someone actually joins, which is after this fires), and it forgets
  // everyone's choice across its own empty-room-timeout restarts. A Redis
  // hash survives both: the agent reads it with HGETALL on startup, before
  // ever missing a live update. The publish below still happens too, for a
  // language change picked mid-call once the agent is already listening.
  const hashKey = `caption_lang:${socket.data.livekitRoom}`;
  await pubClient.hset(hashKey, socket.data.userId, JSON.stringify({ language }));
  await pubClient.expire(hashKey, CAPTION_LANGUAGE_TTL_S);

  await pubClient.publish(
    CAPTION_LANGUAGE_CHANNEL,
    JSON.stringify({ livekitRoom: socket.data.livekitRoom, speakerId: socket.data.userId, language })
  );
}

// LiveKit reported this socket's media as Connected — flip them from
// "Joining…" to fully present for everyone else in the room. Sent once per
// connection, after admission; being in `room:<roomId>` at all already means
// they were admitted, so no separate admission check is needed here.
async function handleMediaJoined(io, socket) {
  const roomId = socket.data.roomId;
  if (!roomId) return;

  if (!mediaJoinedByRoom.has(roomId)) mediaJoinedByRoom.set(roomId, new Set());
  mediaJoinedByRoom.get(roomId).add(socket.data.userId);

  io.to(`room:${roomId}`).emit("presence", await getPresence(roomId));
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
  mediaJoinedByRoom.get(roomId)?.delete(socket.data.userId);

  const userId = socket.data.userId;
  const displayName = socket.data.displayName;
  const timeout = setTimeout(() => {
    pendingCloses.delete(key);
    finishDisconnect(io, roomId, userId, displayName).catch((err) =>
      console.error("[handleDisconnect] failed to finish disconnect:", err)
    );
  }, CLOSE_GRACE_MS);
  pendingCloses.set(key, timeout);
}

async function finishDisconnect(io, roomId, userId, displayName) {
  await closeParticipant(roomId, userId);

  const hands = raisedHandsByRoom.get(roomId);
  if (hands?.delete(userId)) {
    io.to(`room:${roomId}`).emit("lower_hand", { userId, displayName });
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
  mediaJoinedByRoom.delete(roomId);
  saveTranscriptByRoom.delete(roomId);

  generateSummaryForRoom(roomId).catch((err) => console.error("[generateSummary] failed:", err));
}

// Host-only: toggles whether new guests wait in the lobby or are auto-admitted.
async function handleSetAdmissionMode(io, socket, payload) {
  if (!canManage(socket) || !socket.data.roomId) return;
  const requireAdmission = !!payload?.requireAdmission;
  const roomId = socket.data.roomId;
  await pool.query("UPDATE rooms SET require_admission = $1 WHERE id = $2", [requireAdmission, roomId]);
  io.to(`room:${roomId}`).emit("admission_mode", { requireAdmission });
}

// roomId -> boolean. Whether this room's spoken captions and chat/typed-
// speech get written to the database at all, vs. only relayed live over
// the socket while the call is happening — the host's save-transcript
// toggle (set at creation, in Home.jsx, and changeable mid-call below).
// handleCaptionMessage and handleMessage both check this on every single
// caption/message, which is far too often to re-query Postgres for each
// one — populated lazily from the DB on first use, then kept current by
// handleSetSaveTranscript rather than re-read. Cleared in handleEndCall.
const saveTranscriptByRoom = new Map();

async function saveTranscriptEnabled(roomId) {
  if (saveTranscriptByRoom.has(roomId)) return saveTranscriptByRoom.get(roomId);
  const { rows } = await pool.query("SELECT save_transcript FROM rooms WHERE id = $1", [roomId]);
  const enabled = rows[0]?.save_transcript ?? true;
  saveTranscriptByRoom.set(roomId, enabled);
  return enabled;
}

// Host-only: toggles whether this room's captions/chat get saved at all,
// from this point on — a past segment already written isn't retroactively
// deleted (the host can still end the call and delete it entirely, or wait
// for the 30-day retention job).
async function handleSetSaveTranscript(io, socket, payload) {
  // The real host only, not canManage's host-or-cohost — a privacy setting
  // this consequential (what gets kept vs. discarded for everyone in the
  // call) shouldn't be delegable the way muting or lobby admission is.
  if (!socket.data.isHost || !socket.data.roomId) return;
  const saveTranscript = !!payload?.saveTranscript;
  const roomId = socket.data.roomId;
  await pool.query("UPDATE rooms SET save_transcript = $1 WHERE id = $2", [saveTranscript, roomId]);
  saveTranscriptByRoom.set(roomId, saveTranscript);
  io.to(`room:${roomId}`).emit("save_transcript_mode", { saveTranscript });
}

// Every LiveKit participant under a given person, across however many tabs
// they have open — identities are "<userId>" or "<userId>:<tabId>".
async function livekitIdentitiesFor(livekitRoomName, userId) {
  let participants;
  try {
    participants = await roomService.listParticipants(livekitRoomName);
  } catch {
    return [];
  }
  return participants
    .map((p) => p.identity)
    .filter((identity) => identity === userId || identity.startsWith(`${userId}:`));
}

// Host/co-host: server-side mutes someone's microphone (they can unmute
// themselves again — this isn't a permanent block, just like every other
// video app's "mute" button for someone else).
async function handleMuteParticipant(io, socket, payload) {
  if (!canManage(socket) || !socket.data.roomId) return;
  const targetUserId = payload?.userId;
  if (!targetUserId || targetUserId === socket.data.userId) return;

  const room = await getRoom(socket.data.roomId);
  if (!room || targetUserId === room.host_id) return; // a co-host can't mute the real host

  let participants;
  try {
    participants = await roomService.listParticipants(room.livekit_room);
  } catch {
    return;
  }
  const targets = participants.filter(
    (p) => p.identity === targetUserId || p.identity.startsWith(`${targetUserId}:`)
  );
  for (const participant of targets) {
    const micTrack = participant.tracks.find((t) => t.source === TrackSource.MICROPHONE);
    if (micTrack) {
      await roomService.mutePublishedTrack(room.livekit_room, participant.identity, micTrack.sid, true).catch(() => {});
    }
  }
  io.to(`room:${socket.data.roomId}`).emit("participant_muted", {
    userId: targetUserId,
    actorName: socket.data.displayName,
  });
}

// Host/co-host: removes someone from the call entirely (every tab they have
// open) — distinct from mute, and from end_call which closes it for everyone.
async function handleRemoveParticipant(io, socket, payload) {
  if (!canManage(socket) || !socket.data.roomId) return;
  const targetUserId = payload?.userId;
  if (!targetUserId || targetUserId === socket.data.userId) return;

  const roomId = socket.data.roomId;
  const room = await getRoom(roomId);
  if (!room || targetUserId === room.host_id) return; // a co-host can't remove the real host

  // Mark the removal and close the connection count synchronously here,
  // rather than relying on the disconnect handler's race-prone cleanup —
  // this also makes sure a removed person is refused a media token even if
  // they try again before their socket actually disconnects.
  await markRemoved(roomId, targetUserId);
  activeConnections.delete(connectionKey(roomId, targetUserId));
  mediaJoinedByRoom.get(roomId)?.delete(targetUserId);

  for (const identity of await livekitIdentitiesFor(room.livekit_room, targetUserId)) {
    await roomService.removeParticipant(room.livekit_room, identity).catch(() => {});
  }

  const targets = (await io.in(`room:${roomId}`).fetchSockets()).filter((s) => s.data.userId === targetUserId);
  for (const target of targets) {
    target.emit("removed_from_call");
    target.disconnect(true);
  }
  io.to(`room:${roomId}`).emit("presence", await getPresence(roomId));
  io.to(`host:${roomId}`).emit("removed_list", await getRemovedParticipants(roomId));
}

// Host/co-host: lets someone they removed earlier back into the call.
async function handleClearRemoval(io, socket, payload) {
  if (!canManage(socket) || !socket.data.roomId) return;
  const targetUserId = payload?.userId;
  if (!targetUserId) return;
  const roomId = socket.data.roomId;

  await clearRemoval(roomId, targetUserId);
  io.to(`host:${roomId}`).emit("removed_list", await getRemovedParticipants(roomId));
}

// Host/co-host: clears every raised hand in the call at once.
function handleLowerAllHands(io, socket) {
  if (!canManage(socket) || !socket.data.roomId) return;
  raisedHandsByRoom.delete(socket.data.roomId);
  io.to(`room:${socket.data.roomId}`).emit("hand_state", []);
}

// Host-only: promotes/demotes a co-host — someone who can admit, mute,
// remove, lower hands and toggle admission, but can't end the call for
// everyone (that stays with the actual host).
async function handleSetCohost(io, socket, payload, grant) {
  if (!socket.data.isHost || !socket.data.roomId) return;
  const targetUserId = payload?.userId;
  if (!targetUserId || targetUserId === socket.data.userId) return;

  const roomId = socket.data.roomId;
  await pool.query(
    "UPDATE room_participants SET role = $1 WHERE room_id = $2 AND user_id = $3 AND left_at IS NULL",
    [grant ? "cohost" : "guest", roomId, targetUserId]
  );

  const targets = (await io.in(`room:${roomId}`).fetchSockets()).filter((s) => s.data.userId === targetUserId);
  for (const target of targets) {
    target.data.isCohost = grant;
    target.emit("role_changed", { isCohost: grant });
    if (grant) {
      target.join(`host:${roomId}`);
      for (const [userId, info] of pendingLobbyRequests.get(roomId) ?? []) {
        target.emit("lobby_request", { userId, displayName: info.displayName });
      }
    } else {
      target.leave(`host:${roomId}`);
    }
  }
  io.to(`room:${roomId}`).emit("presence", await getPresence(roomId));
}

// Anyone admitted can send a reaction — ephemeral, broadcast-and-forget,
// same as raise/lower hand.
function handleReaction(io, socket, payload) {
  const roomId = socket.data.roomId;
  if (!roomId) return;
  const emoji = ALLOWED_REACTION_EMOJIS.has(payload?.emoji) ? payload.emoji : null;
  if (!emoji) return;
  io.to(`room:${roomId}`).emit("reaction", { userId: socket.data.userId, displayName: socket.data.displayName, emoji });
}

export function registerSockets(io) {
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("missing token"));
    try {
      const decoded = await verifyJwt(token);
      socket.data.userId = decoded.sub;
      // decoded.displayName comes from the login token, which goes stale
      // the moment someone renames themselves in Account — the current
      // name is what chat, raised hands, lobby requests, etc. should show.
      const { rows } = await pool.query("SELECT display_name FROM users WHERE id = $1", [decoded.sub]);
      socket.data.displayName = rows[0]?.display_name ?? decoded.displayName;
      next();
    } catch {
      next(new Error("invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    // Every authenticated socket gets a personal room, regardless of
    // whether it ever joins a call — this is how a REST route (e.g.
    // creating a room with invites) can push a live notification.
    socket.join(`user:${socket.data.userId}`);

    socket.on("join_room", safe((payload) => handleJoinRoom(io, socket, payload)));
    socket.on("media_joined", safe(() => handleMediaJoined(io, socket)));
    socket.on("admit", safe((payload) => handleAdmitOrDeny(io, socket, payload, true)));
    socket.on("deny", safe((payload) => handleAdmitOrDeny(io, socket, payload, false)));
    socket.on("chat_message", safe((payload) => handleMessage(io, socket, payload, "chat")));
    socket.on("typed_speech", safe((payload) => handleMessage(io, socket, payload, "typed_speech")));
    socket.on("raise_hand", safe(() => handleHand(io, socket, true)));
    socket.on("lower_hand", safe(() => handleHand(io, socket, false)));
    socket.on("lower_all_hands", safe(() => handleLowerAllHands(io, socket)));
    socket.on("reaction", safe((payload) => handleReaction(io, socket, payload)));
    socket.on("end_call", safe(() => handleEndCall(io, socket)));
    socket.on("set_admission_mode", safe((payload) => handleSetAdmissionMode(io, socket, payload)));
    socket.on("mute_participant", safe((payload) => handleMuteParticipant(io, socket, payload)));
    socket.on("remove_participant", safe((payload) => handleRemoveParticipant(io, socket, payload)));
    socket.on("clear_removal", safe((payload) => handleClearRemoval(io, socket, payload)));
    socket.on("make_cohost", safe((payload) => handleSetCohost(io, socket, payload, true)));
    socket.on("revoke_cohost", safe((payload) => handleSetCohost(io, socket, payload, false)));
    socket.on("set_language", safe((payload) => handleSetLanguage(socket, payload)));
    socket.on("set_save_transcript", safe((payload) => handleSetSaveTranscript(io, socket, payload)));
    socket.on("disconnect", safe(() => handleDisconnect(io, socket)));
  });
}

// livekit_room -> app room id. A room's livekit_room is set once at
// creation and never changes, so this is safe to cache for the process'
// lifetime — it just saves a query on every caption event.
const livekitRoomIdCache = new Map();

async function appRoomIdFor(livekitRoom) {
  if (livekitRoomIdCache.has(livekitRoom)) return livekitRoomIdCache.get(livekitRoom);
  const { rows } = await pool.query("SELECT id FROM rooms WHERE livekit_room = $1", [livekitRoom]);
  const roomId = rows[0]?.id ?? null;
  if (roomId) livekitRoomIdCache.set(livekitRoom, roomId);
  return roomId;
}

// One Redis channel for every room, not "captions:<roomId>" — the captions
// service (captions/agent.py) only knows the LiveKit room name, not this
// app's own room id, so each message carries its own livekitRoom and this
// looks the app room id up itself.
export function subscribeToCaptions(io, subClient) {
  subClient.subscribe("captions", (err) => {
    if (err) console.error("[captions] failed to subscribe to Redis channel:", err.message);
  });

  subClient.on("message", (channel, raw) => {
    if (channel !== "captions") return;
    handleCaptionMessage(io, raw).catch((err) => console.error("[captions] failed to handle message:", err));
  });
}

async function handleCaptionMessage(io, raw) {
  const payload = JSON.parse(raw);
  const { livekitRoom, speakerId, segmentId, text, isFinal, lang, startMs, endMs, engine } = payload;
  if (!livekitRoom || !speakerId || !segmentId || typeof text !== "string") return;

  const roomId = await appRoomIdFor(livekitRoom);
  if (!roomId) return; // unknown room — e.g. a stale agent process for a room that's since been deleted

  io.to(`room:${roomId}`).emit("caption", { speakerId, segmentId, text, isFinal: !!isFinal, lang: lang ?? "en" });

  // Only final text is kept — drafts are purely a live-UI thing, replaced in
  // place client-side by the final text under the same segmentId. Also
  // gated on the host's save-transcript toggle, same as handleMessage.
  if (isFinal && (await saveTranscriptEnabled(roomId))) {
    await pool.query(
      `INSERT INTO caption_segments (room_id, speaker_id, segment_id, text, lang, start_ms, end_ms, engine)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [roomId, speakerId, segmentId, text, lang ?? "en", startMs ?? 0, endMs ?? 0, engine ?? "unknown"]
    );
  }
}
