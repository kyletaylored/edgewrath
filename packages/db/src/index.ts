/**
 * Shared server-side data access for edgewrath-api and edgewrath-realtime (both bind the same D1).
 * Everything that grants gold, XP or items lives here so the rules are written once.
 */
import {
  ARMOR_CHOICES,
  type ArmorChoice,
  type ArmorWeight,
  CLASSES,
  type ClassId,
  CORE_STOCK,
  GEM_IDS,
  gearScore,
  HORDE,
  ITEMS,
  type ItemId,
  LEVEL_CAP,
  MAX_CHARACTERS,
  type MaterialId,
  MYTHIC,
  type MythicId,
  PVP_REWARDS,
  RANKED_SKILL_BUDGET,
  respecGold,
  rotationFor,
  SELL_BACK,
  type ShopEntry,
  SPELL_SCHOOL_IDS,
  type SpellSchool,
  STARTER_ITEMS,
  STARTING_GOLD,
  skillPoints,
  TRAITS,
  type TraitId,
  utcDay,
  validateSkills,
  xpToNext,
} from "@edgewrath/content";
import type { FighterLoadout } from "@edgewrath/sim";
import { glickoUpdate } from "./glicko.js";

// ---------------------------------------------------------------- rows

export interface AccountRow {
  id: string;
  discord_id: string | null;
  dev_name: string | null;
  display_name: string;
  avatar: string | null;
  created_at: number;
  kind?: "discord" | "dev" | "guest" | "password" | "google";
  username?: string | null;
  password_hash?: string | null;
  google_sub?: string | null;
  email?: string | null;
  role?: "player" | "dev" | "admin";
  last_seen_at?: number | null;
  suspended_at?: number | null;
}

export interface StashRow {
  id: string;
  account_id: string;
  kind: "item" | "armor";
  base: string;
  tier: number;
  price_paid: number;
  gems: string;
  created_at: number;
  material?: string | null;
}

export interface StoredLoadout {
  armor: string | null;
  sets: [string | null, string | null][];
}

export interface CharacterRow {
  id: string;
  account_id: string;
  slot: number;
  name: string;
  class: ClassId;
  trait: TraitId;
  appearance: string;
  level: number;
  xp: number;
  skills: string;
  loadout: string;
  wins: number;
  losses: number;
  created_at: number;
}

export interface Appearance {
  tint: number;
  /** Sorcerer magic school, chosen at creation. */
  school?: SpellSchool;
}

export function newId(prefix: string): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `${prefix}_${[...b]
    .map((x) => x.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 18)}`;
}

// ---------------------------------------------------------------- sessions

export const SESSION_COOKIE = "ew_session";
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
/** Guests have no way to sign back in, so their cookie lives much longer. */
export const GUEST_SESSION_TTL_MS = 365 * 24 * 3600 * 1000;

export function randomToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export async function createSession(
  db: D1Database,
  accountId: string,
  now = Date.now(),
  ttl = SESSION_TTL_MS,
): Promise<string> {
  const token = randomToken();
  await db
    .prepare("INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await hashToken(token), accountId, now, now + ttl)
    .run();
  return token;
}

/** A no-auth guest account with the full economy (wallet, stash, rewards). */
export async function createGuestAccount(db: D1Database, now = Date.now()): Promise<AccountRow> {
  const id = newId("acc");
  const tag = id.slice(-4).toUpperCase();
  const displayName = `Guest ${tag}`;
  await db.batch([
    db
      .prepare("INSERT INTO accounts (id, display_name, kind, created_at) VALUES (?, ?, 'guest', ?)")
      .bind(id, displayName, now),
    db.prepare("INSERT INTO wallet (account_id, gold) VALUES (?, ?)").bind(id, STARTING_GOLD),
    db.prepare("INSERT INTO ratings (account_id) VALUES (?)").bind(id),
  ]);
  return {
    id,
    discord_id: null,
    dev_name: null,
    display_name: displayName,
    avatar: null,
    created_at: now,
    kind: "guest",
  };
}

/** Account for a request's session cookie, or null. */
export async function accountFromRequest(db: D1Database, req: Request, now = Date.now()): Promise<AccountRow | null> {
  const token = readCookie(req.headers.get("Cookie"), SESSION_COOKIE);
  if (!token) return null;
  const account = await db
    .prepare(
      "SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?",
    )
    .bind(await hashToken(token), now)
    .first<AccountRow>();
  if (!account || account.suspended_at) return null;
  // "Last seen" for the admin page, written at most once an hour per account.
  if (!account.last_seen_at || now - account.last_seen_at > 3600_000) {
    await db.prepare("UPDATE accounts SET last_seen_at = ? WHERE id = ?").bind(now, account.id).run();
    account.last_seen_at = now;
  }
  return account;
}

/** Create the account (with wallet and rating rows) if this identity is new. */
export async function upsertAccount(
  db: D1Database,
  identity: { discordId?: string; devName?: string; displayName: string; avatar?: string | null },
  now = Date.now(),
): Promise<AccountRow> {
  const col = identity.discordId ? "discord_id" : "dev_name";
  const key = identity.discordId ?? identity.devName;
  if (!key) throw new Error("identity needs a discordId or devName");
  const existing = await db.prepare(`SELECT * FROM accounts WHERE ${col} = ?`).bind(key).first<AccountRow>();
  if (existing) {
    if (existing.display_name !== identity.displayName || existing.avatar !== (identity.avatar ?? null)) {
      await db
        .prepare("UPDATE accounts SET display_name = ?, avatar = ? WHERE id = ?")
        .bind(identity.displayName, identity.avatar ?? null, existing.id)
        .run();
    }
    return { ...existing, display_name: identity.displayName, avatar: identity.avatar ?? null };
  }
  const id = newId("acc");
  await db.batch([
    db
      .prepare(`INSERT INTO accounts (id, ${col}, display_name, avatar, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(id, key, identity.displayName, identity.avatar ?? null, identity.discordId ? "discord" : "dev", now),
    db.prepare("INSERT INTO wallet (account_id, gold) VALUES (?, ?)").bind(id, STARTING_GOLD),
    db.prepare("INSERT INTO ratings (account_id) VALUES (?)").bind(id),
  ]);
  return {
    id,
    discord_id: identity.discordId ?? null,
    dev_name: identity.devName ?? null,
    display_name: identity.displayName,
    avatar: identity.avatar ?? null,
    created_at: now,
    kind: identity.discordId ? "discord" : "dev",
    role: "player",
  };
}

// ---------------------------------------------------------------- characters & loadouts

export class GameError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface NewCharacter {
  name: string;
  cls: ClassId;
  trait: TraitId;
  armor: ArmorChoice;
  appearance: Appearance;
}

export function validateNewCharacter(raw: unknown): NewCharacter {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < 1 || name.length > 32) throw new GameError(400, "Name must be 1–32 characters.");
  if (typeof r.cls !== "string" || !(r.cls in CLASSES)) throw new GameError(400, "Unknown class.");
  if (typeof r.trait !== "string" || !(r.trait in TRAITS)) throw new GameError(400, "Unknown trait.");
  if (typeof r.armor !== "string" || !ARMOR_CHOICES.includes(r.armor as ArmorChoice))
    throw new GameError(400, "Unknown armor weight.");
  const a = (r.appearance ?? {}) as Record<string, unknown>;
  const tint = typeof a.tint === "number" && Number.isInteger(a.tint) ? Math.max(0, Math.min(7, a.tint)) : 0;
  const school =
    r.cls === "sorcerer" && typeof a.school === "string" && SPELL_SCHOOL_IDS.includes(a.school as SpellSchool)
      ? (a.school as SpellSchool)
      : undefined;
  return {
    name,
    cls: r.cls as ClassId,
    trait: r.trait as TraitId,
    armor: r.armor as ArmorChoice,
    appearance: school ? { tint, school } : { tint },
  };
}

/** Create a character plus its free starter kit (Iron armor at the chosen weight + 2 class items). */
export async function createCharacter(db: D1Database, accountId: string, c: NewCharacter, now = Date.now()) {
  const taken = await db
    .prepare("SELECT slot FROM characters WHERE account_id = ?")
    .bind(accountId)
    .all<{ slot: number }>();
  const used = new Set(taken.results.map((r) => r.slot));
  if (used.size >= MAX_CHARACTERS) throw new GameError(409, "All 5 character slots are full.");
  let slot = 0;
  while (used.has(slot)) slot++;

  const charId = newId("chr");
  const kit: StashRow[] = [];
  const mk = (kind: "item" | "armor", base: string): StashRow => {
    const row: StashRow = {
      id: newId("itm"),
      account_id: accountId,
      kind,
      base,
      tier: 0,
      price_paid: 0,
      gems: "[]",
      created_at: now,
    };
    kit.push(row);
    return row;
  };
  const [a, b] = STARTER_ITEMS[c.cls];
  const armorRow = c.armor === "none" ? null : mk("armor", c.armor);
  const first = mk("item", a);
  const second = mk("item", b);
  const loadout: StoredLoadout = {
    armor: armorRow?.id ?? null,
    sets: [
      [second.id, first.id],
      [null, first.id],
      [null, second.id],
      [null, null],
    ],
  };
  const stmts = kit.map((r) =>
    db
      .prepare(
        "INSERT INTO stash_items (id, account_id, kind, base, tier, price_paid, gems, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(r.id, r.account_id, r.kind, r.base, r.tier, r.price_paid, r.gems, r.created_at),
  );
  stmts.push(
    db
      .prepare(
        "INSERT INTO characters (id, account_id, slot, name, class, trait, appearance, loadout, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        charId,
        accountId,
        slot,
        c.name,
        c.cls,
        c.trait,
        JSON.stringify(c.appearance),
        JSON.stringify(loadout),
        now,
      ),
  );
  await db.batch(stmts);
  return getCharacter(db, accountId, charId);
}

export async function getCharacter(db: D1Database, accountId: string, id: string): Promise<CharacterRow> {
  const row = await db
    .prepare("SELECT * FROM characters WHERE id = ? AND account_id = ?")
    .bind(id, accountId)
    .first<CharacterRow>();
  if (!row) throw new GameError(404, "Character not found.");
  return row;
}

export async function listStash(db: D1Database, accountId: string): Promise<StashRow[]> {
  const r = await db
    .prepare("SELECT * FROM stash_items WHERE account_id = ? ORDER BY kind, base, tier DESC, created_at")
    .bind(accountId)
    .all<StashRow>();
  return r.results;
}

export function parseLoadout(raw: string): StoredLoadout {
  try {
    const v = JSON.parse(raw) as StoredLoadout;
    const sets = Array.from({ length: 4 }, (_, i) => {
      const s = v.sets?.[i];
      return [s?.[0] ?? null, s?.[1] ?? null] as [string | null, string | null];
    });
    return { armor: v.armor ?? null, sets };
  } catch {
    return { armor: null, sets: Array.from({ length: 4 }, () => [null, null] as [string | null, string | null]) };
  }
}

/** Validate a client-submitted loadout against the account's stash. Two-handers must fill both hands. */
export function validateLoadout(raw: unknown, stash: StashRow[]): StoredLoadout {
  const r = (raw ?? {}) as Record<string, unknown>;
  const byId = new Map(stash.map((s) => [s.id, s]));
  const pickItem = (v: unknown): StashRow | null => {
    if (v === null || v === undefined || v === "") return null;
    const s = typeof v === "string" ? byId.get(v) : undefined;
    if (s?.kind !== "item") throw new GameError(400, "Loadout references an item you don't own.");
    return s;
  };
  let armor: string | null = null;
  if (r.armor !== null && r.armor !== undefined && r.armor !== "") {
    const s = typeof r.armor === "string" ? byId.get(r.armor) : undefined;
    if (s?.kind !== "armor") throw new GameError(400, "Loadout references armor you don't own.");
    armor = s.id;
  }
  if (!Array.isArray(r.sets) || r.sets.length !== 4) throw new GameError(400, "Loadout needs exactly 4 sets.");
  const sets = r.sets.map((set) => {
    if (!Array.isArray(set) || set.length !== 2) throw new GameError(400, "Each set needs a left and a right hand.");
    const l = pickItem(set[0]);
    const rt = pickItem(set[1]);
    const lTwo = l && ITEMS[l.base as ItemId]?.twoHanded;
    const rTwo = rt && ITEMS[rt.base as ItemId]?.twoHanded;
    if ((lTwo || rTwo) && l?.id !== rt?.id) throw new GameError(400, "Two-handed items must fill both hands.");
    return [l?.id ?? null, rt?.id ?? null] as [string | null, string | null];
  });
  return { armor, sets };
}

/** Turn a stored character into the sim's FighterLoadout (the authoritative source of tiers and traits). */
// ---------------------------------------------------------------- skills (PRD §3.3)

export interface StoredSkills {
  casual: string[];
  ranked: string[];
}

export function parseSkills(raw: string | null | undefined): StoredSkills {
  try {
    const v = JSON.parse(raw ?? "[]") as string[] | Partial<StoredSkills>;
    if (Array.isArray(v)) return { casual: v, ranked: [] };
    return { casual: v.casual ?? [], ranked: v.ranked ?? [] };
  } catch {
    return { casual: [], ranked: [] };
  }
}

/**
 * Save skill allocations. Casual: points = level, and nodes can only be added (removing needs a
 * paid respec). Ranked: a flat 20-point budget over unlocked nodes, freely re-allocatable.
 */
export async function saveSkills(
  db: D1Database,
  accountId: string,
  characterId: string,
  body: { casual?: unknown; ranked?: unknown },
): Promise<StoredSkills> {
  const ch = await getCharacter(db, accountId, characterId);
  const cur = parseSkills(ch.skills);
  const next: StoredSkills = { ...cur };
  const asList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
  const casual = asList(body.casual);
  if (casual) {
    const missing = cur.casual.filter((n) => !casual.includes(n));
    if (missing.length) throw new GameError(409, "Removing skills needs a respec.");
    const v = validateSkills(ch.class, casual, ch.level, skillPoints(ch.level));
    if (!v.ok) throw new GameError(400, v.error);
    next.casual = v.nodes;
  }
  const ranked = asList(body.ranked);
  if (ranked) {
    const v = validateSkills(ch.class, ranked, ch.level, RANKED_SKILL_BUDGET);
    if (!v.ok) throw new GameError(400, v.error);
    next.ranked = v.nodes;
  }
  await db
    .prepare("UPDATE characters SET skills = ? WHERE id = ? AND account_id = ?")
    .bind(JSON.stringify(next), characterId, accountId)
    .run();
  return next;
}

/** Respec: clear the casual tree for 50 gold × level, atomically. */
export async function respec(db: D1Database, accountId: string, characterId: string): Promise<number> {
  const ch = await getCharacter(db, accountId, characterId);
  const cost = respecGold(ch.level);
  const skills = parseSkills(ch.skills);
  const [debit] = await db.batch([
    db.prepare("UPDATE wallet SET gold = gold - ?1 WHERE account_id = ?2 AND gold >= ?1").bind(cost, accountId),
    db
      .prepare("UPDATE characters SET skills = ? WHERE id = ? AND account_id = ? AND changes() = 1")
      .bind(JSON.stringify({ ...skills, casual: [] }), characterId, accountId),
  ]);
  if (debit?.meta.changes !== 1) throw new GameError(402, `Respec costs ${cost} gold.`);
  return cost;
}

/** Gear Score (PRD §6.9) of a resolved loadout: average tier over equipped slots, Mythic = 5. */
export function loadoutGearScore(l: FighterLoadout): number {
  const tiers: number[] = [];
  if (l.armor !== "none") tiers.push(l.armorMythic ? 4 : (l.armorTier ?? 0));
  for (const set of l.sets) for (const id of set) if (id) tiers.push(l.tiers?.[id] ?? 0);
  return gearScore(tiers);
}

export function resolveLoadout(
  c: Pick<CharacterRow, "class" | "trait" | "loadout"> & { appearance?: string; skills?: string },
  stash: StashRow[],
  opts: { ranked?: boolean } = {},
): FighterLoadout {
  const byId = new Map(stash.map((s) => [s.id, s]));
  const stored = parseLoadout(c.loadout);
  const tiers: Partial<Record<ItemId, number>> = {};
  const sets = stored.sets.map((set) =>
    set.map((id) => {
      const s = id ? byId.get(id) : undefined;
      if (s?.kind !== "item" || !(s.base in ITEMS)) return null;
      const base = s.base as ItemId;
      tiers[base] = Math.max(tiers[base] ?? 0, s.tier);
      return base;
    }),
  ) as [ItemId | null, ItemId | null][];
  const armorRow = stored.armor ? byId.get(stored.armor) : undefined;
  const armor: ArmorChoice = armorRow && armorRow.kind === "armor" ? (armorRow.base as ArmorWeight) : "none";
  return {
    cls: c.class,
    armor,
    sets,
    trait: c.trait,
    tiers,
    armorTier: armorRow?.tier ?? 0,
    ...(armorRow?.material && armorRow.material in MYTHIC ? { armorMythic: armorRow.material as MythicId } : {}),
    ...appearanceFields(c.class, c.appearance),
    skills: opts.ranked ? parseSkills(c.skills).ranked : parseSkills(c.skills).casual,
    ...(opts.ranked ? { ranked: true } : {}),
  };
}

/** Tint and (for Sorcerers) magic school from a stored appearance JSON. */
function appearanceFields(cls: ClassId, raw: string | undefined): { tint: number; school?: SpellSchool } {
  const a = raw ? (JSON.parse(raw) as Partial<Appearance>) : {};
  const school = cls === "sorcerer" && a.school && SPELL_SCHOOL_IDS.includes(a.school) ? a.school : undefined;
  return { tint: a.tint ?? 0, ...(school ? { school } : {}) };
}

// ---------------------------------------------------------------- shop

export function shopToday(now = Date.now()): { core: ShopEntry[]; rotation: ShopEntry[]; refreshAt: number } {
  const day = utcDay(now);
  return { core: [...CORE_STOCK], rotation: rotationFor(day), refreshAt: (day + 1) * 86_400_000 };
}

/**
 * Buy one item. A single atomic batch: deduct gold only WHERE gold >= price, then insert the
 * item only if that update changed a row. Concurrent requests can never double-spend.
 */
export async function buy(db: D1Database, accountId: string, sku: string, now = Date.now()): Promise<StashRow> {
  const { core, rotation } = shopToday(now);
  const entry = [...core, ...rotation].find((e) => e.sku === sku);
  if (!entry) throw new GameError(404, "That item isn't for sale today.");
  const id = newId("itm");
  const [debit] = await db.batch([
    db.prepare("UPDATE wallet SET gold = gold - ?1 WHERE account_id = ?2 AND gold >= ?1").bind(entry.price, accountId),
    db
      .prepare(
        "INSERT INTO stash_items (id, account_id, kind, base, tier, price_paid, gems, created_at) SELECT ?, ?, ?, ?, ?, ?, '[]', ? WHERE changes() = 1",
      )
      .bind(id, accountId, entry.kind, entry.base, entry.tier, entry.price, now),
  ]);
  if (debit?.meta.changes !== 1) throw new GameError(402, "Not enough gold.");
  return {
    id,
    account_id: accountId,
    kind: entry.kind,
    base: entry.base,
    tier: entry.tier,
    price_paid: entry.price,
    gems: "[]",
    created_at: now,
  };
}

/** Sell back for 50% of the purchase price. Atomic: credit and delete happen together or not at all. */
export async function sell(db: D1Database, accountId: string, itemId: string): Promise<number> {
  const results = await db.batch([
    db
      .prepare(
        "UPDATE wallet SET gold = gold + (SELECT CAST(price_paid * ?3 AS INTEGER) FROM stash_items WHERE id = ?1 AND account_id = ?2) WHERE account_id = ?2 AND EXISTS (SELECT 1 FROM stash_items WHERE id = ?1 AND account_id = ?2)",
      )
      .bind(itemId, accountId, SELL_BACK),
    db
      .prepare("DELETE FROM stash_items WHERE id = ?1 AND account_id = ?2 RETURNING price_paid")
      .bind(itemId, accountId),
  ]);
  const deleted = results[1]?.results?.[0] as { price_paid: number } | undefined;
  if (!deleted) throw new GameError(404, "Item not found.");
  return Math.floor(deleted.price_paid * SELL_BACK);
}

export async function walletOf(
  db: D1Database,
  accountId: string,
): Promise<{ gold: number; materials: Record<string, number> }> {
  const w = await db.prepare("SELECT gold, materials FROM wallet WHERE account_id = ?").bind(accountId).first<{
    gold: number;
    materials: string;
  }>();
  return { gold: w?.gold ?? 0, materials: w ? (JSON.parse(w.materials) as Record<string, number>) : {} };
}

// ---------------------------------------------------------------- rewards (written only by Durable Objects)

export function levelFor(level: number, xp: number): { level: number; xp: number } {
  let l = level;
  let x = xp;
  while (l < LEVEL_CAP && x >= xpToNext(l)) {
    x -= xpToNext(l);
    l++;
  }
  if (l >= LEVEL_CAP) x = 0;
  return { level: l, xp: x };
}

export interface PvpResult {
  won: boolean;
  parries: number;
  flawlessRounds: number;
}

export function pvpReward(r: PvpResult): { gold: number; xp: number } {
  const base = r.won ? PVP_REWARDS.win : PVP_REWARDS.loss;
  const parry = Math.min(PVP_REWARDS.parryMax, r.parries * PVP_REWARDS.perParry);
  return { gold: base.gold + parry + r.flawlessRounds * PVP_REWARDS.perFlawlessRound, xp: base.xp };
}

export interface MatchRecord {
  id: string;
  room: string;
  mode: "casual" | "ranked";
  reason: "ko" | "forfeit";
  winnerSlot: number;
  players: ({ accountId: string; characterId: string; result: PvpResult; forfeited: boolean } | null)[];
  stats: Record<string, unknown>;
}

/**
 * Record a finished match and pay rewards. Idempotent per (match, account) via match_rewards.
 * Forfeiting players get nothing. Returns what each slot was paid.
 */
export async function recordMatch(db: D1Database, m: MatchRecord, now = Date.now()) {
  const p = m.players;
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT OR IGNORE INTO matches (id, room, mode, reason, winner_slot, p0_account, p1_account, p0_character, p1_character, stats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        m.id,
        m.room,
        m.mode,
        m.reason,
        m.winnerSlot,
        p[0]?.accountId ?? null,
        p[1]?.accountId ?? null,
        p[0]?.characterId ?? null,
        p[1]?.characterId ?? null,
        JSON.stringify(m.stats),
        now,
      ),
  ];
  const paid: ({ gold: number; xp: number; level: number; rating?: number } | null)[] = [];
  if (await db.prepare("SELECT 1 FROM matches WHERE id = ?").bind(m.id).first()) return [null, null];
  // Ranked: Glicko-2 update for both accounts plus per-class win/loss (PRD §3.6, §6.9).
  const ratingUpdates: (number | null)[] = [null, null];
  const [a, b] = p;
  if (m.mode === "ranked" && a && b && a.accountId !== b.accountId) {
    const rows = await Promise.all(
      [a, b].map((pl) =>
        db
          .prepare(
            "SELECT r.rating, r.rd, r.volatility, r.class_stats, c.class FROM ratings r JOIN characters c ON c.account_id = r.account_id WHERE r.account_id = ? AND c.id = ?",
          )
          .bind(pl.accountId, pl.characterId)
          .first<{ rating: number; rd: number; volatility: number; class_stats: string; class: string }>(),
      ),
    );
    const [ra, rb] = rows;
    if (ra && rb) {
      const ga = { rating: ra.rating, rd: ra.rd, vol: ra.volatility };
      const gb = { rating: rb.rating, rd: rb.rd, vol: rb.volatility };
      const sa = a.result.won ? 1 : b.result.won ? 0 : 0.5;
      const na = glickoUpdate(ga, gb, sa);
      const nb = glickoUpdate(gb, ga, 1 - sa);
      for (const [pl, row, n, won] of [
        [a, ra, na, a.result.won],
        [b, rb, nb, b.result.won],
      ] as const) {
        const cs = JSON.parse(row.class_stats || "{}") as Record<string, { w: number; l: number }>;
        const rec = cs[row.class] ?? { w: 0, l: 0 };
        if (won) rec.w++;
        else rec.l++;
        cs[row.class] = rec;
        stmts.push(
          db
            .prepare("UPDATE ratings SET rating = ?, rd = ?, volatility = ?, class_stats = ? WHERE account_id = ?")
            .bind(n.rating, n.rd, n.vol, JSON.stringify(cs), pl.accountId),
        );
      }
      ratingUpdates[0] = Math.round(na.rating);
      ratingUpdates[1] = Math.round(nb.rating);
    }
  }
  for (const pl of p) {
    if (!pl || pl.forfeited) {
      paid.push(null);
      continue;
    }
    const reward = pvpReward(pl.result);
    const ch = await db
      .prepare("SELECT level, xp FROM characters WHERE id = ? AND account_id = ?")
      .bind(pl.characterId, pl.accountId)
      .first<{ level: number; xp: number }>();
    if (!ch) {
      paid.push(null);
      continue;
    }
    const next = levelFor(ch.level, ch.xp + reward.xp);
    stmts.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO match_rewards (match_id, account_id, character_id, gold, xp) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(m.id, pl.accountId, pl.characterId, reward.gold, reward.xp),
      db
        .prepare("UPDATE wallet SET gold = gold + ? WHERE account_id = ? AND changes() = 1")
        .bind(reward.gold, pl.accountId),
      db
        .prepare(
          "UPDATE characters SET level = ?, xp = ?, wins = wins + ?, losses = losses + ? WHERE id = ? AND account_id = ? AND EXISTS (SELECT 1 FROM match_rewards WHERE match_id = ? AND account_id = ? AND character_id = ?) AND changes() = 1",
        )
        .bind(
          next.level,
          next.xp,
          pl.result.won ? 1 : 0,
          pl.result.won ? 0 : 1,
          pl.characterId,
          pl.accountId,
          m.id,
          pl.accountId,
          pl.characterId,
        ),
    );
    paid.push({ ...reward, level: next.level });
  }
  await db.batch(stmts);
  return paid.map((x, i) => (x && ratingUpdates[i] !== null ? { ...x, rating: ratingUpdates[i] as number } : x));
}

// ---------------------------------------------------------------- horde (written only by the HordeRun DO)

export const MATERIAL_IDS: readonly MaterialId[] = [...GEM_IDS, "dragonscale"];

/** SQL fragment adding validated material counts into wallet.materials (JSON). */
function addMaterialsSql(drops: Partial<Record<MaterialId, number>>): { sql: string; binds: number[] } {
  const keys = MATERIAL_IDS.filter((k) => (drops[k] ?? 0) > 0);
  if (keys.length === 0) return { sql: "materials", binds: [] };
  const parts = keys.map((k) => `'$.${k}', COALESCE(json_extract(materials, '$.${k}'), 0) + ?`);
  return { sql: `json_set(materials, ${parts.join(", ")})`, binds: keys.map((k) => Math.floor(drops[k] ?? 0)) };
}

export interface HordeRecord {
  id: string;
  accountId: string;
  characterId: string;
  wave: number;
  drops: Partial<Record<MaterialId, number>>;
}

/** Record a finished horde run and pay 10 gold + 20 XP per wave reached plus boss drops. Idempotent per run id. */
export async function recordHordeRun(db: D1Database, r: HordeRecord, now = Date.now()) {
  const gold = HORDE.goldPerWave * r.wave;
  const xp = HORDE.xpPerWave * r.wave;
  const ch = await db
    .prepare("SELECT level, xp FROM characters WHERE id = ? AND account_id = ?")
    .bind(r.characterId, r.accountId)
    .first<{ level: number; xp: number }>();
  if (!ch) return null;
  const next = levelFor(ch.level, ch.xp + xp);
  const mat = addMaterialsSql(r.drops);
  const [ins] = await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO horde_runs (id, account_id, character_id, wave, rewards, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(r.id, r.accountId, r.characterId, r.wave, JSON.stringify({ gold, xp, drops: r.drops }), now),
    db
      .prepare(`UPDATE wallet SET gold = gold + ?, materials = ${mat.sql} WHERE account_id = ? AND changes() = 1`)
      .bind(gold, ...mat.binds, r.accountId),
    db
      .prepare("UPDATE characters SET level = ?, xp = ? WHERE id = ? AND account_id = ? AND changes() = 1")
      .bind(next.level, next.xp, r.characterId, r.accountId),
  ]);
  if (ins?.meta.changes !== 1) return null; // already recorded
  return { gold, xp, level: next.level, wave: r.wave, drops: r.drops };
}

// ---------------------------------------------------------------- blacksmith

export const BLACKSMITH = {
  name: "Ingrid Anvilstein",
  title: "Master Smith, Part-Time Philosopher",
};

/**
 * Craft mythic armor: one atomic batch that spends gold and materials only if both suffice,
 * then inserts the item only if that debit happened.
 */
export async function craftMythic(
  db: D1Database,
  accountId: string,
  recipe: string,
  weight: string,
  now = Date.now(),
): Promise<StashRow> {
  if (!(recipe in MYTHIC)) throw new GameError(404, "Unknown recipe.");
  if (!["light", "medium", "heavy"].includes(weight)) throw new GameError(400, "Pick light, medium or heavy.");
  const m = MYTHIC[recipe as MythicId];
  const id = newId("itm");
  const [debit] = await db.batch([
    db
      .prepare(
        `UPDATE wallet SET gold = gold - ?1, materials = json_set(materials, '$.${recipe}', COALESCE(json_extract(materials, '$.${recipe}'), 0) - ?2)
         WHERE account_id = ?3 AND gold >= ?1 AND COALESCE(json_extract(materials, '$.${recipe}'), 0) >= ?2`,
      )
      .bind(m.cost.gold, m.cost.dragonscale, accountId),
    db
      .prepare(
        "INSERT INTO stash_items (id, account_id, kind, base, tier, price_paid, gems, created_at, material) SELECT ?, ?, 'armor', ?, 3, ?, '[]', ?, ? WHERE changes() = 1",
      )
      .bind(id, accountId, weight, m.cost.gold, now, recipe),
  ]);
  if (debit?.meta.changes !== 1)
    throw new GameError(402, `Needs ${m.cost.dragonscale} ${m.name} and ${m.cost.gold} gold.`);
  return {
    id,
    account_id: accountId,
    kind: "armor",
    base: weight,
    tier: 3,
    price_paid: m.cost.gold,
    gems: "[]",
    created_at: now,
    material: recipe,
  };
}

export async function ratingOf(db: D1Database, accountId: string) {
  const r = await db
    .prepare("SELECT rating, rd, volatility, class_stats FROM ratings WHERE account_id = ?")
    .bind(accountId)
    .first<{ rating: number; rd: number; volatility: number; class_stats: string }>();
  return {
    rating: Math.round(r?.rating ?? 1500),
    rd: Math.round(r?.rd ?? 350),
    classStats: JSON.parse(r?.class_stats ?? "{}") as Record<string, { w: number; l: number }>,
  };
}

export * from "./admin.js";
export * from "./auth.js";
export * from "./email.js";
export { type Glicko, glickoUpdate } from "./glicko.js";
export type { ShopEntry };
