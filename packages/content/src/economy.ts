import type { ArmorWeight } from "./armor.js";
import type { ClassId } from "./classes.js";
import type { ItemId } from "./items.js";

/** Metal tiers (PRD §3.4). Index = tier. */
export const TIERS = ["Iron", "Steel", "Silversteel", "Starmetal"] as const;
export type Tier = 0 | 1 | 2 | 3;
export const MAX_TIER: Tier = 3;

/** Each tier above Iron: +10% item damage, or +5% armor damage reduction (PRD §6.7). */
export const TIER_DAMAGE_BONUS = 0.1;
export const TIER_ARMOR_DR_BONUS = 0.05;

/**
 * Prices by tier. PRD gives Steel and up; Iron is the starter tier, sold cheaply in the
 * core stock so a fresh character can replace lost basics (decision D-050).
 */
export const WEAPON_PRICES: readonly number[] = [40, 100, 300, 800];
export const ARMOR_PRICES: readonly number[] = [80, 200, 600, 1500];
export const GEM_PRICE = 150;
export const GEM_SOCKETS: readonly number[] = [0, 1, 2, 3];
export const SELL_BACK = 0.5;

export const STARTING_GOLD = 100;
export const MAX_CHARACTERS = 5;
export const LEVEL_CAP = 20;
export const xpToNext = (level: number): number => 100 * level;
export const respecCost = (level: number): number => 50 * level;

export const PVP_REWARDS = {
  win: { gold: 50, xp: 100 },
  loss: { gold: 20, xp: 40 },
  perParry: 2,
  parryMax: 10,
  perFlawlessRound: 10,
} as const;

/** Free per character: Iron armor at the chosen weight plus two class-appropriate items (PRD §6.7). */
export const STARTER_ITEMS: Record<ClassId, readonly [ItemId, ItemId]> = {
  barbarian: ["axe", "sword"],
  sorcerer: ["staff", "sword"],
  bard: ["lute", "dagger"],
  paladin: ["sword", "shield"],
  rogue: ["dagger", "dagger"],
};

export type ShopKind = "item" | "armor";
export interface ShopEntry {
  /** Stable SKU, e.g. "item:sword:1" or "armor:heavy:2". */
  sku: string;
  kind: ShopKind;
  base: ItemId | ArmorWeight;
  tier: Tier;
  price: number;
}

export function skuOf(kind: ShopKind, base: string, tier: number): string {
  return `${kind}:${base}:${tier}`;
}

export function priceOf(kind: ShopKind, tier: number): number {
  return (kind === "armor" ? ARMOR_PRICES : WEAPON_PRICES)[tier] ?? 0;
}

const HAND_ITEMS: ItemId[] = [
  "sword",
  "axe",
  "greataxe",
  "shield",
  "staff",
  "pistol",
  "blunderbuss",
  "arquebus",
  "repeater",
  "flamethrower",
  "bomb",
  "dagger",
  "lute",
];
const WEIGHTS: ArmorWeight[] = ["light", "medium", "heavy"];

/** Core stock: every item and armor weight at Iron and Steel. */
export const CORE_STOCK: readonly ShopEntry[] = [
  ...HAND_ITEMS.flatMap((b) =>
    ([0, 1] as const).map((t) => ({
      sku: skuOf("item", b, t),
      kind: "item" as const,
      base: b,
      tier: t,
      price: priceOf("item", t),
    })),
  ),
  ...WEIGHTS.flatMap((b) =>
    ([0, 1] as const).map((t) => ({
      sku: skuOf("armor", b, t),
      kind: "armor" as const,
      base: b,
      tier: t,
      price: priceOf("armor", t),
    })),
  ),
];

/** Rotation pool: Silversteel and Starmetal of everything. */
const RARE_POOL: ShopEntry[] = [
  ...HAND_ITEMS.flatMap((b) =>
    ([2, 3] as const).map((t) => ({
      sku: skuOf("item", b, t),
      kind: "item" as const,
      base: b,
      tier: t,
      price: priceOf("item", t),
    })),
  ),
  ...WEIGHTS.flatMap((b) =>
    ([2, 3] as const).map((t) => ({
      sku: skuOf("armor", b, t),
      kind: "armor" as const,
      base: b,
      tier: t,
      price: priceOf("armor", t),
    })),
  ),
];

export const ROTATION_SIZE = 4;

/** Deterministic daily rotation: 4 rare items keyed by UTC day number (refreshes 00:00 UTC). */
export function rotationFor(utcDay: number): ShopEntry[] {
  let s = (utcDay * 2654435761) >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pool = [...RARE_POOL];
  const out: ShopEntry[] = [];
  while (out.length < ROTATION_SIZE && pool.length) {
    const i = Math.floor(rnd() * pool.length);
    const [e] = pool.splice(i, 1);
    if (e) out.push(e);
  }
  return out;
}

export function utcDay(ms: number): number {
  return Math.floor(ms / 86_400_000);
}

/** Gear Score (PRD §6.9): average tier across equipped slots, Iron = 1 … Starmetal = 4. */
export function gearScore(tiers: number[]): number {
  if (tiers.length === 0) return 1;
  return tiers.reduce((a, t) => a + t + 1, 0) / tiers.length;
}
