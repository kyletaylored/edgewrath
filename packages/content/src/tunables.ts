/** Global combat tunables (PRD §6.3). Units: meters, seconds. */
export const TICK_HZ = 30;
export const TICK_DT = 1 / TICK_HZ;

export const ARENA_RADIUS = 12;
export const BODY_RADIUS = 0.45;

export const STAMINA = {
  max: 100,
  regenPerSec: 25,
  regenDelay: 0.8,
  costLight: 12,
  costHeavy: 25,
  costDodge: 20,
} as const;

export const MOVE = {
  baseSpeed: 5,
  lockedStrafeSpeed: 4,
  /** Movement multiplier while an attack is winding up / active / recovering. */
  attackingSpeedMul: 0.45,
  blockingSpeedMul: 0.5,
  turnRate: 14, // rad/s
} as const;

export const POISE = {
  regenDelay: 2,
  staggerDuration: 0.6,
} as const;

/** How long a hand button must be held before it counts as a hold (heavy) action. */
export const HOLD_THRESHOLD = 0.22;

export const BLOCK = {
  weapon: { reduction: 0.6, staminaPerDamage: 1 },
  shield: { reduction: 0.9, staminaPerDamage: 0.6 },
  parryWindow: 0.25,
  parryStagger: 0.6,
} as const;

export const DODGE = {
  iframes: 0.2,
  shoulderCheckPoise: 15,
} as const;

export const DICE = {
  critChance: 0.05,
  critMultiplier: 2,
  fumbleChance: 0.05,
} as const;

export const PROFICIENCY_PENALTY = {
  damageMul: 0.75,
  staminaMul: 1.2,
} as const;

/** Melee sweep arc, centered on facing (radians each side). */
export const MELEE_ARC = (90 * Math.PI) / 180;

/** Melee swings carry the attacker forward over the end of the wind-up and the active frames (m). */
export const MELEE_LUNGE = { light: 0.7, heavy: 1.2 } as const;
/** Horde runs play faster than duels: the player moves this much quicker. */
export const HORDE_PLAYER_SPEED_MUL = 1.15;

export const MATCH = {
  roundsToWin: 2,
  roundTime: 90,
  countdown: 3,
  roundEndPause: 3,
  disconnectGrace: 20,
} as const;

/**
 * Every ranged attack must take at least this long from the start of its wind-up to impact at mid range
 * (MID_RANGE m), quickened or not: a human needs ~0.25 s to react, then has to land the 0.25 s parry window.
 */
export const MIN_RANGED_REACTION = 0.4;
export const MID_RANGE = 6;
