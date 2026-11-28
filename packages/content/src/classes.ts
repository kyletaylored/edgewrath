import type { ArmorChoice } from "./armor.js";
import type { ItemCategory, ItemId } from "./items.js";

export type ClassId = "barbarian" | "sorcerer" | "bard" | "paladin" | "rogue";

export type HandSet = readonly [ItemId | null, ItemId | null];

export interface ClassDef {
  id: ClassId;
  name: string;
  tagline: string;
  maxHp: number;
  proficientArmor: ReadonlyArray<ArmorChoice>;
  proficientCategories: ReadonlyArray<ItemCategory>;
  /** Default quick-swap sets (slots 1-4): [left, right]. null = empty hand. */
  defaultSets: ReadonlyArray<HandSet>;
  defaultArmor: ArmorChoice;
}

export const RAGE = {
  max: 100,
  perDamageDealt: 1,
  perDamageTaken: 1.5,
  duration: 8,
  damageMul: 1.25,
  damageReduction: 0.2,
  decayPerSec: 5,
  decayDelay: 5,
} as const;

export type Metamagic = "none" | "quicken" | "twin" | "empower";

export const METAMAGIC_CYCLE: readonly Metamagic[] = ["none", "quicken", "twin", "empower"];

/** Sorcerer magic schools: chosen at character creation, they color the magic and add one small rider. */
export type SpellSchool = "arcane" | "fire" | "frost" | "storm";
export const SPELL_SCHOOL_IDS: readonly SpellSchool[] = ["arcane", "fire", "frost", "storm"];
export const SPELL_SCHOOLS: Record<SpellSchool, { id: SpellSchool; name: string; text: string; color: string }> = {
  arcane: { id: "arcane", name: "Arcane", text: "Pure, reliable magic: +10% spell damage.", color: "#7fa8ff" },
  fire: {
    id: "fire",
    name: "Fire",
    text: "Spell hits set the target burning for 3 damage over 1.5 s.",
    color: "#ff8a3d",
  },
  frost: {
    id: "frost",
    name: "Frost",
    text: "Spell hits chill the target: −30% move speed for 1.5 s.",
    color: "#9fe6ff",
  },
  storm: { id: "storm", name: "Storm", text: "Spell hits stagger harder: +60% poise damage.", color: "#c9a2ff" },
};
export const SCHOOL_TUNING = {
  arcaneDamageMul: 1.1,
  fireBurn: { damage: 3, duration: 1.5 },
  frostChill: { duration: 1.5, speedMul: 0.7 },
  stormPoiseMul: 1.6,
} as const;

export const SORCERY = {
  max: 6,
  start: 3,
  regenInterval: 5,
  cost: { none: 0, quicken: 1, twin: 2, empower: 2 } as Readonly<Record<Metamagic, number>>,
  quickenWindupMul: 0.5,
  empowerDamageMul: 1.5,
  twinSpread: (8 * Math.PI) / 180,
} as const;

/** Bard: Inspiration (0–5), built by landing hits on the music's beat (PRD §6.5). */
export const INSPIRATION = {
  max: 5,
  bpm: 120,
  /** ±seconds around a beat that count as "on beat". */
  window: 0.1,
  mockeryCost: 2,
  mockeryRange: 12,
  anthemCost: 3,
  anthemDuration: 6,
  anthemDamageMul: 1.2,
} as const;

/** Paladin: Smite charges, Lay on Hands and an aura (PRD §6.5). */
export const PALADIN = {
  smiteCharges: 3,
  smiteDamage: 15,
  layOnHands: 25,
  auraRadius: 3,
  auraDamageReduction: 0.1,
} as const;

/** Rogue: Sneak attack, smoke bomb and poison (PRD §6.5). */
export const ROGUE = {
  sneakMul: 1.5,
  sneakWindow: 1,
  /** cos(angle) between the target's facing and the hit direction above which a hit is "from behind". */
  behindDot: 0.35,
  smokeCooldown: 12,
  smokeRadius: 8,
  smokeLockout: 2,
  poisonDamage: 6,
  poisonDuration: 3,
} as const;

export const CLASSES: Record<ClassId, ClassDef> = {
  barbarian: {
    id: "barbarian",
    name: "Barbarian",
    tagline: "Feelings? Converted to damage.",
    maxHp: 120,
    proficientArmor: ["none", "light"],
    proficientCategories: ["melee", "shield"],
    defaultSets: [
      ["axe", "sword"],
      ["greataxe", "greataxe"],
      ["shield", "axe"],
      ["pistol", "axe"],
    ],
    defaultArmor: "none",
  },
  sorcerer: {
    id: "sorcerer",
    name: "Sorcerer",
    tagline: "Born magic. Born fragile. Born smug.",
    maxHp: 85,
    proficientArmor: ["none", "light"],
    proficientCategories: ["focus"],
    defaultSets: [
      ["sword", "staff"],
      ["shield", "staff"],
      ["pistol", "staff"],
      ["greataxe", "greataxe"],
    ],
    defaultArmor: "light",
  },
  bard: {
    id: "bard",
    name: "Bard",
    tagline: "Plays to the beat. Fights to the beat. Won't stop talking.",
    maxHp: 95,
    proficientArmor: ["none", "light"],
    proficientCategories: ["instrument", "melee"],
    defaultSets: [
      ["dagger", "lute"],
      ["shield", "lute"],
      ["pistol", "lute"],
      ["sword", "dagger"],
    ],
    defaultArmor: "light",
  },
  paladin: {
    id: "paladin",
    name: "Paladin",
    tagline: "Righteous, armored, and slightly too pleased with itself.",
    maxHp: 110,
    proficientArmor: ["medium", "heavy"],
    proficientCategories: ["melee", "shield"],
    defaultSets: [
      ["shield", "sword"],
      ["greataxe", "greataxe"],
      ["shield", "axe"],
      ["pistol", "sword"],
    ],
    defaultArmor: "heavy",
  },
  rogue: {
    id: "rogue",
    name: "Rogue",
    tagline: "Was behind you the whole time. Rude, but effective.",
    maxHp: 90,
    proficientArmor: ["none", "light"],
    proficientCategories: ["melee"],
    defaultSets: [
      ["dagger", "dagger"],
      ["dagger", "sword"],
      ["pistol", "dagger"],
      ["shield", "dagger"],
    ],
    defaultArmor: "light",
  },
};

export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];
