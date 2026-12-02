import { accountById, hashPassword, parsePassword } from "./auth.js";
import { type AccountRow, GameError, hashToken, randomToken } from "./index.js";

/**
 * Email verification and password-reset tokens. A token goes out in a link and only its SHA-256 is stored, so the
 * table can't be used to sign in. Verified addresses live on accounts.email (unique); a reset needs one.
 */

export type EmailPurpose = "verify" | "reset";
export const VERIFY_TTL_MS = 24 * 3600 * 1000;
export const RESET_TTL_MS = 3600 * 1000;
/** Links of one purpose per account per hour, so the form can't be used to flood an inbox. */
export const EMAILS_PER_HOUR = 3;

export function parseEmail(raw: unknown): string {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new GameError(400, "That doesn't look like an email address.");
  return email;
}

async function issue(
  db: D1Database,
  accountId: string,
  purpose: EmailPurpose,
  email: string,
  now: number,
): Promise<string> {
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM email_tokens WHERE account_id = ? AND purpose = ? AND created_at > ?")
    .bind(accountId, purpose, now - 3600_000)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= EMAILS_PER_HOUR)
    throw new GameError(429, "We've sent a few emails already. Check your inbox, or try again in an hour.");
  const token = randomToken();
  await db
    .prepare(
      "INSERT INTO email_tokens (token_hash, account_id, purpose, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      await hashToken(token),
      accountId,
      purpose,
      email,
      now,
      now + (purpose === "verify" ? VERIFY_TTL_MS : RESET_TTL_MS),
    )
    .run();
  return token;
}

/** Start adding an email: returns the address and the token for its verification link. */
export async function startEmailVerify(
  db: D1Database,
  account: AccountRow,
  raw: unknown,
  now = Date.now(),
): Promise<{ email: string; token: string }> {
  const email = parseEmail(raw);
  if (email === account.email) throw new GameError(409, "That's already your email.");
  const owner = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>();
  if (owner) throw new GameError(409, "That email is already on another account.");
  return { email, token: await issue(db, account.id, "verify", email, now) };
}

/** The pending (unverified) address, if a verification link is still live. */
export async function pendingEmail(db: D1Database, accountId: string, now = Date.now()): Promise<string | null> {
  const row = await db
    .prepare(
      "SELECT email FROM email_tokens WHERE account_id = ? AND purpose = 'verify' AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(accountId, now)
    .first<{ email: string }>();
  return row?.email ?? null;
}

async function consume(db: D1Database, token: unknown, purpose: EmailPurpose, now: number) {
  if (typeof token !== "string" || !token) return null;
  const hash = await hashToken(token);
  const row = await db
    .prepare("SELECT account_id, email, expires_at FROM email_tokens WHERE token_hash = ? AND purpose = ?")
    .bind(hash, purpose)
    .first<{ account_id: string; email: string; expires_at: number }>();
  if (!row) return null;
  await db.prepare("DELETE FROM email_tokens WHERE token_hash = ?").bind(hash).run();
  return row.expires_at > now ? row : null;
}

/** Follow a verification link. Returns the account, or null when the link is used, expired or the address taken. */
export async function confirmEmail(db: D1Database, token: unknown, now = Date.now()): Promise<AccountRow | null> {
  const row = await consume(db, token, "verify", now);
  if (!row) return null;
  const owner = await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(row.email).first<{ id: string }>();
  if (owner && owner.id !== row.account_id) return null;
  await db.batch([
    db.prepare("UPDATE accounts SET email = ? WHERE id = ?").bind(row.email, row.account_id),
    db.prepare("DELETE FROM email_tokens WHERE account_id = ? AND purpose = 'verify'").bind(row.account_id),
  ]);
  return accountById(db, row.account_id);
}

export async function removeEmail(db: D1Database, account: AccountRow): Promise<void> {
  await db.batch([
    db.prepare("UPDATE accounts SET email = NULL WHERE id = ?").bind(account.id),
    db.prepare("DELETE FROM email_tokens WHERE account_id = ?").bind(account.id),
  ]);
}

/**
 * "Forgot password": the account (by username or verified email) and a reset token, or null when there's no account
 * with a verified email. The caller answers the same either way, so the form can't be used to find accounts.
 */
export async function startPasswordReset(
  db: D1Database,
  login: unknown,
  now = Date.now(),
): Promise<{ account: AccountRow; email: string; token: string } | null> {
  const key = typeof login === "string" ? login.trim().toLowerCase().slice(0, 254) : "";
  if (!key) throw new GameError(400, "Enter your username or email.");
  const account = await db
    .prepare("SELECT * FROM accounts WHERE (username = ? OR email = ?) AND email IS NOT NULL")
    .bind(key, key)
    .first<AccountRow>();
  if (!account?.email) return null;
  try {
    return { account, email: account.email, token: await issue(db, account.id, "reset", account.email, now) };
  } catch (e) {
    // Over the hourly limit: say nothing different, send nothing.
    if (e instanceof GameError && e.status === 429) return null;
    throw e;
  }
}

/**
 * Finish a reset: sets the new password, signs the account out everywhere and clears its lockout. An account without
 * a username (Google-only) needs one to sign in with a password, so it can be set here too.
 */
export async function finishPasswordReset(
  db: D1Database,
  token: unknown,
  password: unknown,
  now = Date.now(),
): Promise<AccountRow> {
  const pw = parsePassword(password);
  const row = await consume(db, token, "reset", now);
  if (!row) throw new GameError(400, "That reset link has expired or was already used. Ask for a new one.");
  const account = await accountById(db, row.account_id);
  if (!account || account.email !== row.email) throw new GameError(400, "That reset link is no longer valid.");
  await db.batch([
    db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").bind(await hashPassword(pw), account.id),
    db.prepare("DELETE FROM sessions WHERE account_id = ?").bind(account.id),
    db.prepare("DELETE FROM email_tokens WHERE account_id = ? AND purpose = 'reset'").bind(account.id),
    db.prepare("DELETE FROM login_failures WHERE username IN (?, ?)").bind(account.username ?? "", account.email ?? ""),
  ]);
  return (await accountById(db, account.id)) as AccountRow;
}

/** Display name shown to other players. */
export async function setDisplayName(db: D1Database, account: AccountRow, raw: unknown): Promise<void> {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!/^[\p{L}\p{N} _'-]{2,24}$/u.test(name))
    throw new GameError(400, "Names are 2 to 24 letters, numbers, spaces, ' - or _.");
  await db.prepare("UPDATE accounts SET display_name = ? WHERE id = ?").bind(name, account.id).run();
}
