-- Baseline schema, written so it converges safely whether this runs against
-- a brand-new database or one already created by schema.sql's docker-initdb
-- path — every statement is idempotent. Future schema changes get their own
-- numbered file here instead of a one-off manual ALTER.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email            TEXT UNIQUE NOT NULL,
  password_hash    TEXT NOT NULL,
  display_name     TEXT NOT NULL,
  spoken_language  TEXT NOT NULL DEFAULT 'en',
  caption_settings JSONB NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rooms (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id            UUID NOT NULL REFERENCES users(id),
  title              TEXT NOT NULL,
  livekit_room       TEXT UNIQUE NOT NULL,
  status             TEXT NOT NULL DEFAULT 'waiting',
  scheduled_for      TIMESTAMPTZ,
  require_admission  BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at           TIMESTAMPTZ
);
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS require_admission BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS room_participants (
  room_id         UUID NOT NULL REFERENCES rooms(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  role            TEXT NOT NULL DEFAULT 'guest',
  spoken_language TEXT NOT NULL DEFAULT 'en',
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at         TIMESTAMPTZ,
  PRIMARY KEY (room_id, user_id, joined_at)
);

CREATE TABLE IF NOT EXISTS room_invites (
  room_id    UUID NOT NULL REFERENCES rooms(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  invited_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS caption_segments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     UUID NOT NULL REFERENCES rooms(id),
  speaker_id  UUID NOT NULL REFERENCES users(id),
  segment_id  TEXT NOT NULL,
  text        TEXT NOT NULL,
  lang        TEXT NOT NULL,
  start_ms    BIGINT NOT NULL,
  end_ms      BIGINT NOT NULL,
  engine      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    UUID NOT NULL REFERENCES rooms(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS summaries (
  room_id      UUID PRIMARY KEY REFERENCES rooms(id),
  summary      TEXT NOT NULL,
  action_items JSONB NOT NULL DEFAULT '[]',
  model        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_participants_room ON room_participants(room_id);
CREATE INDEX IF NOT EXISTS idx_room_invites_user ON room_invites(user_id);
CREATE INDEX IF NOT EXISTS idx_caption_segments_room ON caption_segments(room_id, start_ms);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, created_at);
