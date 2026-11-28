-- EdgeWrath initial schema (PRD §4.5).
-- Gold can never go negative: the CHECK backs up the conditional UPDATEs used for purchases.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  discord_id TEXT UNIQUE,
  dev_name TEXT UNIQUE,
  display_name TEXT NOT NULL,
  avatar TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);

CREATE TABLE wallet (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  -- JSON object: material id -> count (gems, dragonscale, ...)
  materials TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 4),
  name TEXT NOT NULL,
  class TEXT NOT NULL,
  trait TEXT NOT NULL,
  appearance TEXT NOT NULL DEFAULT '{}',
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  skills TEXT NOT NULL DEFAULT '[]',
  -- JSON: { armor: stashId | null, sets: [[stashId | null, stashId | null] x4] }
  loadout TEXT NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, slot)
);

CREATE TABLE stash_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('item', 'armor')),
  base TEXT NOT NULL,
  tier INTEGER NOT NULL CHECK (tier BETWEEN 0 AND 3),
  price_paid INTEGER NOT NULL DEFAULT 0,
  gems TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX stash_account ON stash_items(account_id);

CREATE TABLE shop_rotation (
  day INTEGER PRIMARY KEY,
  entries TEXT NOT NULL
);

CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  mode TEXT NOT NULL,
  reason TEXT NOT NULL,
  winner_slot INTEGER NOT NULL,
  p0_account TEXT,
  p1_account TEXT,
  p0_character TEXT,
  p1_character TEXT,
  stats TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

-- One row per (match, account): makes reward payouts idempotent.
CREATE TABLE match_rewards (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  character_id TEXT NOT NULL,
  gold INTEGER NOT NULL,
  xp INTEGER NOT NULL,
  PRIMARY KEY (match_id, account_id)
);

CREATE TABLE horde_runs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  character_id TEXT NOT NULL,
  wave INTEGER NOT NULL,
  rewards TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE ratings (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  rating REAL NOT NULL DEFAULT 1500,
  rd REAL NOT NULL DEFAULT 350,
  volatility REAL NOT NULL DEFAULT 0.06,
  class_stats TEXT NOT NULL DEFAULT '{}'
);
