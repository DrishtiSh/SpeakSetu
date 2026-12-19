import { pool } from "../db/pool.js";

// Guest accounts (joined without registering) that never actually made it
// into a call are dead weight — clean up ones old enough that nobody's
// coming back to them. Deliberately narrow: a guest who *did* join
// something keeps their row, since messages, captions and room_participants
// all reference it and other participants' call history shouldn't vanish
// along with them.
const GUEST_RETENTION_DAYS = 30;

export async function cleanupOldGuestAccounts() {
  const { rowCount } = await pool.query(
    `DELETE FROM users
     WHERE is_guest = true
       AND created_at < now() - interval '${GUEST_RETENTION_DAYS} days'
       AND NOT EXISTS (SELECT 1 FROM room_participants WHERE room_participants.user_id = users.id)
       AND NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.host_id = users.id)
       AND NOT EXISTS (SELECT 1 FROM room_invites WHERE room_invites.user_id = users.id OR room_invites.invited_by = users.id)
       AND NOT EXISTS (SELECT 1 FROM messages WHERE messages.user_id = users.id)
       AND NOT EXISTS (SELECT 1 FROM caption_segments WHERE caption_segments.speaker_id = users.id)`
  );
  if (rowCount > 0) console.log(`[cleanupGuests] removed ${rowCount} abandoned guest account(s)`);
  return rowCount;
}
