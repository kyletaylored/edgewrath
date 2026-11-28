import {
  BLOCK,
  DICE,
  INSPIRATION,
  PALADIN,
  POISE,
  RAGE,
  ROGUE,
  SCHOOL_TUNING,
  type SpellSchool,
  TICK_DT,
} from "@edgewrath/content";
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
  /** Set for Sorcerer spells (focus bolts and beams): the school's on-hit rider. */
  school?: SpellSchool;
  /** Item-level burn (the flamethrower). */
  burn?: { damage: number; duration: number };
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
  amount *= derivedStats(f.loadout).skill.rageGainMul;
  f.rage = Math.min(RAGE.max, f.rage + amount);
}

export function applyHit(state: SimState, attacker: Fighter, target: Fighter, hit: HitSpec): HitResult {
  if (target.hp <= 0 || !target.active || target.team === attacker.team) return "evaded";
  const def0 = derivedStats(target.loadout);
  const iframes = def0.keystones.has("shadowstep") ? 0.35 : 0.2;
  if (target.dodge && target.dodge.t < iframes) {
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

  if (blocking && target.block <= BLOCK.parryWindow + def0.skill.parryWindowAdd) {
    target.stats.parries++;
    state.events.push({ type: "parry", attacker: attacker.id, target: target.id, x: target.x, z: target.z });
    if (hit.melee) stagger(state, attacker, BLOCK.parryStagger);
    // Rogue: a parry opens the sneak-attack window. Paladin Radiant Smite: parries refund a charge.
    if (target.loadout.cls === "rogue") target.sneakT = ROGUE.sneakWindow + def0.skill.sneakWindowAdd;
    if (def0.keystones.has("radiantSmite")) {
      target.smite = Math.min(PALADIN.smiteCharges + def0.skill.smiteChargesAdd, target.smite + 1);
    }
    return "parried";
  }

  const atk = derivedStats(attacker.loadout);
  const def = def0;
  const roll = rollD20(state, atk.critChance);
  const crit = roll === 20;
  let base = hit.damage;
  // Paladin Smite: an armed charge adds flat damage to this hit.
  if (attacker.smiteArmed && hit.damage > 0) {
    const extra = PALADIN.smiteDamage + atk.skill.smiteDamageAdd;
    base += extra;
    attacker.smiteArmed = false;
    state.events.push({ type: "smite", fighter: attacker.id, target: target.id, damage: extra });
  }
  let dmg = base * hit.dmgMul * (crit ? DICE.critMultiplier : 1);
  // Bard Anthem.
  if (attacker.anthem > 0) dmg *= INSPIRATION.anthemDamageMul;
  // Paladin Avenger keystone.
  if (atk.keystones.has("avenger") && attacker.hp < attacker.maxHp * 0.5) dmg *= 1.3;
  // Rogue Sneak attack: right after a dodge/parry, or from behind.
  if (attacker.loadout.cls === "rogue") {
    const bx = attacker.x - target.x;
    const bz = attacker.z - target.z;
    const len = Math.hypot(bx, bz) || 1;
    const behind = (Math.sin(target.face) * bx + Math.cos(target.face) * bz) / len < -ROGUE.behindDot;
    if (attacker.sneakT > 0 || behind) {
      dmg *= (atk.keystones.has("assassinate") ? 2 : ROGUE.sneakMul) + atk.skill.sneakDamageAdd;
      state.events.push({ type: "sneak", fighter: attacker.id, target: target.id });
    }
  }
  dmg *= 1 - def.damageReduction;
  if (target.rageActive > 0) dmg *= 1 - RAGE.damageReduction;
  let poiseDmg = hit.poise * def.poiseDamageTakenMul * (hit.school === "storm" ? SCHOOL_TUNING.stormPoiseMul : 1);

  if (blocking) {
    // Arcane Ward keystone: with 3+ Sorcery Points, any block counts as a shield block.
    const ward = def.keystones.has("arcaneWard") && target.sp >= 3;
    const b0 = hasShield(target) || ward ? BLOCK.shield : BLOCK.weapon;
    const b = { ...b0, reduction: Math.min(0.95, b0.reduction + def.skill.blockReductionAdd) };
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
  // Bard: hits on the beat (120 BPM, ±100 ms) build Inspiration.
  if (attacker.loadout.cls === "bard" && dmg > 0) {
    const beat = 60 / INSPIRATION.bpm;
    const t = (state.tick * TICK_DT) % beat;
    const off = Math.min(t, beat - t);
    const window = (INSPIRATION.window + atk.skill.inspirationWindowAdd) * (atk.keystones.has("metronome") ? 2 : 1);
    if (off <= window && attacker.insp < INSPIRATION.max) {
      attacker.insp++;
      state.events.push({ type: "onBeat", fighter: attacker.id, insp: attacker.insp });
    }
  }
  // Rogue poison.
  if (attacker.loadout.cls === "rogue" && dmg > 0 && hit.melee) {
    const tox = atk.keystones.has("toxicologist");
    const dur = tox ? 5 : ROGUE.poisonDuration;
    const stack = { dps: (ROGUE.poisonDamage + atk.skill.poisonDamageAdd) / dur, t: dur };
    if (target.poison.length < (tox ? 3 : 1)) target.poison.push(stack);
    else target.poison[0] = stack;
  }
  // Magic schools: Fire burns, Frost chills (Storm's poise bonus is applied above).
  if (dmg > 0 && hit.school === "fire" && !def.burnImmune) {
    const b = SCHOOL_TUNING.fireBurn;
    target.burn = { dps: b.damage / b.duration, t: b.duration, source: attacker.id };
  }
  if (dmg > 0 && hit.school === "frost") target.chill = SCHOOL_TUNING.frostChill.duration;
  if (dmg > 0 && hit.burn && !def.burnImmune) {
    target.burn = { dps: hit.burn.damage / hit.burn.duration, t: hit.burn.duration, source: attacker.id };
  }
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

  // Juggernaut keystone: raging grants double poise and no staggers.
  const jugg = def.keystones.has("juggernaut") && target.rageActive > 0;
  target.poise -= jugg ? poiseDmg / 2 : poiseDmg;
  target.poiseTimer = POISE.regenDelay;
  if (jugg && target.poise <= 0) target.poise = 1;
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
