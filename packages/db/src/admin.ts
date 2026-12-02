import { accountById, ROLES, type Role, setUsername } from "./auth.js";
import { parseEmail } from "./email.js";
import { type AccountRow, GameError, hashToken, newId, randomToken } from "./index.js";

/**
 * The admin page: a paged, sorted, filtered list of accounts, account actions (suspend, sign out everywhere,
 * delete) and email invites. Guests are left out unless asked for. Every action is checked against the acting admin
 * so nobody locks the last admin out.
 */

export interface AdminAccountRow {
  id: string;
  name: string;
  username: string | null;
  kind: string;
  role: Role;
  email: string | null;
  google: boolean;
  discord: boolean;
  hasPassword: boolean;
  characters: number;
  gold: number;
  createdAt: number;
  lastSeenAt: number | null;
  suspended: boolean;
}

export interface AccountQuery {
  q?: string;
  role?: string;
  /** password | google | discord | dev | guest */
  signIn?: string;
  status?: "active" | "suspended" | "";
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}

const SORTS: Record<string, string> = {
  name: "lower(a.display_name)",
  role: "CASE a.role WHEN 'admin' THEN 0 WHEN 'dev' THEN 1 ELSE 2 END",
  joined: "a.created_at",
  seen: "COALESCE(a.last_seen_at, 0)",
  characters: "characters",
  gold: "gold",
};

export async function listAccountsPage(
  db: D1Database,
  query: AccountQuery,
): Promise<{ accounts: AdminAccountRow[]; total: number; page: number; pageSize: number }> {
  const where: string[] = [];
  const binds: (string | number)[] = [];
  const q = (query.q ?? "").trim().toLowerCase();
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    where.push("(lower(a.display_name) LIKE ? OR a.username LIKE ? OR a.email LIKE ? OR a.id = ?)");
    binds.push(like, like, like, q);
  }
  if (query.role && ROLES.includes(query.role as Role)) {
    where.push("a.role = ?");
    binds.push(query.role);
  }
  switch (query.signIn) {
    case "password":
      where.push("a.password_hash IS NOT NULL");
      break;
    case "google":
      where.push("a.google_sub IS NOT NULL");
      break;
    case "discord":
      where.push("a.discord_id IS NOT NULL");
      break;
    case "dev":
    case "guest":
      where.push("a.kind = ?");
      binds.push(query.signIn);
      break;
  }
  // Guests are many and anonymous: only listed when asked for.
  if (query.signIn !== "guest") where.push("a.kind != 'guest'");
  if (query.status === "suspended") where.push("a.suspended_at IS NOT NULL");
  if (query.status === "active") where.push("a.suspended_at IS NULL");
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sort = SORTS[query.sort ?? ""] ?? SORTS.joined;
  const dir = query.dir === "asc" ? "ASC" : "DESC";
  const pageSize = Math.min(100, Math.max(5, Math.floor(query.pageSize ?? 25)));
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const total = await db
    .prepare(`SELECT COUNT(*) AS n FROM accounts a ${whereSql}`)
    .bind(...binds)
    .first<{ n: number }>();
  const rows = await db
    .prepare(
      `SELECT a.*, COALESCE(w.gold, 0) AS gold, (SELECT COUNT(*) FROM characters c WHERE c.account_id = a.id) AS characters
       FROM accounts a LEFT JOIN wallet w ON w.account_id = a.id ${whereSql}
       ORDER BY ${sort} ${dir}, a.created_at DESC LIMIT ? OFFSET ?`,
    )
    .bind(...binds, pageSize, (page - 1) * pageSize)
    .all<AccountRow & { gold: number; characters: number }>();
  return {
    accounts: rows.results.map((r) => ({
      id: r.id,
      name: r.display_name,
      username: r.username ?? null,
      kind: r.kind ?? "discord",
      role: r.role ?? "player",
      email: r.email ?? null,
      google: !!r.google_sub,
      discord: !!r.discord_id,
      hasPassword: !!r.password_hash,
      characters: r.characters,
      gold: r.gold,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at ?? null,
      suspended: !!r.suspended_at,
    })),
    total: total?.n ?? 0,
    page,
    pageSize,
  };
}

async function target(db: D1Database, actor: AccountRow, id: string, verb: string): Promise<AccountRow> {
  const t = await accountById(db, id);
  if (!t) throw new GameError(404, "No such account.");
  if (t.id === actor.id) throw new GameError(409, `You can't ${verb} your own account here.`);
  return t;
}

async function lastAdmin(db: D1Database, t: AccountRow): Promise<boolean> {
  if (t.role !== "admin") return false;
  const n = await db
    .prepare("SELECT COUNT(*) AS n FROM accounts WHERE role = 'admin' AND suspended_at IS NULL")
    .first<{ n: number }>();
  return (n?.n ?? 0) <= 1;
}

export async function signOutEverywhere(db: D1Database, id: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE account_id = ?").bind(id).run();
}

/** Suspend (can't sign in, signed out now) or restore an account. */
export async function setSuspended(
  db: D1Database,
  actor: AccountRow,
  id: string,
  suspended: boolean,
  now = Date.now(),
) {
  const t = await target(db, actor, id, suspended ? "suspend" : "restore");
  if (suspended && (await lastAdmin(db, t)))
    throw new GameError(409, "That's the last admin. Make someone else an admin first.");
  await db.batch([
    db.prepare("UPDATE accounts SET suspended_at = ? WHERE id = ?").bind(suspended ? now : null, id),
    ...(suspended ? [db.prepare("DELETE FROM sessions WHERE account_id = ?").bind(id)] : []),
  ]);
}

/** Delete an account and everything it owns (characters, stash, wallet, sessions cascade). Reports keep a null owner. */
export async function deleteAccount(db: D1Database, actor: AccountRow, id: string, confirm: unknown): Promise<void> {
  const t = await target(db, actor, id, "delete");
  const expected = (t.username ?? t.display_name).toLowerCase();
  if (typeof confirm !== "string" || confirm.trim().toLowerCase() !== expected)
    throw new GameError(400, `Type ${t.username ?? t.display_name} to confirm.`);
  if (await lastAdmin(db, t)) throw new GameError(409, "That's the last admin. Make someone else an admin first.");
  await db.prepare("DELETE FROM accounts WHERE id = ?").bind(id).run();
}

/** Admin rename: the same rules as a player choosing their username. */
export async function adminRename(db: D1Database, id: string, username: unknown): Promise<void> {
  const t = await accountById(db, id);
  if (!t) throw new GameError(404, "No such account.");
  if (t.kind === "dev" || t.kind === "guest") throw new GameError(409, "Dev logins and guests don't have usernames.");
  await setUsername(db, t, username);
}

// ---------------------------------------------------------------- invites

export const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

export interface InviteRow {
  id: string;
  email: string;
  role: Role;
  status: "pending" | "accepted" | "expired" | "revoked";
  invitedBy: string | null;
  acceptedBy: string | null;
  createdAt: number;
  expiresAt: number;
  acceptedAt: number | null;
}

/**
 * Invite an email address with a role. A pending invite to the same address is replaced (a resend), so only the
 * newest link works. Returns the token for the email link.
 */
export async function createInvite(
  db: D1Database,
  actor: AccountRow,
  input: { email: unknown; role: unknown },
  now = Date.now(),
): Promise<{ id: string; email: string; role: Role; token: string }> {
  const email = parseEmail(input.email);
  const role = (input.role ?? "player") as Role;
  if (!ROLES.includes(role)) throw new GameError(400, "Role must be player, dev or admin.");
  const owner = await db.prepare("SELECT 1 FROM accounts WHERE email = ?").bind(email).first();
  if (owner) throw new GameError(409, "That email already belongs to an account. Change its role instead.");
  const token = randomToken();
  const hash = await hashToken(token);
  const pending = await db
    .prepare("SELECT id FROM invites WHERE email = ? AND accepted_at IS NULL AND revoked_at IS NULL")
    .bind(email)
    .first<{ id: string }>();
  const id = pending?.id ?? newId("inv");
  if (pending)
    await db
      .prepare(
        "UPDATE invites SET token_hash = ?, role = ?, invited_by = ?, created_at = ?, expires_at = ? WHERE id = ?",
      )
      .bind(hash, role, actor.id, now, now + INVITE_TTL_MS, id)
      .run();
  else
    await db
      .prepare(
        "INSERT INTO invites (id, token_hash, email, role, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(id, hash, email, role, actor.id, now, now + INVITE_TTL_MS)
      .run();
  return { id, email, role, token };
}

/** Resend: a fresh link for an invite that isn't accepted or revoked. */
export async function resendInvite(db: D1Database, actor: AccountRow, id: string, now = Date.now()) {
  const inv = await db
    .prepare("SELECT email, role FROM invites WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL")
    .bind(id)
    .first<{ email: string; role: Role }>();
  if (!inv) throw new GameError(404, "That invite was accepted or revoked.");
  return createInvite(db, actor, inv, now);
}

export async function revokeInvite(db: D1Database, id: string, now = Date.now()): Promise<void> {
  await db.prepare("UPDATE invites SET revoked_at = ? WHERE id = ? AND accepted_at IS NULL").bind(now, id).run();
}

export async function listInvites(db: D1Database, now = Date.now()): Promise<InviteRow[]> {
  const rows = await db
    .prepare(
      `SELECT i.*, b.display_name AS by_name, x.display_name AS accepted_name FROM invites i
       LEFT JOIN accounts b ON b.id = i.invited_by LEFT JOIN accounts x ON x.id = i.accepted_by
       ORDER BY i.created_at DESC LIMIT 200`,
    )
    .all<{
      id: string;
      email: string;
      role: Role;
      created_at: number;
      expires_at: number;
      accepted_at: number | null;
      revoked_at: number | null;
      by_name: string | null;
      accepted_name: string | null;
    }>();
  return rows.results.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    status: r.accepted_at ? "accepted" : r.revoked_at ? "revoked" : r.expires_at < now ? "expired" : "pending",
    invitedBy: r.by_name,
    acceptedBy: r.accepted_name,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    acceptedAt: r.accepted_at,
  }));
}

/** A live invite by its link token, or null. */
export async function inviteByToken(db: D1Database, token: unknown, now = Date.now()) {
  if (typeof token !== "string" || !token) return null;
  return db
    .prepare(
      `SELECT i.id, i.email, i.role, b.display_name AS by_name FROM invites i LEFT JOIN accounts b ON b.id = i.invited_by
       WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`,
    )
    .bind(await hashToken(token), now)
    .first<{ id: string; email: string; role: Role; by_name: string | null }>();
}

/**
 * Accept an invite onto an account (new or existing): the invite's role (never lowering an existing one) and its
 * email, confirmed by the click, unless the account already has an email or another account has that address.
 */
export async function acceptInvite(
  db: D1Database,
  token: unknown,
  account: AccountRow,
  now = Date.now(),
): Promise<AccountRow> {
  const inv = await inviteByToken(db, token, now);
  if (!inv) throw new GameError(400, "That invite has expired, was revoked or was already used. Ask for a new one.");
  if (account.kind === "guest") throw new GameError(409, "Create an account to accept the invite.");
  const rank = { player: 0, dev: 1, admin: 2 } as const;
  const role = rank[inv.role] > rank[account.role ?? "player"] ? inv.role : (account.role ?? "player");
  const emailTaken = await db
    .prepare("SELECT id FROM accounts WHERE email = ?")
    .bind(inv.email)
    .first<{ id: string }>();
  const email = account.email ?? (emailTaken ? null : inv.email);
  await db.batch([
    db.prepare("UPDATE accounts SET role = ?, email = ? WHERE id = ?").bind(role, email, account.id),
    db.prepare("UPDATE invites SET accepted_at = ?, accepted_by = ? WHERE id = ?").bind(now, account.id, inv.id),
  ]);
  return (await accountById(db, account.id)) as AccountRow;
}
