import crypto from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { shouldSkipRateLimits } from "../lib/rateLimits.js";
import { AccessToken } from "livekit-server-sdk";

import { pool } from "../db/pool.js";
import { requireAuth } from "../auth.js";
import { isUuid, isEmail } from "../lib/validate.js";
import { getIo } from "../io.js";
import { sendMail } from "../mailer.js";
import { refreshAccessToken, createCalendarEvent } from "../oauth/providers.js";
import { encryptToken, decryptToken } from "../lib/crypto.js";
import { frontendOrigin } from "../lib/env.js";

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

// Formats a scheduled time for the plain-text invite email. The server has
// no idea what time zone the recipient is in, so this states UTC
// explicitly rather than silently using the server's own local time zone
// (what toLocaleString() would do) — which on a self-hosted deployment is
// whatever zone the host machine happens to be set to, not the invitee's.
function formatInviteTime(iso) {
  return `${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso))} UTC`;
}

// If the host has connected a calendar (Account page), this call also
// becomes a real event with the invitees as attendees — the provider sends
// its own calendar invite/ICS, which the caller uses to skip sending a
// second, duplicate invite email for the same people (see POST / below).
// A host can have at most one calendar connected at a time in practice
// (the UI offers one "Connect" action per provider), so the first row with
// calendar tokens is the one to use. Returns whether an event was actually
// created — never throws past the caller, which treats any failure here as
// "fall back to emailing them instead."
async function createCalendarEventForRoom(hostId, room, attendeeEmails, joinUrl) {
  if (attendeeEmails.length === 0) return false;

  const { rows } = await pool.query(
    `SELECT provider, calendar_access_token, calendar_refresh_token, calendar_token_expires_at
     FROM oauth_identities WHERE user_id = $1 AND calendar_refresh_token IS NOT NULL LIMIT 1`,
    [hostId]
  );
  const identity = rows[0];
  if (!identity) return false;

  let accessToken = identity.calendar_access_token ? decryptToken(identity.calendar_access_token) : null;
  const refreshToken = decryptToken(identity.calendar_refresh_token);
  const expiresAt = identity.calendar_token_expires_at ? new Date(identity.calendar_token_expires_at) : null;
  if (!accessToken || !expiresAt || expiresAt.getTime() < Date.now() + 60_000) {
    const refreshed = await refreshAccessToken(identity.provider, refreshToken);
    accessToken = refreshed.accessToken;
    await pool.query(
      `UPDATE oauth_identities SET calendar_access_token = $1, calendar_refresh_token = $2, calendar_token_expires_at = $3
       WHERE user_id = $4 AND provider = $5`,
      [encryptToken(accessToken), encryptToken(refreshed.refreshToken), new Date(Date.now() + refreshed.expiresIn * 1000), hostId, identity.provider]
    );
  }

  const startISO = (room.scheduled_for ? new Date(room.scheduled_for) : new Date()).toISOString();
  const endISO = new Date(new Date(startISO).getTime() + 60 * 60 * 1000).toISOString(); // default 1h duration

  await createCalendarEvent(identity.provider, accessToken, {
    summary: room.title,
    description: `Join on SpeakSetu: ${joinUrl}`,
    startISO,
    endISO,
    attendees: attendeeEmails,
  });
  return true;
}

// Caps how many bare-email invites one request can create — the route is
// already behind requireAuth, so this is a mild backstop against someone
// using the invite box to mail-bomb a long list, not the main defense.
const MAX_INVITE_EMAILS = 20;

// Creating a call sends real email (and, with a calendar connected, a real
// calendar invite) to everyone invited — without a per-account limit,
// repeatedly creating calls with new invite lists would be an easy way to
// use this server to spam arbitrary addresses.
const createRoomLimiter = rateLimit({
  skip: shouldSkipRateLimits,
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: "rate_limited_1h" },
});

// Every :id below is a room id — reject non-UUID-shaped ones up front so a
// mistyped link (e.g. /rooms/abc/lobby) gets a clean 404 instead of an
// "invalid input syntax for type uuid" error reaching Postgres.
roomsRouter.param("id", (req, res, next, id) => {
  if (!isUuid(id)) return res.status(404).json({ error: "room_not_found" });
  next();
});

// POST /api/rooms -> { title, scheduledFor?, requireAdmission?, participantIds?, inviteEmails? } => room
roomsRouter.post("/", createRoomLimiter, async (req, res) => {
  const { title, scheduledFor, requireAdmission, saveTranscript, participantIds, inviteEmails } = req.body ?? {};
  if (!title || typeof title !== "string" || !title.trim()) {
    return res.status(400).json({ error: "call_name_required" });
  }
  if (title.trim().length > 200) {
    return res.status(400).json({ error: "call_name_required" });
  }
  if (scheduledFor != null) {
    const when = Date.parse(scheduledFor);
    if (Number.isNaN(when)) return res.status(400).json({ error: "invalid_date" });
    if (when < Date.now() - 60_000) return res.status(400).json({ error: "date_in_past" });
  }
  // A guest identity is throwaway and disposable — letting one mail
  // arbitrary addresses would make this server an easy spam relay for
  // anyone willing to join as a guest first. Inviting an existing account
  // by id is unaffected (bounded by needing a real, searchable user id).
  if (req.user.isGuest && Array.isArray(inviteEmails) && inviteEmails.length > 0) {
    return res.status(403).json({ error: "guests_cannot_invite_by_email" });
  }

  const livekitRoom = `room-${crypto.randomUUID()}`;
  const { rows } = await pool.query(
    `INSERT INTO rooms (host_id, title, livekit_room, scheduled_for, require_admission, save_transcript)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, title, status, scheduled_for, require_admission, save_transcript`,
    [req.user.id, title.trim(), livekitRoom, scheduledFor ?? null, requireAdmission ?? true, saveTranscript ?? true]
  );
  const room = rows[0];

  // Collects everyone who ends up invited this request — by resolved
  // account (gets the real-time in-app push too) or by bare email (gets
  // only the email, since there's no account to push to yet).
  const invitedUserIds = new Set();
  const bareEmailInvites = [];

  if (Array.isArray(participantIds) && participantIds.length > 0) {
    // SELECT ... FROM users WHERE id = ANY(...) both validates the ids are
    // real users and drops any bogus ones; excludes the host just in case.
    const { rows: invited } = await pool.query(
      `INSERT INTO room_invites (room_id, user_id, invited_by)
       SELECT $1, u.id, $2 FROM users u WHERE u.id = ANY($3::uuid[]) AND u.id != $2
       ON CONFLICT DO NOTHING
       RETURNING user_id`,
      [room.id, req.user.id, participantIds]
    );
    for (const { user_id: inviteeId } of invited) invitedUserIds.add(inviteeId);
  }

  if (Array.isArray(inviteEmails) && inviteEmails.length > 0) {
    const cleaned = [
      ...new Set(
        inviteEmails
          .filter((e) => typeof e === "string")
          .map((e) => e.trim().toLowerCase())
          .filter((e) => isEmail(e) && e !== req.user.email)
      ),
    ].slice(0, MAX_INVITE_EMAILS);

    if (cleaned.length > 0) {
      // A typed email that already belongs to a SpeakSetu account is
      // treated exactly like a name-picked invite (room_invites, in-app
      // push) rather than the bare-email path below — the account already
      // exists, so there's a user_id to invite properly.
      const { rows: matchedUsers } = await pool.query(
        "SELECT id, email FROM users WHERE email = ANY($1::text[]) AND is_guest = false AND id != $2",
        [cleaned, req.user.id]
      );
      if (matchedUsers.length > 0) {
        const { rows: invited } = await pool.query(
          `INSERT INTO room_invites (room_id, user_id, invited_by)
           SELECT $1, u.id, $2 FROM users u WHERE u.id = ANY($3::uuid[])
           ON CONFLICT DO NOTHING
           RETURNING user_id`,
          [room.id, req.user.id, matchedUsers.map((u) => u.id)]
        );
        for (const { user_id: inviteeId } of invited) invitedUserIds.add(inviteeId);
      }

      const matchedEmails = new Set(matchedUsers.map((u) => u.email));
      const unmatched = cleaned.filter((e) => !matchedEmails.has(e));
      if (unmatched.length > 0) {
        await pool.query(
          `INSERT INTO room_email_invites (room_id, email, invited_by)
           SELECT $1, e, $2 FROM unnest($3::text[]) AS e
           ON CONFLICT DO NOTHING`,
          [room.id, req.user.id, unmatched]
        );
        bareEmailInvites.push(...unmatched);
      }
    }
  }

  if (invitedUserIds.size > 0 || bareEmailInvites.length > 0) {
    // req.user.displayName comes from the login token, which goes stale
    // after a rename — read the host's current name instead.
    const { rows: hostRows } = await pool.query("SELECT display_name FROM users WHERE id = $1", [req.user.id]);
    const hostDisplayName = hostRows[0]?.display_name ?? req.user.displayName;
    const joinUrl = `${frontendOrigin()}/rooms/${room.id}/lobby`;
    const whenLine = room.scheduled_for ? `\n\nScheduled for ${formatInviteTime(room.scheduled_for)}.` : "";
    const mailBody = (name) =>
      `Hi${name ? ` ${name}` : ""},\n\n${hostDisplayName} invited you to join "${room.title}" on SpeakSetu.\n\nJoin here: ${joinUrl}${whenLine}`;
    const mailSubject = `${hostDisplayName} invited you to "${room.title}"`;

    const attendeeEmails = [...bareEmailInvites];
    let invitedUsers = [];
    if (invitedUserIds.size > 0) {
      // Real-time "you've been invited" — every connected socket joins a
      // per-user room (sockets/index.js), so a REST route can reach them too.
      const io = getIo();
      const { rows } = await pool.query("SELECT id, email, display_name FROM users WHERE id = ANY($1::uuid[])", [
        [...invitedUserIds],
      ]);
      invitedUsers = rows;
      attendeeEmails.push(...rows.map((u) => u.email));
      for (const u of invitedUsers) {
        if (io) {
          io.to(`user:${u.id}`).emit("invited", {
            roomId: room.id,
            title: room.title,
            hostDisplayName,
            scheduledFor: room.scheduled_for,
          });
        }
      }
    }

    // If the host has a calendar connected, try putting this on it first —
    // best-effort, since a provider hiccup here should never affect the
    // room that already exists.
    let calendarNotified = false;
    try {
      calendarNotified = await createCalendarEventForRoom(req.user.id, room, attendeeEmails, joinUrl);
    } catch (err) {
      console.error("[rooms] calendar event creation failed:", err.message);
    }

    // Google/Microsoft send their own invite (and ICS) to every attendee
    // once that event exists — skip our own email for them so nobody gets
    // invited twice. Only falls back to emailing everyone when the
    // calendar attempt didn't happen or failed.
    if (!calendarNotified) {
      const sends = [
        ...bareEmailInvites.map((email) => sendMail({ to: email, subject: mailSubject, text: mailBody() })),
        ...invitedUsers.map((u) => sendMail({ to: u.email, subject: mailSubject, text: mailBody(u.display_name) })),
      ];
      const results = await Promise.allSettled(sends);
      for (const r of results) {
        if (r.status === "rejected") console.error("[rooms] invite email failed:", r.reason);
      }
    }
  }

  res.status(201).json(room);
});

// GET /api/rooms -> rooms I host, am invited to (by id or, having since
// registered with a *verified* matching email, by a bare email invite), or
// have joined before
roomsRouter.get("/", async (req, res) => {
  // Our own sign-up never verifies emails, so anyone could otherwise
  // register with an address that isn't theirs and see every call invited
  // to it. Passing NULL in place of the email when it isn't verified makes
  // `rei.email = $2` never match (NULL is never equal to anything in SQL)
  // without having to branch the query itself.
  const { rows: meRows } = await pool.query("SELECT email_verified FROM users WHERE id = $1", [req.user.id]);
  const verifiedEmail = meRows[0]?.email_verified ? req.user.email : null;

  const { rows } = await pool.query(
    `SELECT r.id, r.title, r.status, r.scheduled_for, r.require_admission, r.created_at, r.ended_at,
            (r.host_id = $1) AS is_host, h.display_name AS host_display_name,
            EXISTS (
              SELECT 1 FROM room_invites ri WHERE ri.room_id = r.id AND ri.user_id = $1
              UNION
              SELECT 1 FROM room_email_invites rei WHERE rei.room_id = r.id AND rei.email = $2
            ) AS is_invited
     FROM rooms r
     JOIN users h ON h.id = r.host_id
     WHERE r.host_id = $1
        OR EXISTS (SELECT 1 FROM room_invites ri WHERE ri.room_id = r.id AND ri.user_id = $1)
        OR EXISTS (SELECT 1 FROM room_email_invites rei WHERE rei.room_id = r.id AND rei.email = $2)
        OR EXISTS (SELECT 1 FROM room_participants rp WHERE rp.room_id = r.id AND rp.user_id = $1)
     ORDER BY r.created_at DESC`,
    [req.user.id, verifiedEmail]
  );
  res.json(rows);
});

// GET /api/rooms/:id -> call details and status
roomsRouter.get("/:id", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, host_id, title, status, scheduled_for, require_admission, save_transcript, created_at, ended_at
     FROM rooms WHERE id = $1`,
    [req.params.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: "room_not_found" });
  res.json(rows[0]);
});

// PATCH /api/rooms/:id -> { title?, scheduledFor?, requireAdmission?, saveTranscript? }
// Host-only, and only before the call has actually started.
roomsRouter.patch("/:id", async (req, res) => {
  const { rows } = await pool.query("SELECT id, host_id, status FROM rooms WHERE id = $1", [req.params.id]);
  const room = rows[0];
  if (!room) return res.status(404).json({ error: "room_not_found" });
  if (room.host_id !== req.user.id) return res.status(403).json({ error: "not_host" });
  if (room.status !== "waiting") {
    return res.status(409).json({ error: "call_already_started" });
  }

  const { title, scheduledFor, requireAdmission, saveTranscript } = req.body ?? {};
  if (title != null && (typeof title !== "string" || !title.trim() || title.trim().length > 200)) {
    return res.status(400).json({ error: "call_name_required" });
  }
  if (scheduledFor !== undefined && scheduledFor !== null) {
    const when = Date.parse(scheduledFor);
    if (Number.isNaN(when)) return res.status(400).json({ error: "invalid_date" });
    if (when < Date.now() - 60_000) return res.status(400).json({ error: "date_in_past" });
  }

  const { rows: updated } = await pool.query(
    `UPDATE rooms SET
       title = COALESCE($2, title),
       scheduled_for = CASE WHEN $3 THEN $4 ELSE scheduled_for END,
       require_admission = COALESCE($5, require_admission),
       save_transcript = COALESCE($6, save_transcript)
     WHERE id = $1
     RETURNING id, title, status, scheduled_for, require_admission, save_transcript`,
    [req.params.id, title?.trim(), scheduledFor !== undefined, scheduledFor ?? null, requireAdmission, saveTranscript]
  );
  res.json(updated[0]);
});

// DELETE /api/rooms/:id -> cancel a call that hasn't started yet. Host-only.
// A live call can't be deleted here — use "End call" (Socket.IO's end_call),
// which also force-disconnects everyone's media.
roomsRouter.delete("/:id", async (req, res) => {
  const { rows } = await pool.query("SELECT id, host_id, status FROM rooms WHERE id = $1", [req.params.id]);
  const room = rows[0];
  if (!room) return res.status(404).json({ error: "room_not_found" });
  if (room.host_id !== req.user.id) return res.status(403).json({ error: "not_host" });
  if (room.status === "live") {
    return res.status(409).json({ error: "call_in_progress" });
  }
  if (room.status === "cancelled" || room.status === "ended") {
    return res.status(409).json({ error: "call_already_over" });
  }

  await pool.query("UPDATE rooms SET status = 'cancelled' WHERE id = $1", [req.params.id]);
  res.status(204).end();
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
  if (!room) return res.status(404).json({ error: "room_not_found" });
  if (room.status === "ended") return res.status(410).json({ error: "call_ended" });
  if (room.status === "cancelled") return res.status(410).json({ error: "call_cancelled" });

  const isHost = room.host_id === req.user.id;
  if (!isHost) {
    const { rowCount } = await pool.query(
      "SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL",
      [room.id, req.user.id]
    );
    if (rowCount === 0) return res.status(403).json({ error: "not_admitted" });
  }

  // tabId (one random id per browser tab, generated client-side) keeps each
  // tab's LiveKit media session distinct, so closing one tab doesn't knock
  // another tab for the same person off the call.
  const tabId = typeof req.body?.tabId === "string" ? req.body.tabId.slice(0, 64) : null;
  const identity = tabId ? `${req.user.id}:${tabId}` : req.user.id;

  // req.user.displayName comes from the login token, which goes stale the
  // moment someone renames themselves in Account — read the current name
  // from the database instead, so the video tile always matches it.
  const { rows: userRows } = await pool.query("SELECT display_name FROM users WHERE id = $1", [req.user.id]);
  const currentDisplayName = userRows[0]?.display_name ?? req.user.displayName;

  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity,
    name: currentDisplayName,
  });
  at.addGrant({ roomJoin: true, room: room.livekit_room, canPublish: true, canSubscribe: true });

  res.json({ token: await at.toJwt(), url: process.env.LIVEKIT_URL, roomId: room.id });
});

// People allowed to see a room's transcript/summary: the host, or anyone
// who was ever admitted into the call — not just those still connected
// (the call being over means left_at is set for everyone by now).
//
// Deliberately includes someone the host later removed: removal ends their
// *presence* in a live call, not their right to read what already happened
// while they were in it. Revisit this if that ever needs to change (e.g. a
// host wanting to retroactively revoke transcript access too).
async function canViewRoom(room, userId) {
  if (room.host_id === userId) return true;
  const { rowCount } = await pool.query(
    "SELECT 1 FROM room_participants WHERE room_id = $1 AND user_id = $2 LIMIT 1",
    [room.id, userId]
  );
  return rowCount > 0;
}

// ILIKE treats a searcher's own "%" or "_" as wildcards — escape them so a
// search for e.g. "50% done" only matches that literal text.
function escapeLike(text) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// GET /api/rooms/:id/transcript?q= -> captions + chat in time order, optional search
roomsRouter.get("/:id/transcript", async (req, res) => {
  const { rows } = await pool.query("SELECT id, host_id FROM rooms WHERE id = $1", [req.params.id]);
  const room = rows[0];
  if (!room) return res.status(404).json({ error: "room_not_found" });
  if (!(await canViewRoom(room, req.user.id))) return res.status(403).json({ error: "not_a_participant" });

  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
  const like = q ? `%${escapeLike(q)}%` : null;

  const { rows: messages } = await pool.query(
    `SELECT m.id, m.kind, m.user_id AS "speakerId", u.display_name AS "speakerName",
            m.text, NULL AS lang, m.created_at AS "at"
     FROM messages m JOIN users u ON u.id = m.user_id
     WHERE m.room_id = $1 AND ($2::text IS NULL OR m.text ILIKE $2 ESCAPE '\\')
     ORDER BY m.created_at ASC`,
    [room.id, like]
  );
  const { rows: captions } = await pool.query(
    `SELECT c.id, 'caption' AS kind, c.speaker_id AS "speakerId", u.display_name AS "speakerName",
            c.text, c.lang, c.created_at AS "at"
     FROM caption_segments c JOIN users u ON u.id = c.speaker_id
     WHERE c.room_id = $1 AND ($2::text IS NULL OR c.text ILIKE $2 ESCAPE '\\')
     ORDER BY c.created_at ASC`,
    [room.id, like]
  );

  const combined = [...messages, ...captions].sort((a, b) => new Date(a.at) - new Date(b.at));
  res.json(combined);
});

// GET /api/rooms/:id/summary -> the AI summary, generated once the call ends
roomsRouter.get("/:id/summary", async (req, res) => {
  const { rows } = await pool.query("SELECT id, host_id FROM rooms WHERE id = $1", [req.params.id]);
  const room = rows[0];
  if (!room) return res.status(404).json({ error: "room_not_found" });
  if (!(await canViewRoom(room, req.user.id))) return res.status(403).json({ error: "not_a_participant" });

  const { rows: summaryRows } = await pool.query(
    `SELECT summary, action_items AS "actionItems", model, created_at AS "createdAt"
     FROM summaries WHERE room_id = $1`,
    [room.id]
  );
  res.json(summaryRows[0] ?? null);
});
