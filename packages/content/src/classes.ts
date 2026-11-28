import type { ArmorChoice } from "./armor.js";
import type { ItemCategory, ItemId } from "./items.js";

export type ClassId = "barbarian" | "sorcerer";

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

export const SORCERY = {
  max: 6,
  start: 3,
  regenInterval: 5,
  cost: { none: 0, quicken: 1, twin: 2, empower: 2 } as Readonly<Record<Metamagic, number>>,
  quickenWindupMul: 0.5,
  empowerDamageMul: 1.5,
  twinSpread: (8 * Math.PI) / 180,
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
};

export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];
