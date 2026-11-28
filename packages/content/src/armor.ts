/** Armor weight profiles (PRD §3.4 / §6.3). */
export type ArmorWeight = "light" | "medium" | "heavy";
export type DodgeType = "roll" | "sidestep" | "shoulder";

export interface WeightProfile {
  id: ArmorWeight;
  name: string;
  moveSpeedMul: number;
  staminaRegenMul: number;
  poise: number;
  damageReduction: number;
  dodge: DodgeType;
  dodgeDistance: number;
  dodgeDuration: number;
}

export const ARMOR_WEIGHTS: Record<ArmorWeight, WeightProfile> = {
  light: {
    id: "light",
    name: "Light",
    moveSpeedMul: 1.0,
    staminaRegenMul: 1.2,
    poise: 30,
    damageReduction: 0.1,
    dodge: "roll",
    dodgeDistance: 4,
    dodgeDuration: 0.5,
  },
  medium: {
    id: "medium",
    name: "Medium",
    moveSpeedMul: 0.9,
    staminaRegenMul: 1.0,
    poise: 50,
    damageReduction: 0.2,
    dodge: "sidestep",
    dodgeDistance: 2.5,
    dodgeDuration: 0.3,
  },
  heavy: {
    id: "heavy",
    name: "Heavy",
    moveSpeedMul: 0.8,
    staminaRegenMul: 0.85,
    poise: 75,
    damageReduction: 0.35,
    dodge: "shoulder",
    dodgeDistance: 2,
    dodgeDuration: 0.35,
  },
};

/** "none" = armor slot empty. */
export type ArmorChoice = ArmorWeight | "none";

/** Barbarian unarmored defense (PRD §6.5): 15% reduction plus Light mobility. */
export const UNARMORED_BARBARIAN_REDUCTION = 0.15;

/** Comedic M1 armor set names, shown in the loadout menu. */
export const ARMOR_NAMES: Record<ArmorChoice, string> = {
  none: "Birthday Suit",
  light: "Iron Dad Jeans of Fortitude",
  medium: "Iron Sensible Cardigan",
  heavy: "Iron Full Plate (Slightly Rusty)",
};

export const ARMOR_CHOICES: ArmorChoice[] = ["none", "light", "medium", "heavy"];
