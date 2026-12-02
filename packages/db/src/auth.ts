import { STARTING_GOLD } from "@edgewrath/content";
import { type AccountRow, GameError, newId } from "./index.js";

/**
 * Username + password and Google sign-in, roles, and the login throttle. Passwords are PBKDF2-SHA256 (Web Crypto,
 * which Workers cap at 100k iterations) with a random 16-byte salt.
 */

export type Role = "player" | "dev" | "admin";
export const SUSPENDED = "This account is suspended. Ask an admin if you think that's a mistake.";
export const ROLES: readonly Role[] = ["player", "dev", "admin"];

/**
 * A role from untrusted input, as the matching constant (never the input itself), so only these three values can
 * reach the database. `fallback` covers a missing value; anything else is a 400.
 */
export function parseRole(raw: unknown, fallback?: Role): Role {
  if ((raw === undefined || raw === null || raw === "") && fallback) return fallback;
  const role = ROLES.find((r) => r === raw);
  if (!role) throw new GameError(400, "Role must be player, dev or admin.");
  return role;
}

const PBKDF2_ITERATIONS = 100_000;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
/** Failed sign-ins allowed per username in one window before it locks until the window ends. */
export const LOGIN_MAX_FAILURES = 8;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [scheme, iter, salt, hash] = (stored ?? "").split("$");
  if (scheme !== "pbkdf2-sha256" || !iter || !salt || !hash) return false;
  const got = await pbkdf2(password, unb64(salt), Number(iter));
  const want = unb64(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= (got[i] ?? 0) ^ (want[i] ?? 0);
  return diff === 0;
}

/** Username as typed (kept as the display name) and its lowercase key. Throws a 400 when invalid. */
export function parseUsername(raw: unknown): { display: string; key: string } {
  const display = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z0-9_-]{3,20}$/.test(display))
    throw new GameError(400, "Usernames are 3 to 20 letters, numbers, - or _.");
  return { display, key: display.toLowerCase() };
}

export function parsePassword(raw: unknown): string {
  const pw = typeof raw === "string" ? raw : "";
  if (pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX)
    throw new GameError(400, `Passwords are ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`);
  return pw;
}

export async function accountById(db: D1Database, id: string): Promise<AccountRow | null> {
  return db.prepare("SELECT * FROM accounts WHERE id = ?").bind(id).first<AccountRow>();
}

/** A new account with its wallet and rating rows. */
async function insertAccount(
  db: D1Database,
  fields: {
    kind: string;
    displayName: string;
    username?: string;
    passwordHash?: string;
    googleSub?: string;
    email?: string | null;
    avatar?: string | null;
  },
  now: number,
): Promise<AccountRow> {
  const id = newId("acc");
  await db.batch([
    db
      .prepare(
        "INSERT INTO accounts (id, display_name, avatar, kind, username, password_hash, google_sub, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        id,
        fields.displayName,
        fields.avatar ?? null,
        fields.kind,
        fields.username ?? null,
        fields.passwordHash ?? null,
        fields.googleSub ?? null,
        fields.email ?? null,
        now,
      ),
    db.prepare("INSERT INTO wallet (account_id, gold) VALUES (?, ?)").bind(id, STARTING_GOLD),
    db.prepare("INSERT INTO ratings (account_id) VALUES (?)").bind(id),
  ]);
  return (await accountById(db, id)) as AccountRow;
}

/**
 * Sign up with a username and password. A guest signing up keeps its account (and progress): the guest row gains
 * the username and password. Anyone else gets a new account.
 */
export async function registerPassword(
  db: D1Database,
  input: { username: unknown; password: unknown },
  current: AccountRow | null,
  now = Date.now(),
): Promise<AccountRow> {
  const name = parseUsername(input.username);
  const hash = await hashPassword(parsePassword(input.password));
  const taken = await db.prepare("SELECT 1 FROM accounts WHERE username = ?").bind(name.key).first();
  if (taken) throw new GameError(409, "That username is taken.");
  if (current?.kind === "guest") {
    await db
      .prepare("UPDATE accounts SET kind = 'password', username = ?, password_hash = ?, display_name = ? WHERE id = ?")
      .bind(name.key, hash, name.display, current.id)
      .run();
    return (await accountById(db, current.id)) as AccountRow;
  }
  return insertAccount(
    db,
    { kind: "password", displayName: name.display, username: name.key, passwordHash: hash },
    now,
  );
}

/** Add a username and password to an account that has none (for example a Google one). */
/**
 * Add a password to an account that has none (for example a Google one). It signs in with the account's username, so
 * an account without one picks it here too.
 */
export async function addPassword(
  db: D1Database,
  account: AccountRow,
  input: { username?: unknown; password: unknown },
): Promise<AccountRow> {
  if (account.password_hash) throw new GameError(409, "This account already has a password.");
  const hash = await hashPassword(parsePassword(input.password));
  if (!account.username) await setUsername(db, account, input.username);
  await db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").bind(hash, account.id).run();
  return (await accountById(db, account.id)) as AccountRow;
}

/**
 * The username is the account's public name: unique (case-insensitively), shown to other players with the case it
 * was typed in, and usable to sign in once there's a password. Setting it needs no password.
 */
export async function setUsername(db: D1Database, account: AccountRow, raw: unknown): Promise<AccountRow> {
  if (account.kind === "guest") throw new GameError(409, "Create an account to pick a username.");
  const name = parseUsername(raw);
  const owner = await db.prepare("SELECT id FROM accounts WHERE username = ?").bind(name.key).first<{ id: string }>();
  if (owner && owner.id !== account.id) throw new GameError(409, "That username is taken.");
  await db
    .prepare("UPDATE accounts SET username = ?, display_name = ? WHERE id = ?")
    .bind(name.key, name.display, account.id)
    .run();
  return (await accountById(db, account.id)) as AccountRow;
}

/** Signed-in accounts (not guests or dev logins) without a username are asked to pick one. */
export function needsUsername(account: AccountRow): boolean {
  return !account.username && account.kind !== "guest" && account.kind !== "dev";
}

export async function changePassword(db: D1Database, account: AccountRow, current: unknown, next: unknown) {
  if (!(await verifyPassword(typeof current === "string" ? current : "", account.password_hash)))
    throw new GameError(403, "Your current password is wrong.");
  await db
    .prepare("UPDATE accounts SET password_hash = ? WHERE id = ?")
    .bind(await hashPassword(parsePassword(next)), account.id)
    .run();
}

/** Check a username and password, with a lockout after too many failures. Errors never say which part was wrong. */
export async function loginPassword(
  db: D1Database,
  input: { username: unknown; password: unknown },
  now = Date.now(),
): Promise<AccountRow> {
  const key = typeof input.username === "string" ? input.username.trim().toLowerCase().slice(0, 254) : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!key || !password) throw new GameError(400, "Enter your username (or email) and password.");
  const fails = await db
    .prepare("SELECT count, window_start FROM login_failures WHERE username = ?")
    .bind(key)
    .first<{ count: number; window_start: number }>();
  const inWindow = fails && now - fails.window_start < LOGIN_WINDOW_MS;
  if (inWindow && fails.count >= LOGIN_MAX_FAILURES)
    throw new GameError(429, "Too many tries. Wait 15 minutes, or ask an admin to reset your password.");
  // Username or verified email.
  const account = await db
    .prepare("SELECT * FROM accounts WHERE username = ? OR email = ?")
    .bind(key, key)
    .first<AccountRow>();
  if (!account || !(await verifyPassword(password.slice(0, PASSWORD_MAX), account.password_hash))) {
    await db
      .prepare(
        inWindow
          ? "UPDATE login_failures SET count = count + 1 WHERE username = ?"
          : "INSERT INTO login_failures (username, count, window_start) VALUES (?, 1, ?) ON CONFLICT(username) DO UPDATE SET count = 1, window_start = excluded.window_start",
      )
      .bind(...(inWindow ? [key] : [key, now]))
      .run();
    throw new GameError(401, "Wrong username or password.");
  }
  if (fails) await db.prepare("DELETE FROM login_failures WHERE username = ?").bind(key).run();
  if (account.suspended_at) throw new GameError(403, SUSPENDED);
  return account;
}

export interface GoogleIdentity {
  sub: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
}

/**
 * Google sign-in. An account already linked to this Google identity signs in. Otherwise the current account (a guest
 * included, which keeps its progress) gets it linked, and with no current account a new one is made.
 */
export async function signInWithGoogle(
  db: D1Database,
  g: GoogleIdentity,
  current: AccountRow | null,
  now = Date.now(),
): Promise<AccountRow> {
  const email = g.email && g.emailVerified ? g.email.toLowerCase() : null;
  const linked = await db.prepare("SELECT * FROM accounts WHERE google_sub = ?").bind(g.sub).first<AccountRow>();
  if (linked) {
    if (linked.suspended_at) throw new GameError(403, SUSPENDED);
    if (current && current.kind !== "guest" && current.id !== linked.id)
      throw new GameError(409, "That Google account is already linked to another EdgeWrath account.");
    return linked;
  }
  const emailOwner = email
    ? await db.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: string }>()
    : null;
  const freeEmail = emailOwner && emailOwner.id !== current?.id ? null : email;
  if (current) {
    await db
      .prepare(
        `UPDATE accounts SET google_sub = ?, email = COALESCE(?, email)${current.kind === "guest" ? ", kind = 'google', display_name = ?" : ""} WHERE id = ?`,
      )
      .bind(...[g.sub, freeEmail, ...(current.kind === "guest" ? [googleName(g)] : []), current.id])
      .run();
    return (await accountById(db, current.id)) as AccountRow;
  }
  return insertAccount(db, { kind: "google", displayName: googleName(g), googleSub: g.sub, email: freeEmail }, now);
}

/** First name only: display names are shown to other players. */
function googleName(g: GoogleIdentity): string {
  const first = (g.name ?? "").trim().split(/\s+/)[0] ?? "";
  return first.slice(0, 24) || "Player";
}

// ---------------------------------------------------------------- roles (admin page)

export interface AccountSummary {
  id: string;
  name: string;
  username: string | null;
  kind: string;
  role: Role;
  google: boolean;
  createdAt: number;
}

export async function listAccounts(db: D1Database, query: string, limit = 50): Promise<AccountSummary[]> {
  const q = `%${query.trim().toLowerCase().replace(/[%_]/g, "")}%`;
  const rows = await db
    .prepare(
      `SELECT id, display_name, username, kind, role, google_sub, created_at FROM accounts
       WHERE kind != 'guest' AND (lower(display_name) LIKE ? OR username LIKE ? OR id = ?)
       ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'dev' THEN 1 ELSE 2 END, created_at DESC LIMIT ?`,
    )
    .bind(q, q, query.trim(), limit)
    .all<{
      id: string;
      display_name: string;
      username: string | null;
      kind: string;
      role: Role;
      google_sub: string | null;
      created_at: number;
    }>();
  return rows.results.map((r) => ({
    id: r.id,
    name: r.display_name,
    username: r.username,
    kind: r.kind,
    role: r.role,
    google: !!r.google_sub,
    createdAt: r.created_at,
  }));
}

export async function setRole(db: D1Database, actor: AccountRow, targetId: string, raw: unknown): Promise<void> {
  const role = parseRole(raw);
  const target = await accountById(db, targetId);
  if (!target || target.kind === "guest") throw new GameError(404, "No such account.");
  if (target.id === actor.id && role !== "admin") {
    const admins = await db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE role = 'admin'").first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1) throw new GameError(409, "You're the last admin. Make someone else an admin first.");
  }
  await db.prepare("UPDATE accounts SET role = ? WHERE id = ?").bind(role, targetId).run();
}

/** Admin password reset: sets a random temporary password, signs the account out everywhere, and returns it once. */
export async function resetPassword(db: D1Database, targetId: string): Promise<string> {
  const target = await accountById(db, targetId);
  if (!target?.username) throw new GameError(404, "That account has no username to sign in with.");
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const temp = b64(bytes).replace(/[+/=]/g, "x");
  await db.batch([
    db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").bind(await hashPassword(temp), targetId),
    db.prepare("DELETE FROM sessions WHERE account_id = ?").bind(targetId),
    db.prepare("DELETE FROM login_failures WHERE username = ?").bind(target.username),
  ]);
  return temp;
}
