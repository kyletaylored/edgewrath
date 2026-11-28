import { BLOCK, DICE, POISE, RAGE } from "@edgewrath/content";
import { derivedStats, hasShield } from "./fighter.js";
import { rand } from "./rng.js";
import type { Fighter, SimState } from "./types.js";

export function stagger(state: SimState, f: Fighter, duration: number): void {
  f.stagger = Math.max(f.stagger, duration);
  f.action = null;
  f.buffered = null;
  f.block = -1;
  f.hold = [f.hold[0] >= 0 ? -2 : f.hold[0], f.hold[1] >= 0 ? -2 : f.hold[1]];
  state.events.push({ type: "stagger", target: f.id });
}

export interface HitSpec {
  damage: number;
  poise: number;
  /** Damage multiplier from the attacker side (proficiency, rage, empower). */
  dmgMul: number;
  melee: boolean;
  /** Where the hit came from (for block direction and VFX). */
  fromX: number;
  fromZ: number;
}

export type HitResult = "evaded" | "parried" | "hit";

/** Roll the d20. Crit = Nat 20, fumble = Nat 1 (cosmetic only). Server RNG decides. */
export function rollD20(state: SimState, critChance: number): number {
  const r = rand(state);
  if (r < critChance) return 20;
  if (r < critChance + DICE.fumbleChance) return 1;
  // Remaining probability spread over 2..19.
  const span = 1 - critChance - DICE.fumbleChance;
  const u = (r - critChance - DICE.fumbleChance) / span;
  return 2 + Math.min(17, Math.floor(u * 18));
}

function addRage(f: Fighter, amount: number): void {
  if (f.loadout.enemy || f.loadout.cls !== "barbarian" || f.rageActive > 0) return;
  f.rage = Math.min(RAGE.max, f.rage + amount);
}

export function applyHit(state: SimState, attacker: Fighter, target: Fighter, hit: HitSpec): HitResult {
  if (target.hp <= 0 || !target.active || target.team === attacker.team) return "evaded";
  if (target.dodge && target.dodge.t < 0.2) {
    state.events.push({ type: "evade", target: target.id });
    return "evaded";
  }

  // Blocking: only from the front half-plane.
  let blocking = false;
  if (target.block >= 0) {
    const dx = hit.fromX - target.x;
    const dz = hit.fromZ - target.z;
    const facingDot = Math.sin(target.face) * dx + Math.cos(target.face) * dz;
    blocking = facingDot > 0;
  }

  if (blocking && target.block <= BLOCK.parryWindow) {
    target.stats.parries++;
    state.events.push({ type: "parry", attacker: attacker.id, target: target.id, x: target.x, z: target.z });
    if (hit.melee) stagger(state, attacker, BLOCK.parryStagger);
    return "parried";
  }

  const atk = derivedStats(attacker.loadout);
  const def = derivedStats(target.loadout);
  const roll = rollD20(state, atk.critChance);
  const crit = roll === 20;
  let dmg = hit.damage * hit.dmgMul * (crit ? DICE.critMultiplier : 1);
  dmg *= 1 - def.damageReduction;
  if (target.rageActive > 0) dmg *= 1 - RAGE.damageReduction;
  let poiseDmg = hit.poise * def.poiseDamageTakenMul;

  if (blocking) {
    const b = hasShield(target) ? BLOCK.shield : BLOCK.weapon;
    const blocked = dmg * b.reduction;
    const cost = blocked * b.staminaPerDamage;
    if (target.stamina >= cost) {
      target.stamina -= cost;
      target.staminaDelay = Math.max(target.staminaDelay, 0.8);
      dmg -= blocked;
      poiseDmg *= 1 - b.reduction;
    } else {
      // Guard break: block collapses, full damage, stagger.
      target.stamina = 0;
      state.events.push({ type: "guardBreak", target: target.id });
      blocking = false;
      poiseDmg = Number.POSITIVE_INFINITY;
    }
  }

  dmg = Math.round(dmg * 10) / 10;
  target.hp = Math.max(0, Math.round((target.hp - dmg) * 10) / 10);
  attacker.stats.damageDealt += dmg;
  attacker.stats.hitsLanded++;
  if (crit) attacker.stats.crits++;
  attacker.combatTimer = 0;
  target.combatTimer = 0;
  addRage(attacker, dmg * RAGE.perDamageDealt);
  addRage(target, dmg * RAGE.perDamageTaken);
  if (dmg > 0) state.match.flawless[target.id] = 0;
  // Horde blessings: Vampire Lite heals the attacker, Spicy sets the target on fire.
  for (const b of atk.blessings) {
    if (b.healPerHit && dmg > 0 && attacker.hp > 0) {
      const heal = Math.min(b.healPerHit, attacker.maxHp - attacker.hp);
      if (heal > 0) {
        attacker.hp += heal;
        state.events.push({ type: "heal", fighter: attacker.id, amount: heal });
      }
    }
    if (b.burn && dmg > 0 && !def.burnImmune) {
      target.burn = { dps: b.burn.damage / b.burn.duration, t: b.burn.duration, source: attacker.id };
    }
  }

  state.events.push({
    type: "hit",
    attacker: attacker.id,
    target: target.id,
    damage: dmg,
    roll,
    crit,
    fumble: roll === 1,
    blocked: blocking,
    x: target.x,
    z: target.z,
  });

  target.poise -= poiseDmg;
  target.poiseTimer = POISE.regenDelay;
  if (target.poise <= 0) {
    target.poise = target.maxPoise;
    stagger(state, target, POISE.staggerDuration);
  }

  if (target.hp <= 0) {
    target.action = null;
    target.block = -1;
    state.events.push({ type: "ko", fighter: target.id });
  }
  return "hit";
}
