-- Lets a host invite someone by email even if they have no SpeakSetu
-- account yet. Kept separate from room_invites (which is "invite this
-- known user_id") rather than making that table's user_id nullable — the
-- two cases behave differently downstream (one skips the lobby by user id,
-- this one by matching email at join time).
CREATE TABLE IF NOT EXISTS room_email_invites (
  room_id    UUID NOT NULL REFERENCES rooms(id),
  email      TEXT NOT NULL,
  invited_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, email)
);

CREATE INDEX IF NOT EXISTS idx_room_email_invites_email ON room_email_invites(email);
