-- Guest accounts: full server-side progression without signing in (kept by a long-lived cookie).
ALTER TABLE accounts ADD COLUMN kind TEXT NOT NULL DEFAULT 'discord';
UPDATE accounts SET kind = 'dev' WHERE dev_name IS NOT NULL;
