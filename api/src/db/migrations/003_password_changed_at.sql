-- Lets a password change or reset invalidate every other token already
-- issued for the account, without having to track each one individually.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
