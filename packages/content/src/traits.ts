/** Character-creation traits: pick one, get a perk and a flaw (PRD §6.6). */
export type TraitId = "glassJaw" | "gymRat" | "cowardlyLegs" | "thickSkull" | "lucky" | "loudmouth";

export interface TraitMods {
  maxStaminaMul?: number;
  maxHpAdd?: number;
  staminaRegenMul?: number;
  dodgeDistanceMul?: number;
  damageMul?: number;
  poiseMul?: number;
  poiseDamageTakenMul?: number;
  moveSpeedMul?: number;
  critChance?: number;
  /** Cosmetic: fumble animation frequency multiplier. */
  fumbleVisualMul?: number;
  /** Taunting restores this much stamina (with a cooldown). */
  tauntStamina?: number;
  /** The opponent sees your class resource meter. */
  revealResource?: boolean;
}

export interface TraitDef {
  id: TraitId;
  name: string;
  perk: string;
  flaw: string;
  mods: TraitMods;
}

export const TAUNT = { duration: 1.2, cooldown: 6 } as const;

export const TRAITS: Record<TraitId, TraitDef> = {
  glassJaw: {
    id: "glassJaw",
    name: "Glass Jaw",
    perk: "+15% max stamina",
    flaw: "+25% poise damage taken",
    mods: { maxStaminaMul: 1.15, poiseDamageTakenMul: 1.25 },
  },
  gymRat: {
    id: "gymRat",
    name: "Gym Rat",
    perk: "+10 max HP",
    flaw: "−10% stamina regen",
    mods: { maxHpAdd: 10, staminaRegenMul: 0.9 },
  },
  cowardlyLegs: {
    id: "cowardlyLegs",
    name: "Cowardly Legs",
    perk: "+20% dodge distance",
    flaw: "−10% damage",
    mods: { dodgeDistanceMul: 1.2, damageMul: 0.9 },
  },
  thickSkull: {
    id: "thickSkull",
    name: "Thick Skull",
    perk: "+20% poise",
    flaw: "−8% move speed",
    mods: { poiseMul: 1.2, moveSpeedMul: 0.92 },
  },
  lucky: {
    id: "lucky",
    name: "Lucky",
    perk: "Crit chance 8%",
    flaw: "Fumble animation plays 3× as often (cosmetic)",
    mods: { critChance: 0.08, fumbleVisualMul: 3 },
  },
  loudmouth: {
    id: "loudmouth",
    name: "Loudmouth",
    perk: "Taunting restores 10 stamina (6 s cooldown)",
    flaw: "The opponent sees your resource meter",
    mods: { tauntStamina: 10, revealResource: true },
  },
};

export const TRAIT_IDS = Object.keys(TRAITS) as TraitId[];

export const TAUNT_LINES = [
  "Is that your best? Asking for a friend.",
  "I've had scarier breakfasts.",
  "Roll for courage!",
  "My grandmother hits harder. She's a Barbarian.",
  "Nice armor. Did it come with instructions?",
];
