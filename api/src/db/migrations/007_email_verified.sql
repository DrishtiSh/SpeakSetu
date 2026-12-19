-- Tracks whether the address on a users row is actually known to belong to
-- that person. Our own password sign-up never verifies this (anyone can
-- register as someone else's address), so it's only ever set true when a
-- provider vouches for it — currently a Google login with email_verified
-- true (Microsoft's "common" tenant has no equivalent signal; see
-- routes/auth.js's findOrCreateOauthUser). Gates two things: whether a
-- bare-email invite shows up on that address's dashboard (rooms.js), and
-- whether a fresh OAuth login is allowed to link to that row by email
-- instead of creating a separate one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;
