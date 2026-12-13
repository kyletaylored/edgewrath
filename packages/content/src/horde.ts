import type { ItemId } from "./items.js";

/** Horde mode content (PRD §3.6, §6.8). */

export type EnemyId =
  | "skeletonGrunt"
  | "skeletonArcher"
  | "goblinBrute"
  | "giantSkeleton"
  | "goblinKing"
  | "boneSorcerer"
  | "dragon";

export type EnemyAi = "melee" | "ranged" | "brute" | "boss";

export interface EnemyDef {
  id: EnemyId;
  name: string;
  hp: number;
  poise: number;
  /** Move speed multiplier on the 5 m/s base. */
  speed: number;
  damageReduction: number;
  /** Body radius (m). Normal fighters are 0.45. */
  radius: number;
  items: [ItemId | null, ItemId | null];
  ai: EnemyAi;
  boss: boolean;
  flavor: string;
}

export const ENEMIES: Record<EnemyId, EnemyDef> = {
  skeletonGrunt: {
    id: "skeletonGrunt",
    name: "Skeleton Grunt",
    hp: 28,
    poise: 20,
    speed: 0.938,
    damageReduction: 0,
    radius: 0.42,
    items: [null, "boneBlade"],
    ai: "melee",
    boss: false,
    flavor: "Unionized. On break, technically.",
  },
  skeletonArcher: {
    id: "skeletonArcher",
    name: "Skeleton Archer",
    hp: 20,
    poise: 12,
    speed: 0.875,
    damageReduction: 0,
    radius: 0.42,
    items: [null, "boneBow"],
    ai: "ranged",
    boss: false,
    flavor: "Can't aim. Doesn't need to.",
  },
  goblinBrute: {
    id: "goblinBrute",
    name: "Goblin Brute",
    hp: 55,
    poise: 70,
    speed: 0.688,
    damageReduction: 0.1,
    radius: 0.55,
    items: [null, "goblinClub"],
    ai: "brute",
    boss: false,
    flavor: "Slow, angry, and extremely load-bearing.",
  },
  giantSkeleton: {
    id: "giantSkeleton",
    name: "Giant Skeleton",
    hp: 260,
    poise: 160,
    speed: 0.75,
    damageReduction: 0.15,
    radius: 0.85,
    items: [null, "bossCleaver"],
    ai: "boss",
    boss: true,
    flavor: "Drank all its milk. Look where that got it.",
  },
  goblinKing: {
    id: "goblinKing",
    name: "Goblin King",
    hp: 340,
    poise: 180,
    speed: 0.875,
    damageReduction: 0.2,
    radius: 0.75,
    items: [null, "goblinClub"],
    ai: "boss",
    boss: true,
    flavor: "Crown: stolen. Throne: also stolen. Attitude: earned.",
  },
  boneSorcerer: {
    id: "boneSorcerer",
    name: "Bone Sorcerer",
    hp: 300,
    poise: 120,
    speed: 0.812,
    damageReduction: 0.1,
    radius: 0.7,
    items: [null, "boneStaff"],
    ai: "boss",
    boss: true,
    flavor: "Studied necromancy. Failed the bedside-manner module.",
  },
  dragon: {
    id: "dragon",
    name: "The Dragon",
    hp: 900,
    poise: 400,
    speed: 0.625,
    damageReduction: 0.25,
    radius: 1.6,
    items: ["dragonBreath", "dragonBite"],
    ai: "boss",
    boss: true,
    flavor: "Lives in a cave. Hoards things. Hates you specifically.",
  },
};

export const HORDE = {
  maxAlive: 25,
  scalingPerWave: 0.08,
  spawnInterval: 0.55,
  introTime: 3,
  blessingTimeout: 20,
  cycleLength: 20,
  waveHealPct: 0.15,
  goldPerWave: 10,
  xpPerWave: 20,
} as const;

/** Enemies in wave n (PRD §6.8): 3 + 2n, n = position within the 20-wave cycle. */
export function waveEnemyCount(wave: number): number {
  return 3 + 2 * cycleWave(wave);
}

export function cycleWave(wave: number): number {
  return ((wave - 1) % HORDE.cycleLength) + 1;
}

/** HP and damage multiplier: +8% per wave, compounding, carried over after wave 20. */
export function waveScale(wave: number): number {
  return (1 + HORDE.scalingPerWave) ** (wave - 1);
}

export function bossForWave(wave: number): EnemyId | null {
  const n = cycleWave(wave);
  if (n === 5) return "giantSkeleton";
  if (n === 10) return "goblinKing";
  if (n === 15) return "boneSorcerer";
  if (n === 20) return "dragon";
  return null;
}

export type GemId = "ruby" | "sapphire" | "onyx";
export const GEMS: Record<GemId, { name: string; effect: string }> = {
  ruby: { name: "Ruby", effect: "Fire resistance (socketing arrives later)" },
  sapphire: { name: "Sapphire", effect: "Stamina regen (socketing arrives later)" },
  onyx: { name: "Onyx", effect: "Lifesteal on parry (socketing arrives later)" },
};
export const GEM_IDS = Object.keys(GEMS) as GemId[];

export type MaterialId = GemId | "dragonscale";

/** Boss drops (PRD §6.8). */
export const BOSS_DROPS: Record<EnemyId, { gems?: number; dragonscale?: number } | undefined> = {
  skeletonGrunt: undefined,
  skeletonArcher: undefined,
  goblinBrute: undefined,
  giantSkeleton: { gems: 1 },
  goblinKing: { gems: 2 },
  boneSorcerer: { gems: 3 },
  dragon: { dragonscale: 5 },
};

/** Mythic crafting at the blacksmith (PRD §6.7). */
export const MYTHIC = {
  dragonscale: {
    name: "Dragonscale",
    cost: { dragonscale: 10, gold: 2000 },
    /** Mythic armor counts as tier 4 for damage reduction. */
    tier: 4,
    /** Fraction of the weight class's speed/regen penalties removed. */
    penaltyReduction: 0.5,
    setBonus: { maxHpMul: 1.1, burnImmune: true },
    setBonusText: "Dragon's Hide: +10% max HP, immune to burning",
  },
} as const;
export type MythicId = keyof typeof MYTHIC;

// ---------------------------------------------------------------- blessings

export type BlessingId =
  | "beeBolts"
  | "bigHead"
  | "caffeinated"
  | "glassCannon"
  | "vampireLite"
  | "bouncyCastle"
  | "spicy"
  | "snackBreak";

export interface BlessingDef {
  id: BlessingId;
  name: string;
  text: string;
  damageMul?: number;
  staminaRegenMul?: number;
  maxHpMul?: number;
  dodgeDistanceMul?: number;
  healPerHit?: number;
  burn?: { damage: number; duration: number };
  homing?: boolean;
  healNowPct?: number;
  /** Cosmetic head scale. */
  bigHead?: boolean;
  /** Can be offered again after being taken. */
  repeatable?: boolean;
}

export const BLESSINGS: Record<BlessingId, BlessingDef> = {
  beeBolts: {
    id: "beeBolts",
    name: "Bee Bolts",
    text: "Your bolts become homing bees that curve into the nearest foe.",
    homing: true,
  },
  bigHead: {
    id: "bigHead",
    name: "Big Head Mode",
    text: "+20% damage, and your head is huge (hitbox unchanged).",
    damageMul: 1.2,
    bigHead: true,
  },
  caffeinated: {
    id: "caffeinated",
    name: "Caffeinated",
    text: "+30% stamina regen. Jittery, but fast.",
    staminaRegenMul: 1.3,
  },
  glassCannon: {
    id: "glassCannon",
    name: "Glass Cannon",
    text: "+40% damage, −30% max HP. Fragile? Yes. Fun? Also yes.",
    damageMul: 1.4,
    maxHpMul: 0.7,
  },
  vampireLite: {
    id: "vampireLite",
    name: "Vampire Lite",
    text: "Heal 3 HP per hit. Sparkling sold separately.",
    healPerHit: 3,
  },
  bouncyCastle: {
    id: "bouncyCastle",
    name: "Bouncy Castle",
    text: "+50% dodge distance. Boing.",
    dodgeDistanceMul: 1.5,
  },
  spicy: { id: "spicy", name: "Spicy", text: "Hits burn for 4 damage over 2 s.", burn: { damage: 4, duration: 2 } },
  snackBreak: {
    id: "snackBreak",
    name: "Snack Break",
    text: "Heal 30% of max HP right now. Crumbs everywhere.",
    healNowPct: 0.3,
    repeatable: true,
  },
};
export const BLESSING_IDS = Object.keys(BLESSINGS) as BlessingId[];
