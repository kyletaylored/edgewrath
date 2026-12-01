-- Username + password sign-in (no email needed), Google sign-in, roles, and in-game reports.
-- Kinds now also include 'password' and 'google'. A guest that signs up keeps its id, so its progress stays.

ALTER TABLE accounts ADD COLUMN username TEXT;          -- lowercase, [a-z0-9_-]{3,20}; display_name keeps the case
ALTER TABLE accounts ADD COLUMN password_hash TEXT;     -- pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>
ALTER TABLE accounts ADD COLUMN google_sub TEXT;
ALTER TABLE accounts ADD COLUMN email TEXT;             -- only set from a verified Google email for now
ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'dev', 'admin'));

CREATE UNIQUE INDEX accounts_username ON accounts(username);
CREATE UNIQUE INDEX accounts_google_sub ON accounts(google_sub);
CREATE UNIQUE INDEX accounts_email ON accounts(email);

-- Failed sign-ins per username, for a short lockout after too many.
CREATE TABLE login_failures (
  username TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

-- In-game "Report a problem" submissions, each filed as a GitHub issue.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bug', 'feature', 'question')),
  role TEXT NOT NULL,
  title TEXT NOT NULL,
  issue_number INTEGER,
  issue_url TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX reports_account ON reports(account_id, created_at);
