-- Captioned Video Calls: core schema (6 tables, per architecture doc).
-- Applied automatically by postgres' docker-entrypoint-initdb.d on first container start,
-- or manually with: psql "$DATABASE_URL" -f src/db/schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for gen_random_uuid()

CREATE TABLE users (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email            TEXT UNIQUE NOT NULL,
  password_hash    TEXT NOT NULL,
  display_name     TEXT NOT NULL,
  spoken_language  TEXT NOT NULL DEFAULT 'en', -- 'en' | 'hi'
  caption_settings JSONB NOT NULL DEFAULT '{}', -- text size, contrast, placement
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rooms (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id            UUID NOT NULL REFERENCES users(id),
  title              TEXT NOT NULL,
  livekit_room       TEXT UNIQUE NOT NULL,
  status             TEXT NOT NULL DEFAULT 'waiting', -- 'waiting' | 'live' | 'ended'
  scheduled_for      TIMESTAMPTZ, -- null means "start now"
  require_admission  BOOLEAN NOT NULL DEFAULT true, -- false: guests skip the lobby
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at           TIMESTAMPTZ
);

CREATE TABLE room_participants (
  room_id         UUID NOT NULL REFERENCES rooms(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  role            TEXT NOT NULL DEFAULT 'guest', -- 'host' | 'guest'
  spoken_language TEXT NOT NULL DEFAULT 'en',
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at         TIMESTAMPTZ,
  PRIMARY KEY (room_id, user_id, joined_at)
);

CREATE TABLE room_invites (
  room_id    UUID NOT NULL REFERENCES rooms(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  invited_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE caption_segments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id     UUID NOT NULL REFERENCES rooms(id),
  speaker_id  UUID NOT NULL REFERENCES users(id),
  segment_id  TEXT NOT NULL, -- groups draft + final revisions of one phrase
  text        TEXT NOT NULL,
  lang        TEXT NOT NULL, -- 'en' | 'hi'
  start_ms    BIGINT NOT NULL,
  end_ms      BIGINT NOT NULL,
  engine      TEXT NOT NULL, -- 'faster_whisper' | 'sarvam'
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    UUID NOT NULL REFERENCES rooms(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL, -- 'chat' | 'typed_speech'
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE summaries (
  room_id      UUID PRIMARY KEY REFERENCES rooms(id),
  summary      TEXT NOT NULL,
  action_items JSONB NOT NULL DEFAULT '[]',
  model        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_room_participants_room ON room_participants(room_id);
CREATE INDEX idx_room_invites_user ON room_invites(user_id);
CREATE INDEX idx_caption_segments_room ON caption_segments(room_id, start_ms);
CREATE INDEX idx_messages_room ON messages(room_id, created_at);
