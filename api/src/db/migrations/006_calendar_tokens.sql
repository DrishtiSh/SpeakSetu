-- Calendar auto-add: a host can grant SpeakSetu calendar access on top of
-- (or instead of) using a provider for login — these tokens live on the
-- same oauth_identities row either way, just nullable until granted.
ALTER TABLE oauth_identities ADD COLUMN IF NOT EXISTS calendar_access_token TEXT;
ALTER TABLE oauth_identities ADD COLUMN IF NOT EXISTS calendar_refresh_token TEXT;
ALTER TABLE oauth_identities ADD COLUMN IF NOT EXISTS calendar_token_expires_at TIMESTAMPTZ;
