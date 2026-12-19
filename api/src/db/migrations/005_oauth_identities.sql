-- Links a Google/Microsoft account to a users row. users.password_hash
-- stays NOT NULL for an OAuth-only signup — it gets a random unusable
-- hash, the same trick POST /api/auth/guest already uses.
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider          TEXT NOT NULL,
  provider_user_id  TEXT NOT NULL,
  user_id           UUID NOT NULL REFERENCES users(id),
  email             TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_identities_user ON oauth_identities(user_id);
