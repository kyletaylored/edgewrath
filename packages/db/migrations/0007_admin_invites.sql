-- Admin page: when an account was last active, suspensions, and email invites.

ALTER TABLE accounts ADD COLUMN last_seen_at INTEGER;   -- refreshed at most hourly from session lookups
ALTER TABLE accounts ADD COLUMN suspended_at INTEGER;   -- set: can't sign in; sessions are removed on suspend

-- An admin invites an email address with a role. The link carries a token (only its hash is stored); following it
-- and creating or signing in to an account applies the role and confirms the email. Resending replaces the token.
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('player', 'dev', 'admin')),
  invited_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER,
  accepted_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  revoked_at INTEGER
);
CREATE INDEX invites_email ON invites(email);
