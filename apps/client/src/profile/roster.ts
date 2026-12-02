import {
  ARMOR_CHOICES,
  type ArmorChoice,
  type ArmorWeight,
  CLASSES,
  type ClassId,
  ITEM_IDS,
  type ItemId,
  MAX_CHARACTERS,
  type SpellSchool,
  TRAITS,
  type TraitId,
  xpToNext,
} from "@edgewrath/content";
import type { FighterLoadout } from "@edgewrath/sim";
import { api, type Me, type ServerCharacter, type ServerConfig, type StoredLoadout } from "./api.js";

const OFFLINE_CONFIG: ServerConfig & { online: boolean } = {
  discord: false,
  google: false,
  password: false,
  reports: false,
  email: false,
  devLogin: false,
  online: false,
};

/**
 * One interface over the two places characters live: local guest saves (offline, no economy)
 * and the signed-in account on the server (stash, gold, server-paid rewards).
 */

export interface InvEntry {
  key: string;
  kind: "item" | "armor";
  base: ItemId | ArmorWeight;
  tier: number;
  sellPrice?: number;
  /** Mythic material (e.g. "dragonscale"). */
  material?: string | null;
}

export interface GearState {
  armor: string | null;
  sets: [string | null, string | null][];
}

export interface CharacterView {
  id: string;
  name: string;
  cls: ClassId;
  trait?: TraitId;
  tint: number;
  /** Sorcerer magic school. */
  school?: SpellSchool;
  level: number;
  xp: number;
  xpToNext: number;
  wins: number;
  losses: number;
  gear: GearState;
  skills: { casual: string[]; ranked: string[] };
  /** Casual points available (level, cap 20; offline guests get a 20-point sandbox). */
  skillPoints: number;
  respecCost: number;
  gearScore?: number;
}

export interface NewCharacterInput {
  name: string;
  cls: ClassId;
  trait: TraitId;
  armor: ArmorChoice;
  tint: number;
  school?: SpellSchool;
}

export interface Roster {
  readonly mode: "guest" | "account";
  list(): CharacterView[];
  last(): CharacterView | null;
  inventory(): InvEntry[];
  create(c: NewCharacterInput): Promise<CharacterView>;
  saveGear(id: string, gear: GearState): Promise<CharacterView>;
  remove(id: string): Promise<void>;
  touch(id: string): void;
  saveSkills(id: string, skills: { casual?: string[]; ranked?: string[] }): Promise<CharacterView>;
  respec(id: string): Promise<CharacterView>;
  /** Local, cosmetic win/loss record (guest only; the server records account matches). */
  record(id: string, won: boolean): void;
}

export const MAX_SLOTS = MAX_CHARACTERS;

/** Resolve a gear state against an inventory into the sim's loadout (mirrors the server's resolver). */
export function resolveGear(
  c: Pick<CharacterView, "cls" | "trait" | "tint" | "school"> & { skills?: CharacterView["skills"] },
  gear: GearState,
  inv: InvEntry[],
): FighterLoadout {
  const byKey = new Map(inv.map((e) => [e.key, e]));
  const tiers: Partial<Record<ItemId, number>> = {};
  const sets = gear.sets.map((s) =>
    s.map((k) => {
      const e = k ? byKey.get(k) : undefined;
      if (e?.kind !== "item") return null;
      const base = e.base as ItemId;
      tiers[base] = Math.max(tiers[base] ?? 0, e.tier);
      return base;
    }),
  ) as [ItemId | null, ItemId | null][];
  const a = gear.armor ? byKey.get(gear.armor) : undefined;
  return {
    cls: c.cls,
    armor: a && a.kind === "armor" ? (a.base as ArmorWeight) : "none",
    armorTier: a?.tier ?? 0,
    ...(a?.material === "dragonscale" ? { armorMythic: "dragonscale" as const } : {}),
    sets,
    tiers,
    trait: c.trait,
    tint: c.tint,
    ...(c.cls === "sorcerer" && c.school ? { school: c.school } : {}),
    skills: c.skills?.casual ?? [],
  };
}

const LAST_KEY = "edgewrath.lastCharacter";

// ---------------------------------------------------------------- guest

interface LocalProfile {
  id: string;
  name: string;
  cls: ClassId;
  trait?: TraitId;
  tint?: number;
  school?: SpellSchool;
  armor: ArmorChoice;
  sets: (ItemId | null)[][];
  skills?: string[];
  createdAt: number;
  lastPlayed: number;
  wins: number;
  losses: number;
}

const LOCAL_KEY = "edgewrath.characters.v1";
const GUEST_INV: InvEntry[] = [
  ...ITEM_IDS.map((b) => ({ key: `item:${b}`, kind: "item" as const, base: b, tier: 0 })),
  ...ARMOR_CHOICES.filter((a): a is ArmorWeight => a !== "none").map((b) => ({
    key: `armor:${b}`,
    kind: "armor" as const,
    base: b,
    tier: 0,
  })),
];

export class GuestRoster implements Roster {
  readonly mode = "guest";

  private read(): LocalProfile[] {
    try {
      const list = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") as LocalProfile[];
      return list.filter((p) => p && p.cls in CLASSES).sort((a, b) => b.lastPlayed - a.lastPlayed);
    } catch {
      return [];
    }
  }

  private write(list: LocalProfile[]): void {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, MAX_SLOTS)));
  }

  private view(p: LocalProfile): CharacterView {
    return {
      id: p.id,
      name: p.name,
      cls: p.cls,
      trait: p.trait && p.trait in TRAITS ? p.trait : undefined,
      tint: p.tint ?? 0,
      ...(p.school ? { school: p.school } : {}),
      level: 1,
      xp: 0,
      xpToNext: xpToNext(1),
      wins: p.wins,
      losses: p.losses,
      skills: { casual: p.skills ?? [], ranked: [] },
      skillPoints: 20,
      respecCost: 0,
      gear: {
        armor: p.armor === "none" ? null : `armor:${p.armor}`,
        sets: Array.from({ length: 4 }, (_, i) => {
          const s = p.sets[i] ?? [null, null];
          return [s[0] ? `item:${s[0]}` : null, s[1] ? `item:${s[1]}` : null] as [string | null, string | null];
        }),
      },
    };
  }

  list(): CharacterView[] {
    return this.read().map((p) => this.view(p));
  }

  last(): CharacterView | null {
    const id = localStorage.getItem(LAST_KEY);
    const list = this.list();
    return list.find((p) => p.id === id) ?? list[0] ?? null;
  }

  inventory(): InvEntry[] {
    return GUEST_INV;
  }

  async create(c: NewCharacterInput): Promise<CharacterView> {
    const list = this.read();
    if (list.length >= MAX_SLOTS) throw new Error("All 5 slots are full.");
    const now = Date.now();
    const p: LocalProfile = {
      id: `c-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      name: c.name,
      cls: c.cls,
      trait: c.trait,
      tint: c.tint,
      ...(c.cls === "sorcerer" && c.school ? { school: c.school } : {}),
      armor: c.armor,
      sets: CLASSES[c.cls].defaultSets.map((s) => [s[0], s[1]]),
      createdAt: now,
      lastPlayed: now,
      wins: 0,
      losses: 0,
    };
    this.write([p, ...list]);
    localStorage.setItem(LAST_KEY, p.id);
    return this.view(p);
  }

  async saveGear(id: string, gear: GearState): Promise<CharacterView> {
    const list = this.read();
    const p = list.find((x) => x.id === id);
    if (!p) throw new Error("Character not found.");
    const base = (k: string | null) => (k ? (k.split(":")[1] ?? null) : null);
    p.armor = (base(gear.armor) as ArmorChoice | null) ?? "none";
    p.sets = gear.sets.map((s) => [base(s[0]) as ItemId | null, base(s[1]) as ItemId | null]);
    p.lastPlayed = Date.now();
    this.write(list);
    return this.view(p);
  }

  async remove(id: string): Promise<void> {
    this.write(this.read().filter((p) => p.id !== id));
  }

  async saveSkills(id: string, skills: { casual?: string[] }): Promise<CharacterView> {
    const list = this.read();
    const p = list.find((x) => x.id === id);
    if (!p) throw new Error("Character not found.");
    if (skills.casual) p.skills = skills.casual;
    this.write(list);
    return this.view(p);
  }

  async respec(id: string): Promise<CharacterView> {
    return this.saveSkills(id, { casual: [] });
  }

  touch(id: string): void {
    const list = this.read();
    const p = list.find((x) => x.id === id);
    if (p) {
      p.lastPlayed = Date.now();
      this.write(list);
    }
    localStorage.setItem(LAST_KEY, id);
  }

  record(id: string, won: boolean): void {
    const list = this.read();
    const p = list.find((x) => x.id === id);
    if (!p) return;
    if (won) p.wins++;
    else p.losses++;
    this.write(list);
  }
}

// ---------------------------------------------------------------- account

function fromServer(c: ServerCharacter): CharacterView {
  return {
    id: c.id,
    name: c.name,
    cls: c.cls,
    trait: c.trait,
    tint: c.appearance?.tint ?? 0,
    ...(c.appearance?.school ? { school: c.appearance.school as SpellSchool } : {}),
    level: c.level,
    xp: c.xp,
    xpToNext: c.xpToNext,
    wins: c.wins,
    losses: c.losses,
    gear: { armor: c.loadout.armor, sets: c.loadout.sets },
    skills: c.skills ?? { casual: [], ranked: [] },
    skillPoints: c.skillPoints ?? Math.min(20, c.level),
    respecCost: c.respecCost ?? 50 * c.level,
    gearScore: c.gearScore,
  };
}

export class AccountRoster implements Roster {
  readonly mode = "account";
  constructor(private account: Account) {}

  private get me(): Me {
    if (!this.account.me) throw new Error("Not signed in.");
    return this.account.me;
  }

  list(): CharacterView[] {
    return this.me.characters.map(fromServer);
  }

  last(): CharacterView | null {
    const id = localStorage.getItem(LAST_KEY);
    const list = this.list();
    return list.find((p) => p.id === id) ?? list[0] ?? null;
  }

  inventory(): InvEntry[] {
    return this.me.stash.map((s) => ({
      key: s.id,
      kind: s.kind,
      base: s.base as ItemId | ArmorWeight,
      tier: s.tier,
      sellPrice: s.sellPrice,
      material: s.material ?? null,
    }));
  }

  async create(c: NewCharacterInput): Promise<CharacterView> {
    const r = await api.createCharacter({
      name: c.name,
      cls: c.cls,
      trait: c.trait,
      armor: c.armor,
      appearance: c.cls === "sorcerer" && c.school ? { tint: c.tint, school: c.school } : { tint: c.tint },
    });
    this.account.me = r.me;
    localStorage.setItem(LAST_KEY, r.character.id);
    return fromServer(r.character);
  }

  async saveGear(id: string, gear: GearState): Promise<CharacterView> {
    const r = await api.saveLoadout(id, gear as StoredLoadout);
    await this.account.refresh();
    return fromServer(r.character);
  }

  async remove(id: string): Promise<void> {
    this.account.me = await api.deleteCharacter(id);
  }

  async saveSkills(id: string, skills: { casual?: string[]; ranked?: string[] }): Promise<CharacterView> {
    const r = await api.saveSkills(id, skills);
    await this.account.refresh();
    return fromServer(r.character);
  }

  async respec(id: string): Promise<CharacterView> {
    const r = await api.respec(id);
    this.account.me = r.me;
    const c = r.me.characters.find((x) => x.id === id);
    if (!c) throw new Error("Character not found.");
    return fromServer(c);
  }

  touch(id: string): void {
    localStorage.setItem(LAST_KEY, id);
  }

  record(): void {
    /* the MatchRoom records account matches */
  }
}

// ---------------------------------------------------------------- session

export class Account {
  me: Me | null = null;
  config: ServerConfig & { online: boolean } = { ...OFFLINE_CONFIG };
  private guest = new GuestRoster();
  private acct = new AccountRoster(this);
  private listeners = new Set<() => void>();

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get roster(): Roster {
    return this.me ? this.acct : this.guest;
  }

  /** Probe the API, restore the session, honour ?devUser= in dev. Never throws: falls back to guest. */
  async init(devUser?: string | null): Promise<void> {
    try {
      const cfg = await api.config();
      this.config = { ...cfg, online: true };
    } catch {
      this.config = { ...OFFLINE_CONFIG };
      return;
    }
    try {
      if (devUser && this.config.devLogin) this.me = await api.devLogin(devUser);
      else this.me = (await api.session()).me;
    } catch {
      this.me = null;
    }
    this.emit();
  }

  async refresh(): Promise<void> {
    try {
      this.me = await api.me();
    } catch {
      this.me = null;
    }
    this.emit();
  }

  /** Guest mode: a server account with no sign-in, kept by a long-lived cookie. */
  async playAsGuest(): Promise<void> {
    this.me = await api.guest();
    this.emit();
  }

  async register(username: string, password: string, invite?: string): Promise<void> {
    this.me = await api.register(username, password, invite);
    this.emit();
  }

  async login(username: string, password: string, invite?: string): Promise<void> {
    this.me = await api.login(username, password, invite);
    this.emit();
  }

  /** Replace the cached account after a call that returns it (password changes). */
  set(me: Me): void {
    this.me = me;
    this.emit();
  }

  async devLogin(name: string): Promise<void> {
    this.me = await api.devLogin(name);
    this.emit();
  }

  async logout(): Promise<void> {
    try {
      await api.logout();
    } finally {
      this.me = null;
      this.emit();
    }
  }

  setWallet(w: Me["wallet"]): void {
    if (this.me) this.me.wallet = w;
    this.emit();
  }
}
