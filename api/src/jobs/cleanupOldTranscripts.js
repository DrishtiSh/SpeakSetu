import { pool } from "../db/pool.js";

// Privacy: a call's saved captions, chat/typed-speech and AI summary don't
// stick around forever — 30 days after the call ends, they're purged, even
// if the host left save-transcript on for the whole call. The room row
// itself (title, who hosted it, when) is left alone; that's lightweight
// call history, not the sensitive content this is about.
const TRANSCRIPT_RETENTION_DAYS = 30;

export async function cleanupOldTranscripts() {
  // transcript_purged_at IS NULL keeps this scan bounded to rooms that
  // *recently* crossed the 30-day mark, not every ended room this server
  // has ever hosted — without it, the DELETEs below would still only
  // affect 0 rows for a room already purged, but the SELECT itself would
  // keep re-matching every old room, forever, on every single run.
  //
  // A normal call sets ended_at when it ends (handleEndCall, or the
  // webhook fallback in routes/webhooks.js); the first branch below covers
  // that. But if both of those miss — a crashed server, a webhook that
  // never arrived — a room can stay status='live' with ended_at still
  // NULL forever, keeping its transcript past retention indefinitely. The
  // second branch catches that: a room stuck 'live' for 30+ days (judged
  // by created_at, since there's no end time to measure from) is treated
  // as abandoned and purged the same way.
  const { rows } = await pool.query(
    `SELECT id FROM rooms
     WHERE transcript_purged_at IS NULL
       AND (
         (ended_at IS NOT NULL AND ended_at < now() - interval '${TRANSCRIPT_RETENTION_DAYS} days')
         OR (status = 'live' AND ended_at IS NULL AND created_at < now() - interval '${TRANSCRIPT_RETENTION_DAYS} days')
       )`
  );
  if (rows.length === 0) return 0;
  const roomIds = rows.map((r) => r.id);

  const { rowCount: captionRows } = await pool.query(
    "DELETE FROM caption_segments WHERE room_id = ANY($1::uuid[])",
    [roomIds]
  );
  const { rowCount: messageRows } = await pool.query(
    "DELETE FROM messages WHERE room_id = ANY($1::uuid[])",
    [roomIds]
  );
  const { rowCount: summaryRows } = await pool.query(
    "DELETE FROM summaries WHERE room_id = ANY($1::uuid[])",
    [roomIds]
  );
  await pool.query("UPDATE rooms SET transcript_purged_at = now() WHERE id = ANY($1::uuid[])", [roomIds]);

  const total = captionRows + messageRows + summaryRows;
  console.log(
    `[cleanupTranscripts] purged ${captionRows} caption segment(s), ${messageRows} message(s), ` +
      `${summaryRows} summary row(s) across ${roomIds.length} room(s) older than ${TRANSCRIPT_RETENTION_DAYS} days`
  );
  return total;
}
