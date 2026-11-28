import {
  ARENA_RADIUS,
  DODGE,
  HOLD_THRESHOLD,
  HORDE_PLAYER_SPEED_MUL,
  INSPIRATION,
  ITEMS,
  type ItemAction,
  type ItemId,
  MATCH,
  MELEE_ARC,
  MELEE_LUNGE,
  METAMAGIC_CYCLE,
  MOVE,
  PALADIN,
  RAGE,
  ROGUE,
  SCHOOL_TUNING,
  type ScatterAction,
  SORCERY,
  type SpellSchool,
  STAMINA,
  TAUNT,
} from "@edgewrath/content";
import { applyHit, stagger } from "./combat.js";
import {
  createFighter,
  derivedStats,
  handItem,
  proficiencyMuls,
  resetFighterForRound,
  spendStamina,
} from "./fighter.js";
import { updateHorde } from "./horde.js";
import { BTN, type InputFrame, NEUTRAL_INPUT, yawToRad } from "./input.js";
import { angleTo, distSqPointSegment, q, rayCircle, turnToward, wrapAngle } from "./math.js";
import { rand } from "./rng.js";
import type {
  ActionState,
  AmmoState,
  Fighter,
  FighterLoadout,
  Hand,
  Projectile,
  SimConfig,
  SimState,
} from "./types.js";

const BEAM_PULSE = 0.25;
const BUFFER_TTL = 0.35;
const INSTANT = 1e-4;

export function createSim(seed: number, loadouts: FighterLoadout[], config: Partial<SimConfig> = {}): SimState {
  return {
    tick: 0,
    rng: seed >>> 0,
    nextId: 1,
    // Duel: every fighter is its own team. Horde: players are team 0, enemies team 1.
    fighters: loadouts.map((l, i) => createFighter(i, l, config.mode === "horde" ? 0 : i)),
    projectiles: [],
    match: {
      phase: "countdown",
      timer: MATCH.countdown,
      round: 1,
      wins: loadouts.map(() => 0),
      roundWinner: -1,
      matchWinner: -1,
      flawless: loadouts.map(() => 1),
      flawlessRounds: loadouts.map(() => 0),
    },
    config: { matchRules: true, ...config },
    events: [],
  };
}

/** Deterministic fixed-timestep step: step(state, inputs, dt) → new state. Input i drives fighter i. */
export function step(prev: SimState, inputs: ReadonlyArray<InputFrame | undefined>, dt: number): SimState {
  const state = structuredClone(prev);
  state.events = [];
  state.tick++;

  const horde = state.config.mode === "horde";
  if (horde) updateHorde(state, inputs, dt);
  else updateMatch(state, dt);
  const fighting = state.match.phase === "fighting";

  for (const f of state.fighters) {
    const input = inputs[f.id] ?? NEUTRAL_INPUT;
    if (fighting && f.hp > 0 && f.active) processInput(state, f, input, dt);
    else idle(f);
    f.prevButtons = input.buttons;
    f.prevSwap = input.swap;
  }
  for (const f of state.fighters) if (f.active) updateTimers(state, f, dt);
  for (const f of state.fighters) if (f.action && f.active) updateAction(state, f, dt);
  resolveCollisions(state);
  updateProjectiles(state, dt);
  if (fighting && !horde) checkRoundEnd(state);
  return state;
}

function idle(f: Fighter): void {
  f.vx = 0;
  f.vz = 0;
  f.block = -1;
  f.hold = [-1, -1];
}

/** Living fighters on another team. */
export function isFoe(f: Fighter, o: Fighter): boolean {
  return o.id !== f.id && o.team !== f.team && o.active && o.hp > 0;
}

/** Nearest living foe (1v1: the opponent; horde: the closest enemy). */
export function nearestFoe(state: SimState, f: Fighter): Fighter | undefined {
  let best: Fighter | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const o of state.fighters) {
    if (!isFoe(f, o)) continue;
    const d = (o.x - f.x) ** 2 + (o.z - f.z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

function opponentOf(state: SimState, f: Fighter): Fighter | undefined {
  return nearestFoe(state, f);
}

// ---------------------------------------------------------------- input

function processInput(state: SimState, f: Fighter, input: InputFrame, dt: number): void {
  const held = input.buttons;
  const pressed = held & ~f.prevButtons;
  const released = ~held & f.prevButtons;

  if (pressed & BTN.LOCK && f.lockout <= 0) {
    f.lockTarget = f.lockTarget >= 0 ? -1 : (opponentOf(state, f)?.id ?? -1);
  }
  if (f.lockout > 0) f.lockTarget = -1;
  if (f.lockTarget >= 0) {
    const t = state.fighters[f.lockTarget];
    if (!t || !isFoe(f, t)) f.lockTarget = state.config.mode === "horde" && t ? (nearestFoe(state, f)?.id ?? -1) : -1;
  }

  // Bard and Paladin have tap + hold abilities on the one button; everyone else acts on press.
  const tapHold = f.loadout.cls === "bard" || f.loadout.cls === "paladin";
  if (tapHold) {
    if (pressed & BTN.ABILITY) f.abilityHold = 0;
    else if (held & BTN.ABILITY && f.abilityHold >= 0) {
      f.abilityHold += dt;
      if (f.abilityHold >= HOLD_THRESHOLD) {
        useAbility(state, f, true);
        f.abilityHold = -2;
      }
    } else if (released & BTN.ABILITY) {
      if (f.abilityHold >= 0) useAbility(state, f, false);
      f.abilityHold = -1;
    }
  } else if (pressed & BTN.ABILITY) useAbility(state, f, false);
  if (pressed & BTN.TAUNT && !f.action && !f.dodge && f.stagger <= 0 && f.taunt <= 0) startTaunt(state, f);
  if (f.taunt > 0) {
    // Emoting: no attacks or blocks, slow walk.
    f.hold = [-1, -1];
    f.block = -1;
    move(state, f, { ...input, buttons: 0 }, dt * 0.3);
    return;
  }

  if (input.swap > 0 && input.swap !== f.prevSwap && !f.action && f.stagger <= 0) {
    const idx = input.swap - 1;
    if (idx < f.loadout.sets.length && idx !== f.setIndex) {
      f.setIndex = idx;
      f.hold = [-1, -1];
    }
  }

  if (pressed & BTN.DODGE) tryDodge(state, f, input);

  for (const h of [0, 1] as const) {
    const btn = h === 0 ? BTN.LEFT : BTN.RIGHT;
    if (pressed & btn) {
      f.hold[h] = 0;
    } else if (held & btn) {
      if (f.hold[h] >= 0) {
        f.hold[h] += dt;
        if (f.hold[h] >= HOLD_THRESHOLD) {
          requestAttack(state, f, h, true);
          f.hold[h] = -2;
        }
      }
    } else if (released & btn) {
      if (f.hold[h] >= 0) requestAttack(state, f, h, false);
      f.hold[h] = -1;
    }
    if (f.action?.kind === "beam" && f.action.hand === h && !(held & btn)) f.action.channeling = false;
  }

  const canBlock = !f.action && f.stagger <= 0 && !f.dodge && f.rageActive <= 0;
  if (held & BTN.BLOCK && canBlock) {
    if (f.block < 0) f.block = 0;
  } else {
    f.block = -1;
  }

  move(state, f, input, dt);
}

function useAbility(state: SimState, f: Fighter, hold: boolean): void {
  const ds = derivedStats(f.loadout);
  const sk = ds.skill;
  if (f.loadout.cls === "bard") {
    if (hold) {
      if (f.insp >= INSPIRATION.anthemCost) {
        f.insp -= INSPIRATION.anthemCost;
        f.anthem = INSPIRATION.anthemDuration + sk.anthemDurationAdd;
        state.events.push({ type: "anthem", fighter: f.id });
      }
      return;
    }
    if (f.insp < INSPIRATION.mockeryCost) return;
    const range = INSPIRATION.mockeryRange + sk.mockeryRangeAdd;
    const locked = f.lockTarget >= 0 ? state.fighters[f.lockTarget] : undefined;
    const target = locked && isFoe(f, locked) ? locked : nearestFoe(state, f);
    if (!target || Math.hypot(target.x - f.x, target.z - f.z) > range) return;
    f.insp -= INSPIRATION.mockeryCost;
    const interrupted = !!target.action && target.action.t < target.action.windup + target.action.active;
    if (interrupted) {
      target.action = null;
      target.buffered = null;
    }
    state.events.push({ type: "mockery", fighter: f.id, target: target.id, interrupted });
    if (ds.keystones.has("viciousMockery")) {
      applyHit(state, f, target, { damage: 8, poise: 0, dmgMul: 1, melee: false, fromX: f.x, fromZ: f.z });
      stagger(state, target, 0.6);
    }
    return;
  }
  if (f.loadout.cls === "paladin") {
    if (hold) {
      if (!f.layUsed && f.hp < f.maxHp) {
        const amount = Math.min(f.maxHp - f.hp, PALADIN.layOnHands + sk.layOnHandsAdd);
        f.hp += amount;
        f.layUsed = true;
        state.events.push({ type: "layOnHands", fighter: f.id, amount });
      }
      return;
    }
    if (f.smiteArmed) {
      f.smiteArmed = false;
      f.smite++;
    } else if (f.smite > 0) {
      f.smite--;
      f.smiteArmed = true;
    } else return;
    state.events.push({ type: "smiteArmed", fighter: f.id, armed: f.smiteArmed });
    return;
  }
  if (f.loadout.cls === "rogue") {
    if (f.smokeCd > 0) return;
    f.smokeCd = ROGUE.smokeCooldown * sk.smokeCooldownMul;
    for (const o of state.fighters) {
      if (!isFoe(f, o) || Math.hypot(o.x - f.x, o.z - f.z) > ROGUE.smokeRadius) continue;
      o.lockTarget = -1;
      o.lockout = ROGUE.smokeLockout;
    }
    state.events.push({ type: "smoke", fighter: f.id, x: q(f.x), z: q(f.z) });
    return;
  }
  if (f.loadout.cls === "barbarian") {
    if (f.rage >= RAGE.max && f.rageActive <= 0) {
      f.rageActive = RAGE.duration + sk.rageDurationAdd;
      f.block = -1;
      state.events.push({ type: "rage", fighter: f.id });
    }
  } else if (f.loadout.cls === "sorcerer") {
    const i = METAMAGIC_CYCLE.indexOf(f.metamagic);
    f.metamagic = METAMAGIC_CYCLE[(i + 1) % METAMAGIC_CYCLE.length] ?? "none";
    state.events.push({ type: "metamagic", fighter: f.id, meta: f.metamagic });
  }
}

function startTaunt(state: SimState, f: Fighter): void {
  const restore = derivedStats(f.loadout).mods.tauntStamina ?? 0;
  let gained = 0;
  if (restore > 0 && f.tauntCd <= 0) {
    gained = Math.min(restore, f.maxStamina - f.stamina);
    f.stamina += gained;
    f.tauntCd = TAUNT.cooldown;
  }
  f.taunt = TAUNT.duration;
  state.events.push({ type: "taunt", fighter: f.id, stamina: gained });
}

function inRecovery(a: ActionState): boolean {
  return a.t >= a.windup + a.active;
}

function tryDodge(state: SimState, f: Fighter, input: InputFrame): void {
  if (f.dodge || f.stagger > 0 || f.stamina <= 0) return;
  if (f.action && !inRecovery(f.action)) return; // can dodge-cancel recovery only
  const ds = derivedStats(f.loadout);
  const w = ds.weight;
  const dir = worldMove(input);
  let dx = dir.x;
  let dz = dir.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) {
    // No direction: roll/sidestep backwards, shoulder-check charges forward.
    const sign = w.dodge === "shoulder" ? 1 : -1;
    dx = Math.sin(f.face) * sign;
    dz = Math.cos(f.face) * sign;
  } else {
    dx /= len;
    dz /= len;
  }
  f.action = null;
  f.buffered = null;
  f.block = -1;
  spendStamina(f, STAMINA.costDodge);
  f.dodge = {
    t: 0,
    duration: w.dodgeDuration,
    dx,
    dz,
    speed: (w.dodgeDistance * ds.dodgeDistanceMul) / w.dodgeDuration,
    checked: false,
  };
  // Rogue: the sneak-attack window runs through the dodge and 1 s past it.
  if (f.loadout.cls === "rogue") f.sneakT = w.dodgeDuration + ROGUE.sneakWindow + ds.skill.sneakWindowAdd;
  state.events.push({ type: "dodge", fighter: f.id });
}

function worldMove(input: InputFrame): { x: number; z: number; mag: number } {
  const mx = input.mx / 127;
  const my = input.my / 127;
  const mag = Math.min(1, Math.hypot(mx, my));
  if (mag < 0.15) return { x: 0, z: 0, mag: 0 };
  const yaw = yawToRad(input.yaw);
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  // right = (cos, -sin)
  const x = fx * my + Math.cos(yaw) * mx;
  const z = fz * my - Math.sin(yaw) * mx;
  const n = Math.hypot(x, z) || 1;
  return { x: (x / n) * mag, z: (z / n) * mag, mag };
}

function move(state: SimState, f: Fighter, input: InputFrame, dt: number): void {
  if (f.dodge) return; // dodge motion handled in timers
  if (f.stagger > 0) {
    f.vx = 0;
    f.vz = 0;
    return;
  }
  const ds = derivedStats(f.loadout);
  const dir = worldMove(input);
  const locked = f.lockTarget >= 0 ? state.fighters[f.lockTarget] : undefined;
  let speed = (locked ? MOVE.lockedStrafeSpeed : MOVE.baseSpeed) * ds.moveSpeedMul;
  if (state.config.mode === "horde" && f.team === 0) speed *= HORDE_PLAYER_SPEED_MUL;
  if (f.action) speed *= MOVE.attackingSpeedMul;
  if (f.chill > 0) speed *= SCHOOL_TUNING.frostChill.speedMul;
  if (f.block >= 0) speed *= MOVE.blockingSpeedMul;
  f.vx = dir.x * speed;
  f.vz = dir.z * speed;
  // Melee lunge: the swing carries the attacker forward, so attacks cover ground and read bigger.
  const a = f.action;
  if (a && a.kind === "melee") {
    const start = a.windup * 0.6;
    const end = a.windup + a.active;
    if (a.t > start && a.t < end) {
      const v = (a.heavy ? MELEE_LUNGE.heavy : MELEE_LUNGE.light) / Math.max(0.05, end - start);
      f.vx += Math.sin(f.face) * v;
      f.vz += Math.cos(f.face) * v;
    }
  }
  f.x += f.vx * dt;
  f.z += f.vz * dt;

  let turnMul = 1;
  if (f.action) turnMul = f.action.t < f.action.windup ? 0.6 : 0.15;
  const maxTurn = MOVE.turnRate * turnMul * dt;
  if (locked) {
    f.face = turnToward(f.face, angleTo(f.x, f.z, locked.x, locked.z), maxTurn);
  } else if (input.buttons & BTN.AIM) {
    // Camera-facing aim: face where the camera (and crosshair) points; WASD strafes.
    f.face = turnToward(f.face, yawToRad(input.yaw), maxTurn);
  } else if (dir.mag > 0) {
    f.face = turnToward(f.face, Math.atan2(dir.x, dir.z), maxTurn);
  }
}

// ---------------------------------------------------------------- actions

function requestAttack(state: SimState, f: Fighter, hand: Hand, heavy: boolean): void {
  const free = !f.action && f.stagger <= 0 && !f.dodge;
  if (free) {
    startAction(state, f, hand, heavy);
  } else {
    f.buffered = { hand, heavy, ttl: BUFFER_TTL };
  }
}

function activeDuration(act: ItemAction): number {
  switch (act.kind) {
    case "melee":
      return act.active;
    case "beam":
      return act.maxChannel;
    case "fan":
      return act.duration;
    default:
      return INSTANT;
  }
}

function startAction(state: SimState, f: Fighter, hand: Hand, heavy: boolean): boolean {
  const item = handItem(f, hand);
  if (!item) return false;
  const act = heavy ? item.hold : item.tap;
  let shots = 0;
  if (item.ammo) {
    const ammo = f.ammo[item.id];
    if (!ammo || ammo.reload > 0) return false;
    if (ammo.mag <= 0) {
      startReload(state, f, item.id);
      return false;
    }
    shots = act.kind === "fan" ? ammo.mag : 1;
  }
  if (f.stamina <= 0) return false;

  const prof = proficiencyMuls(f.loadout, item);
  const fs = derivedStats(f.loadout);
  const rageMul = f.rageActive > 0 && !fs.keystones.has("juggernaut") ? RAGE.damageMul + fs.skill.rageDamageAdd : 1;
  let dmgMul = prof.dmg * rageMul * f.scale;
  let windup = act.windup;
  let meta = "none" as ActionState["meta"];
  if (item.category === "focus" && f.metamagic !== "none") {
    const cost = Math.max(0, SORCERY.cost[f.metamagic] - (fs.keystones.has("metamagicMaster") ? 1 : 0));
    if (f.sp >= cost) {
      f.sp -= cost;
      meta = f.metamagic;
      f.metamagic = "none";
      if (meta === "quicken") windup *= SORCERY.quickenWindupMul;
      if (meta === "empower") dmgMul *= SORCERY.empowerDamageMul + fs.skill.empowerAdd;
    }
  }
  if (item.category === "focus" && f.loadout.cls === "sorcerer" && (f.loadout.school ?? "arcane") === "arcane") {
    dmgMul *= SCHOOL_TUNING.arcaneDamageMul;
  }

  spendStamina(f, act.stamina * prof.stamina);
  f.block = -1;
  f.buffered = null;
  f.action = {
    hand,
    item: item.id,
    heavy,
    kind: act.kind,
    t: 0,
    windup,
    active: activeDuration(act),
    recovery: act.recovery,
    hitMask: 0,
    meta,
    dmgMul,
    count: 0,
    shots,
    channeling: true,
  };
  // Bombs and flamethrowers spend their charge when the action starts (guns spend per shot as they fire).
  if (item.ammo && (act.kind === "projectile" || act.kind === "beam")) {
    const ammo = f.ammo[item.id];
    if (ammo) {
      ammo.mag--;
      if (ammo.mag <= 0) startReload(state, f, item.id);
    }
  }
  state.events.push({ type: "swing", fighter: f.id, hand, heavy, item: item.id });
  return true;
}

function startReload(state: SimState, f: Fighter, id: ItemId): void {
  const def = ITEMS[id].ammo;
  const ammo = f.ammo[id];
  if (!def || !ammo || ammo.reload > 0 || ammo.reserve <= 0 || ammo.mag >= def.magazine) return;
  ammo.reload = def.reload;
  state.events.push({ type: "reload", fighter: f.id });
}

function actionDef(a: ActionState): ItemAction {
  const item = ITEMS[a.item];
  return a.heavy ? item.hold : item.tap;
}

function updateAction(state: SimState, f: Fighter, dt: number): void {
  const a = f.action;
  if (!a) return;
  const prevT = a.t;
  a.t += dt;
  const def = actionDef(a);
  const ws = a.windup;

  switch (def.kind) {
    case "melee":
      if (a.t > ws && prevT < ws + a.active) meleeSweep(state, f, a, def.reach, def.damage, def.poise, prevT);
      break;
    case "projectile":
      if (prevT < ws && a.t >= ws)
        fireBolt(state, f, a, def.damage, def.poise, def.speed, def.range, def.radius, def.aoe);
      break;
    case "hitscan":
      if (prevT < ws && a.t >= ws) fireShot(state, f, a, def.damage, def.poise, def.range, 0);
      break;
    case "scatter":
      if (prevT < ws && a.t >= ws) fireScatter(state, f, a, def);
      break;
    case "fan": {
      const interval = def.duration / Math.max(1, a.shots);
      while (a.count < a.shots && ws + a.count * interval <= a.t) {
        const spread = (rand(state) * 2 - 1) * def.spread;
        fireShot(state, f, a, def.damage, def.poise, def.range, spread);
        a.count++;
      }
      break;
    }
    case "beam":
      if (a.t > ws) {
        if (!a.channeling && a.t - ws < a.active) a.active = Math.max(INSTANT, a.t - ws);
        const channelT = Math.min(a.t, ws + a.active) - ws;
        const twin = a.meta === "twin" ? 2 : 1;
        while (a.count * BEAM_PULSE <= channelT && a.count * BEAM_PULSE < a.active) {
          beamPulse(state, f, a, def.dps * BEAM_PULSE * twin, def.poisePerSec * BEAM_PULSE, def.range);
          a.count++;
        }
      }
      break;
  }

  if (f.action && a.t >= a.windup + a.active + a.recovery) {
    f.action = null;
    const b = f.buffered;
    if (b && b.ttl > 0 && f.stagger <= 0) startAction(state, f, b.hand, b.heavy);
  }
}

function meleeSweep(
  state: SimState,
  f: Fighter,
  a: ActionState,
  reach: number,
  damage: number,
  poise: number,
  prevT: number,
): void {
  const p0 = Math.max(0, (prevT - a.windup) / a.active);
  const p1 = Math.min(1, (a.t - a.windup) / a.active);
  const dir = a.hand === 1 ? 1 : -1; // right hand sweeps right→left, left hand mirrors
  const arc = a.heavy ? MELEE_ARC * 0.6 : MELEE_ARC;
  const samples = 4;
  for (const target of state.fighters) {
    if (!isFoe(f, target) || a.hitMask & (1 << target.id)) continue;
    const tr = target.radius;
    for (let i = 0; i <= samples; i++) {
      const p = p0 + ((p1 - p0) * i) / samples;
      const ang = f.face + dir * arc * (1 - 2 * p);
      const sx = Math.sin(ang);
      const sz = Math.cos(ang);
      const tipX = f.x + sx * (reach + f.radius * 0.5);
      const tipZ = f.z + sz * (reach + f.radius * 0.5);
      const baseX = f.x + sx * 0.25;
      const baseZ = f.z + sz * 0.25;
      if (distSqPointSegment(target.x, target.z, baseX, baseZ, tipX, tipZ) <= tr * tr) {
        a.hitMask |= 1 << target.id;
        applyHit(state, f, target, { damage, poise, dmgMul: a.dmgMul, melee: true, fromX: f.x, fromZ: f.z });
        break;
      }
    }
    if (!f.action) return; // parried mid-swing
  }
}

function fireBolt(
  state: SimState,
  f: Fighter,
  a: ActionState,
  damage: number,
  poise: number,
  speed: number,
  range: number,
  radius: number,
  aoe?: number,
): void {
  const angles = a.meta === "twin" ? [-SORCERY.twinSpread, SORCERY.twinSpread] : [0];
  for (const off of angles) {
    const ang = f.face + off;
    state.projectiles.push({
      id: state.nextId++,
      owner: f.id,
      x: f.x + Math.sin(ang) * (f.radius + 0.15),
      z: f.z + Math.cos(ang) * (f.radius + 0.15),
      vx: Math.sin(ang) * speed,
      vz: Math.cos(ang) * speed,
      traveled: 0,
      range,
      radius,
      damage,
      poise,
      dmgMul: a.dmgMul,
      ...(spellSchool(f, a) ? { school: spellSchool(f, a) } : {}),
      ...(aoe ? { aoe } : {}),
    });
  }
}

/** A Sorcerer's spells (focus items) carry their magic school; everything else has none. */
function spellSchool(f: Fighter, a: ActionState): SpellSchool | undefined {
  return ITEMS[a.item].category === "focus" && f.loadout.cls === "sorcerer"
    ? (f.loadout.school ?? "arcane")
    : undefined;
}

/** Hitscan ray from the fighter along facing+offset. Returns the first fighter hit. */
function castRay(state: SimState, f: Fighter, angle: number, range: number): { target?: Fighter; dist: number } {
  const dx = Math.sin(angle);
  const dz = Math.cos(angle);
  let best: Fighter | undefined;
  let bestT = range;
  for (const t of state.fighters) {
    if (!isFoe(f, t)) continue;
    const d = rayCircle(f.x, f.z, dx, dz, t.x, t.z, t.radius, range);
    if (d >= 0 && d < bestT) {
      bestT = d;
      best = t;
    }
  }
  // Stop at the arena wall.
  const wall = rayToWall(f.x, f.z, dx, dz);
  if (!best) bestT = Math.min(range, wall);
  return { target: best, dist: bestT };
}

function rayToWall(x: number, z: number, dx: number, dz: number): number {
  // Solve |p + t d| = R for t > 0.
  const b = x * dx + z * dz;
  const c = x * x + z * z - ARENA_RADIUS * ARENA_RADIUS;
  return -b + Math.sqrt(Math.max(0, b * b - c));
}

function fireShot(
  state: SimState,
  f: Fighter,
  a: ActionState,
  damage: number,
  poise: number,
  range: number,
  spread: number,
): void {
  const ammo = f.ammo[a.item];
  if (!ammo || ammo.mag <= 0) return;
  ammo.mag--;
  const ang = f.face + spread;
  const { target, dist } = castRay(state, f, ang, range);
  state.events.push({
    type: "fire",
    fighter: f.id,
    item: a.item,
    x: q(f.x),
    z: q(f.z),
    tx: q(f.x + Math.sin(ang) * dist),
    tz: q(f.z + Math.cos(ang) * dist),
    hit: !!target,
  });
  if (target) applyHit(state, f, target, { damage, poise, dmgMul: a.dmgMul, melee: false, fromX: f.x, fromZ: f.z });
  if (ammo.mag <= 0) startReload(state, f, a.item);
}

/**
 * Shotgun blast: one shell, `pellets` rays spread evenly across the cone. Pellets that land on the same target
 * add up into one hit (one d20 roll, one parry check), so a point-blank blast is a single big hit.
 */
function fireScatter(state: SimState, f: Fighter, a: ActionState, def: ScatterAction): void {
  const ammo = f.ammo[a.item];
  if (!ammo || ammo.mag <= 0) return;
  ammo.mag--;
  const landed = new Map<Fighter, number>();
  for (let i = 0; i < def.pellets; i++) {
    const t = def.pellets === 1 ? 0.5 : i / (def.pellets - 1);
    const ang = f.face + (t - 0.5) * def.spread;
    const { target, dist } = castRay(state, f, ang, def.range);
    if (target) landed.set(target, (landed.get(target) ?? 0) + 1);
    if (i % 3 === 0) {
      state.events.push({
        type: "fire",
        fighter: f.id,
        item: a.item,
        x: q(f.x),
        z: q(f.z),
        tx: q(f.x + Math.sin(ang) * dist),
        tz: q(f.z + Math.cos(ang) * dist),
        hit: !!target,
      });
    }
  }
  for (const [target, n] of landed) {
    applyHit(state, f, target, {
      damage: def.damage * n,
      poise: def.poise * n,
      dmgMul: a.dmgMul,
      melee: false,
      fromX: f.x,
      fromZ: f.z,
    });
  }
  if (ammo.mag <= 0) startReload(state, f, a.item);
}

function beamPulse(state: SimState, f: Fighter, a: ActionState, damage: number, poise: number, range: number): void {
  const { target } = castRay(state, f, f.face, range);
  if (target) {
    const school = spellSchool(f, a);
    applyHit(state, f, target, {
      damage,
      poise,
      dmgMul: a.dmgMul,
      melee: false,
      fromX: f.x,
      fromZ: f.z,
      ...(school ? { school } : {}),
      ...(ITEMS[a.item].burnOnHit ? { burn: ITEMS[a.item].burnOnHit } : {}),
    });
  }
}

// ---------------------------------------------------------------- timers & physics

function updateTimers(state: SimState, f: Fighter, dt: number): void {
  const stats = derivedStats(f.loadout);

  if (f.staminaDelay > 0) f.staminaDelay = Math.max(0, f.staminaDelay - dt);
  else if (f.block < 0 && !f.action && !f.dodge)
    f.stamina = Math.min(f.maxStamina, f.stamina + STAMINA.regenPerSec * stats.staminaRegenMul * dt);

  if (f.block >= 0) f.block += dt;

  if (f.poiseTimer > 0) {
    f.poiseTimer -= dt;
    if (f.poiseTimer <= 0) f.poise = f.maxPoise;
  }

  if (f.stagger > 0) f.stagger = Math.max(0, f.stagger - dt);
  if (f.burn && f.hp > 0) {
    const dmg = f.burn.dps * Math.min(dt, f.burn.t);
    f.hp = Math.max(0, Math.round((f.hp - dmg) * 100) / 100);
    f.burn.t -= dt;
    if (f.burn.t <= 0) f.burn = null;
    if (f.hp <= 0) {
      f.action = null;
      f.block = -1;
      state.events.push({ type: "ko", fighter: f.id });
    }
  }
  if (f.taunt > 0) f.taunt = Math.max(0, f.taunt - dt);
  if (f.tauntCd > 0) f.tauntCd = Math.max(0, f.tauntCd - dt);

  if (f.sneakT > 0) f.sneakT = Math.max(0, f.sneakT - dt);
  if (f.smokeCd > 0) f.smokeCd = Math.max(0, f.smokeCd - dt);
  if (f.lockout > 0) f.lockout = Math.max(0, f.lockout - dt);
  if (f.anthem > 0) {
    f.anthem = Math.max(0, f.anthem - dt);
    if (stats.keystones.has("encore") && f.hp > 0) f.hp = Math.min(f.maxHp, f.hp + 2 * dt);
  }
  if (f.chill > 0) f.chill = Math.max(0, f.chill - dt);
  if (f.poison.length && f.hp > 0) {
    for (const p of f.poison) {
      f.hp = Math.max(0, Math.round((f.hp - p.dps * Math.min(dt, p.t)) * 100) / 100);
      p.t -= dt;
    }
    f.poison = f.poison.filter((p) => p.t > 0);
    if (f.hp <= 0) {
      f.action = null;
      f.block = -1;
      state.events.push({ type: "ko", fighter: f.id });
    }
  }
  if (f.rageActive > 0) {
    if (stats.keystones.has("berserker")) {
      // Rage never runs out, but drains health (never below 1).
      f.rage = RAGE.max;
      f.hp = Math.max(Math.min(f.hp, 1), f.hp - 3 * dt);
    } else {
      f.rageActive = Math.max(0, f.rageActive - dt);
      f.rage = (RAGE.max * f.rageActive) / (RAGE.duration + stats.skill.rageDurationAdd);
    }
    if (stats.keystones.has("totem")) {
      f.pulseT -= dt;
      if (f.pulseT <= 0) {
        f.pulseT = 2;
        state.events.push({ type: "shockwave", fighter: f.id, x: q(f.x), z: q(f.z) });
        for (const o of state.fighters) {
          if (isFoe(f, o) && Math.hypot(o.x - f.x, o.z - f.z) <= 3 + o.radius)
            applyHit(state, f, o, { damage: 6, poise: 20, dmgMul: 1, melee: false, fromX: f.x, fromZ: f.z });
        }
      }
    }
  } else {
    f.combatTimer += dt;
    if (f.combatTimer > RAGE.decayDelay) f.rage = Math.max(0, f.rage - RAGE.decayPerSec * dt);
  }

  if (f.loadout.cls === "sorcerer") {
    if (f.sp < SORCERY.max) {
      f.spTimer += dt;
      const interval = SORCERY.regenInterval * stats.skill.spRegenMul;
      if (f.spTimer >= interval) {
        f.sp++;
        f.spTimer -= interval;
      }
    } else {
      f.spTimer = 0;
    }
  }

  for (const [id, ammo] of Object.entries(f.ammo) as [ItemId, AmmoState][]) {
    if (ammo.reload <= 0) continue;
    ammo.reload = Math.max(0, ammo.reload - dt);
    if (ammo.reload === 0) {
      const mag = ITEMS[id].ammo?.magazine ?? 1;
      const take = Math.min(mag - ammo.mag, ammo.reserve);
      ammo.mag += take;
      ammo.reserve -= take;
    }
  }

  if (f.buffered) {
    f.buffered.ttl -= dt;
    if (f.buffered.ttl <= 0) f.buffered = null;
  }

  const d = f.dodge;
  if (d) {
    f.vx = d.dx * d.speed;
    f.vz = d.dz * d.speed;
    f.x += f.vx * dt;
    f.z += f.vz * dt;
    d.t += dt;
    if (stats.weight.dodge === "shoulder" && !d.checked) {
      for (const o of state.fighters) {
        if (!isFoe(f, o)) continue;
        if (Math.hypot(o.x - f.x, o.z - f.z) < f.radius + o.radius + 0.25) {
          d.checked = true;
          o.poise -= DODGE.shoulderCheckPoise;
          o.poiseTimer = 2;
          if (o.poise <= 0) {
            o.poise = o.maxPoise;
            stagger(state, o, 0.6);
          }
        }
      }
    }
    if (d.t >= d.duration) {
      f.dodge = null;
      f.vx = 0;
      f.vz = 0;
    }
  }
}

function resolveCollisions(state: SimState): void {
  const fs = state.fighters;
  for (let i = 0; i < fs.length; i++) {
    for (let j = i + 1; j < fs.length; j++) {
      const a = fs[i];
      const b = fs[j];
      if (!a || !b || a.hp <= 0 || b.hp <= 0 || !a.active || !b.active) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      const min = a.radius + b.radius;
      if (d < min) {
        const nx = d > 1e-6 ? dx / d : 1;
        const nz = d > 1e-6 ? dz / d : 0;
        const push = (min - d) / 2;
        a.x -= nx * push;
        a.z -= nz * push;
        b.x += nx * push;
        b.z += nz * push;
      }
    }
  }
  for (const f of fs) {
    const limit = ARENA_RADIUS - f.radius;
    const r = Math.hypot(f.x, f.z);
    if (r > limit) {
      f.x *= limit / r;
      f.z *= limit / r;
    }
    f.face = wrapAngle(f.face);
  }
}

function updateProjectiles(state: SimState, dt: number): void {
  const keep = [];
  for (const p of state.projectiles) {
    const owner = state.fighters[p.owner];
    // Bee Bolts: projectiles gently home in on the nearest foe.
    if (owner && derivedStats(owner.loadout).blessings.some((b) => b.homing)) {
      const t = nearestFoe(state, { ...owner, x: p.x, z: p.z });
      if (t) {
        const speed = Math.hypot(p.vx, p.vz);
        const cur = Math.atan2(p.vx, p.vz);
        const next = turnToward(cur, angleTo(p.x, p.z, t.x, t.z), 6 * dt);
        p.vx = Math.sin(next) * speed;
        p.vz = Math.cos(next) * speed;
      }
    }
    const nx = p.x + p.vx * dt;
    const nz = p.z + p.vz * dt;
    let consumed = false;
    for (const t of state.fighters) {
      if (!owner || !isFoe(owner, t)) continue;
      const r = t.radius + p.radius;
      if (distSqPointSegment(t.x, t.z, p.x, p.z, nx, nz) <= r * r) {
        if (p.aoe) {
          explode(state, owner, p, nx, nz);
          consumed = true;
          break;
        }
        const res = applyHit(state, owner, t, {
          damage: p.damage,
          poise: p.poise,
          dmgMul: p.dmgMul,
          melee: false,
          fromX: p.x,
          fromZ: p.z,
          ...(p.school ? { school: p.school } : {}),
        });
        if (res !== "evaded") consumed = true;
        break;
      }
    }
    p.traveled += Math.hypot(nx - p.x, nz - p.z);
    p.x = nx;
    p.z = nz;
    const alive = !consumed && p.traveled < p.range && Math.hypot(p.x, p.z) < ARENA_RADIUS;
    if (alive) keep.push(p);
    else if (!consumed && p.aoe && owner) explode(state, owner, p, p.x, p.z); // bombs go off where they land
  }
  state.projectiles = keep;
}

/** A bomb goes off: every foe inside the blast radius takes the hit, from the blast's center. */
function explode(state: SimState, owner: Fighter, p: Projectile, x: number, z: number): void {
  const radius = p.aoe ?? 0;
  state.events.push({ type: "explode", fighter: owner.id, x: q(x), z: q(z), radius });
  for (const t of state.fighters) {
    if (!isFoe(owner, t) || t.hp <= 0) continue;
    if (Math.hypot(t.x - x, t.z - z) > radius + t.radius) continue;
    applyHit(state, owner, t, { damage: p.damage, poise: p.poise, dmgMul: p.dmgMul, melee: false, fromX: x, fromZ: z });
  }
}

// ---------------------------------------------------------------- match rules (PRD §6.2)

function updateMatch(state: SimState, dt: number): void {
  const m = state.match;
  switch (m.phase) {
    case "countdown":
      m.timer -= dt;
      if (m.timer <= 0) {
        m.phase = "fighting";
        m.timer = MATCH.roundTime;
        state.events.push({ type: "roundStart", round: m.round });
      }
      break;
    case "fighting":
      if (state.config.matchRules) m.timer = Math.max(0, m.timer - dt);
      break;
    case "roundEnd":
      m.timer -= dt;
      if (m.timer <= 0) {
        const champ = m.wins.findIndex((w) => w >= MATCH.roundsToWin);
        if (state.config.matchRules && champ >= 0) {
          m.phase = "matchEnd";
          m.matchWinner = champ;
          m.timer = 0;
          state.events.push({ type: "matchEnd", winner: champ });
        } else {
          m.round++;
          m.phase = "countdown";
          m.timer = MATCH.countdown;
          m.roundWinner = -1;
          m.flawless = m.flawless.map(() => 1);
          state.projectiles = [];
          for (const f of state.fighters) resetFighterForRound(f);
        }
      }
      break;
    case "matchEnd":
      break;
  }
}

function checkRoundEnd(state: SimState): void {
  const m = state.match;
  const alive = state.fighters.filter((f) => f.hp > 0);
  let winner = -1;
  if (alive.length === 0) winner = 2;
  else if (alive.length === 1) winner = alive[0]?.id ?? -1;
  else if (state.config.matchRules && m.timer <= 0) {
    const [a, b] = state.fighters;
    if (a && b) {
      const pa = a.hp / a.maxHp;
      const pb = b.hp / b.maxHp;
      winner = pa > pb ? 0 : pb > pa ? 1 : 2;
    }
  }
  if (winner < 0) return;
  m.phase = "roundEnd";
  m.timer = MATCH.roundEndPause;
  m.roundWinner = winner;
  if (winner !== 2) {
    m.wins[winner] = (m.wins[winner] ?? 0) + 1;
    if (m.flawless[winner] === 1) m.flawlessRounds[winner] = (m.flawlessRounds[winner] ?? 0) + 1;
  }
  state.events.push({ type: "roundEnd", winner });
}
