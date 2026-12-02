import {
  ARMOR_CHOICES,
  type ArmorChoice,
  CLASSES,
  type ClassId,
  type HandSet,
  ITEMS,
  type ItemId,
  SPELL_SCHOOL_IDS,
  type SpellSchool,
} from "@edgewrath/content";
import type { Fighter, FighterLoadout, InputFrame, SimEvent, SimState } from "@edgewrath/sim";

export const PROTOCOL_VERSION = 1;
/** Inputs are resent until acked; this bounds each message. */
export const MAX_INPUTS_PER_MESSAGE = 12;

// ---------------------------------------------------------------- client → server

export type ClientMessage =
  | { t: "hello"; v: number; loadout: FighterLoadout; characterId?: string; startWave?: number }
  | { t: "input"; frames: InputFrame[] }
  | { t: "ping"; id: number; c: number };

// ---------------------------------------------------------------- server → client

export interface TickStats {
  /** Mean / p95 of the measured interval between server ticks (ms). */
  mean: number;
  p95: number;
  samples: number;
}

/** Who's in a match, for the names over their heads. Set by the server from each account, so a dev colour can't be faked. */
export interface PlayerPlate {
  slot: number;
  /** The account's username (or a guest's "Guest ABCD"). */
  name: string;
  role: "player" | "dev" | "admin";
  /** The character fighting, when it's an account character. */
  character?: string;
  level?: number;
}

export type ServerMessage =
  | { t: "welcome"; you: number; room: string; tickHz: number }
  | { t: "players"; players: PlayerPlate[] }
  | { t: "waiting"; players: number }
  | {
      t: "snap";
      tick: number;
      /** Highest input seq the server has applied for the receiving player. */
      ack: number;
      /** Inputs buffered on the server for the receiving player (for latency tuning). */
      queued: number;
      /** Full authoritative state (events stripped; see `ev`). */
      state: PackedState;
      /** Events from the last few ticks, so a dropped snapshot doesn't lose hits. Dedupe by tick. */
      ev: [number, SimEvent[]][];
      stats: TickStats;
    }
  | { t: "pong"; id: number; c: number }
  | { t: "opponent"; status: "disconnected" | "reconnected"; grace: number }
  | { t: "end"; winner: number; reason: "ko" | "forfeit" }
  /** Server-granted rewards after a match. `guest` = not signed in, nothing paid. */
  | {
      t: "rewards";
      guest: boolean;
      gold: number;
      xp: number;
      level: number;
      /** Ranked: the new rating. */
      rating?: number;
      /** Horde runs: wave reached and materials gained. */
      wave?: number;
      drops?: Record<string, number>;
    }
  | { t: "error"; message: string };

// ---------------------------------------------------------------- matchmaker

export type MatchmakerClientMessage = { t: "queue"; mode?: "casual" | "ranked"; characterId?: string } | { t: "leave" };
export type MatchmakerServerMessage =
  | { t: "queued"; waiting: number; mode?: "casual" | "ranked"; value?: number; window?: number }
  | { t: "matched"; room: string; mode?: "casual" | "ranked" }
  | { t: "error"; message: string };

// ---------------------------------------------------------------- snapshot packing

/**
 * Snapshots carry the full state, but loadouts are deduplicated into a table: a horde wave has
 * up to 25 enemies sharing a handful of loadouts. Lossless, so client prediction can re-simulate.
 */
export interface PackedState extends Omit<SimState, "fighters"> {
  fighters: (Omit<Fighter, "loadout"> & { loadout: number })[];
  loadouts: FighterLoadout[];
}

export function packState(state: SimState): PackedState {
  const table: FighterLoadout[] = [];
  const index = new Map<string, number>();
  const fighters = state.fighters.map((f) => {
    const key = JSON.stringify(f.loadout);
    let i = index.get(key);
    if (i === undefined) {
      i = table.length;
      table.push(f.loadout);
      index.set(key, i);
    }
    return { ...f, loadout: i };
  });
  return { ...state, fighters, loadouts: table };
}

export function unpackState(p: PackedState): SimState {
  const { loadouts, ...rest } = p;
  return {
    ...rest,
    fighters: p.fighters.map((f) => ({ ...f, loadout: structuredClone(loadouts[f.loadout] as FighterLoadout) })),
  };
}

export function encode(msg: ClientMessage | ServerMessage | MatchmakerClientMessage | MatchmakerServerMessage): string {
  return JSON.stringify(msg, roundReplacer);
}

/** Trim floats in snapshots to 3 decimals: keeps messages small with no visible loss. */
function roundReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "number" && !Number.isInteger(value)) return Math.round(value * 1000) / 1000;
  return value;
}

export function decodeServer(raw: string): ServerMessage | null {
  try {
    const m = JSON.parse(raw) as ServerMessage;
    return m && typeof m === "object" && typeof m.t === "string" ? m : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- validation (server side, untrusted input)

const clampInt = (v: unknown, lo: number, hi: number): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0;
  return Math.max(lo, Math.min(hi, n));
};

export function sanitizeInput(raw: unknown): InputFrame | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.seq !== "number" || !Number.isFinite(r.seq) || r.seq < 1) return null;
  return {
    seq: Math.trunc(r.seq),
    mx: clampInt(r.mx, -127, 127),
    my: clampInt(r.my, -127, 127),
    yaw: clampInt(r.yaw, 0, 65535),
    buttons: clampInt(r.buttons, 0, 255),
    swap: clampInt(r.swap, 0, 4),
  };
}

export function sanitizeLoadout(raw: unknown): FighterLoadout | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.cls !== "string" || !(r.cls in CLASSES)) return null;
  if (typeof r.armor !== "string" || !ARMOR_CHOICES.includes(r.armor as ArmorChoice)) return null;
  if (!Array.isArray(r.sets) || r.sets.length < 1 || r.sets.length > 4) return null;
  const sets: HandSet[] = [];
  for (const s of r.sets) {
    if (!Array.isArray(s) || s.length !== 2) return null;
    const pick = (v: unknown): ItemId | null => (typeof v === "string" && v in ITEMS ? (v as ItemId) : null);
    sets.push([pick(s[0]), pick(s[1])]);
  }
  // Traits and metal tiers are never accepted from clients: the server resolves them from D1.
  const tint = typeof r.tint === "number" && Number.isInteger(r.tint) ? Math.max(0, Math.min(7, r.tint)) : undefined;
  const school =
    r.cls === "sorcerer" && typeof r.school === "string" && SPELL_SCHOOL_IDS.includes(r.school as SpellSchool)
      ? (r.school as SpellSchool)
      : undefined;
  return {
    cls: r.cls as ClassId,
    armor: r.armor as ArmorChoice,
    sets,
    ...(tint === undefined ? {} : { tint }),
    ...(school ? { school } : {}),
  };
}

export function decodeClient(raw: string): ClientMessage | null {
  if (raw.length > 8192) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  switch (r.t) {
    case "hello": {
      const loadout = sanitizeLoadout(r.loadout);
      if (!loadout) return null;
      const characterId =
        typeof r.characterId === "string" && /^[\w-]{1,64}$/.test(r.characterId) ? r.characterId : undefined;
      const startWave = typeof r.startWave === "number" ? clampInt(r.startWave, 1, 200) : undefined;
      return { t: "hello", v: clampInt(r.v, 0, 1000), loadout, characterId, startWave };
    }
    case "input": {
      if (!Array.isArray(r.frames)) return null;
      const frames = r.frames
        .slice(-MAX_INPUTS_PER_MESSAGE)
        .map(sanitizeInput)
        .filter((f): f is InputFrame => f !== null);
      return { t: "input", frames };
    }
    case "ping":
      return { t: "ping", id: clampInt(r.id, 0, 2 ** 31), c: typeof r.c === "number" ? r.c : 0 };
    default:
      return null;
  }
}

// ---------------------------------------------------------------- room names

const ROOM_ADJECTIVES = [
  "brave",
  "soggy",
  "grumpy",
  "sneaky",
  "spicy",
  "tiny",
  "loud",
  "moist",
  "dusty",
  "fancy",
  "jolly",
  "salty",
  "rusty",
  "smug",
  "wobbly",
  "cursed",
  "gilded",
  "sleepy",
  "feral",
  "polite",
  "crispy",
  "noble",
  "shiny",
  "stern",
];
const ROOM_NOUNS = [
  "goblin",
  "lute",
  "teapot",
  "badger",
  "anvil",
  "turnip",
  "wizard",
  "mimic",
  "gnome",
  "dragon",
  "bard",
  "skeleton",
  "potato",
  "cleric",
  "kobold",
  "owlbear",
  "tankard",
  "crown",
  "griffin",
  "pickle",
  "rogue",
  "paladin",
  "toad",
  "duck",
];

/**
 * Human-readable room name, e.g. "grumpy-moist-badger-4821" (or "horde-…" with a prefix). Two adjectives, a noun and
 * four digits give ~124M names, plenty to keep concurrent quick matches apart. Safe for PartyServer room ids.
 */
export function roomName(prefix = "", rand: () => number = Math.random): string {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)] as T;
  const a = pick(ROOM_ADJECTIVES);
  let b = pick(ROOM_ADJECTIVES);
  if (b === a) b = pick(ROOM_ADJECTIVES);
  const name = `${a}-${b}-${pick(ROOM_NOUNS)}-${1000 + Math.floor(rand() * 9000)}`;
  return prefix ? `${prefix}-${name}` : name;
}
