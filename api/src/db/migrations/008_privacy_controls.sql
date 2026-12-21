-- Host-controlled privacy: whether this room's spoken captions and
-- chat/typed-speech get written to the database at all, vs. only relayed
-- live over the socket while the call is happening. Defaults to true
-- (today's existing behavior) so nothing changes for a room created before
-- this column existed.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS save_transcript BOOLEAN NOT NULL DEFAULT true;

-- Marks a room's caption_segments/messages/summaries as already purged by
-- the 30-day retention job (jobs/cleanupOldTranscripts.js), so that job's
-- daily scan only has to look at rooms that *recently* crossed the 30-day
-- mark, not re-scan every ended room this server has ever hosted.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS transcript_purged_at TIMESTAMPTZ;
