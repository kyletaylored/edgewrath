import {
  ARENA_RADIUS,
  BLESSING_IDS,
  BLESSINGS,
  type BlessingId,
  BOSS_DROPS,
  bossForWave,
  cycleWave,
  ENEMIES,
  type EnemyId,
  GEM_IDS,
  HORDE,
  ITEMS,
  STAMINA,
  waveEnemyCount,
  waveScale,
} from "@edgewrath/content";
import { createFighter, derivedStats, resetAmmo } from "./fighter.js";
import type { InputFrame } from "./input.js";
import { rand } from "./rng.js";
import { createSim } from "./step.js";
import type { Fighter, FighterLoadout, HordeState, SimState } from "./types.js";

/**
 * Horde mode rules (PRD §3.6, §6.8). Lives in the sim so the HordeRun Durable Object,
 * offline play and tests all run identical, deterministic waves.
 */

export interface HordeOptions {
  /** Dev-only: start at any wave (the server only honours this in dev). */
  startWave?: number;
}

export function createHordeSim(seed: number, player: FighterLoadout, opts: HordeOptions = {}): SimState {
  const s = createSim(seed, [player], { mode: "horde", matchRules: false });
  const p = s.fighters[0];
  if (p) {
    p.x = 0;
    p.z = 0;
    p.face = 0;
  }
  const start = Math.max(1, Math.min(200, Math.floor(opts.startWave ?? 1)));
  s.match.timer = HORDE.introTime;
  s.horde = {
    wave: start,
    startWave: start,
    phase: "intro",
    timer: HORDE.introTime,
    toSpawn: 0,
    spawnTimer: 0,
    killed: 0,
    bossId: -1,
    choices: [],
    chosen: [],
    drops: {},
  };
  return s;
}

function enemiesAlive(state: SimState): number {
  return state.fighters.filter((f) => f.team === 1 && f.active && f.hp > 0).length;
}

export function updateHorde(state: SimState, inputs: ReadonlyArray<InputFrame | undefined>, dt: number): void {
  const h = state.horde;
  const player = state.fighters[0];
  if (!h || !player) return;
  const m = state.match;

  // Dead enemies: count the kill once, pay boss drops, then free the slot after a short corpse time.
  for (const f of state.fighters) {
    if (f.team !== 1 || !f.active) continue;
    if (f.hp <= 0 && f.despawn < 0) {
      f.despawn = 2.5;
      h.killed++;
      if (f.id === h.bossId) {
        h.bossId = -1;
        dropLoot(state, h, f);
      }
    } else if (f.despawn > 0) {
      f.despawn -= dt;
      if (f.despawn <= 0) f.active = false;
    }
  }

  switch (h.phase) {
    case "intro":
      m.phase = "countdown";
      h.timer -= dt;
      m.timer = Math.max(0, h.timer);
      if (h.timer <= 0) beginWave(state, h, player);
      break;
    case "fighting": {
      m.phase = "fighting";
      m.timer = enemiesAlive(state) + h.toSpawn;
      if (player.hp <= 0) {
        h.phase = "over";
        m.phase = "matchEnd";
        m.matchWinner = 1;
        state.events.push({ type: "runEnd", wave: h.wave });
        break;
      }
      h.spawnTimer -= dt;
      while (h.toSpawn > 0 && h.spawnTimer <= 0 && enemiesAlive(state) < HORDE.maxAlive) {
        spawnEnemy(state, h, pickType(state, cycleWave(h.wave)), false);
        h.toSpawn--;
        h.spawnTimer += HORDE.spawnInterval;
      }
      if (h.spawnTimer < 0) h.spawnTimer = 0;
      if (h.toSpawn === 0 && enemiesAlive(state) === 0 && h.bossId < 0) {
        state.events.push({ type: "waveCleared", wave: h.wave });
        healWaveClear(state, player);
        offerBlessings(state, h);
      }
      break;
    }
    case "blessing": {
      m.phase = "countdown";
      h.timer -= dt;
      m.timer = Math.max(0, h.timer);
      const input = inputs[0];
      const pick = input && input.swap > 0 && input.swap !== player.prevSwap ? input.swap - 1 : -1;
      if (pick >= 0 && pick < h.choices.length) chooseBlessing(state, h, player, h.choices[pick] as BlessingId);
      else if (h.timer <= 0) {
        const auto = h.choices[Math.floor(rand(state) * h.choices.length)];
        if (auto) chooseBlessing(state, h, player, auto);
      }
      break;
    }
    case "over":
      m.phase = "matchEnd";
      m.matchWinner = 1;
      break;
  }
}

function beginWave(state: SimState, h: HordeState, player: Fighter): void {
  const boss = bossForWave(h.wave);
  const count = waveEnemyCount(h.wave);
  h.phase = "fighting";
  h.toSpawn = boss ? Math.floor(count / 2) : count;
  h.spawnTimer = 0.4;
  // Fresh legs each wave (clearing a wave restores HORDE.waveHealPct of max HP; Snack Break heals more).
  player.stamina = player.maxStamina;
  player.poise = player.maxPoise;
  resetAmmo(player);
  if (boss) spawnEnemy(state, h, boss, true);
  state.events.push({ type: "waveStart", wave: h.wave, boss, count: h.toSpawn + (boss ? 1 : 0) });
  state.match.round = h.wave;
}

function pickType(state: SimState, n: number): EnemyId {
  const r = rand(state);
  if (n >= 3 && r < 0.2) return "goblinBrute";
  if (n >= 2 && r < 0.48) return "skeletonArcher";
  return "skeletonGrunt";
}

function spawnEnemy(state: SimState, h: HordeState, id: EnemyId, boss: boolean): Fighter {
  const def = ENEMIES[id];
  const player = state.fighters[0];
  const loadout: FighterLoadout = { cls: "barbarian", armor: "none", sets: [[def.items[0], def.items[1]]], enemy: id };
  const free = state.fighters.find((f) => f.team === 1 && !f.active);
  const slot = free ? free.id : state.fighters.length;
  const f = createFighter(slot, loadout, 1);
  f.spawn = (free?.spawn ?? 0) + 1;
  f.scale = waveScale(h.wave);
  f.maxHp = Math.round(def.hp * f.scale);
  f.hp = f.maxHp;
  // Spawn on the arena edge, preferably away from the player.
  const r = ARENA_RADIUS - def.radius - 0.8;
  let ang = rand(state) * Math.PI * 2;
  for (let i = 0; i < 4 && player; i++) {
    const x = Math.sin(ang) * r;
    const z = Math.cos(ang) * r;
    if (Math.hypot(x - player.x, z - player.z) > 6) break;
    ang = rand(state) * Math.PI * 2;
  }
  f.x = Math.sin(ang) * r;
  f.z = Math.cos(ang) * r;
  f.face = ang + Math.PI;
  if (free) state.fighters[slot] = f;
  else state.fighters.push(f);
  if (boss) h.bossId = slot;
  state.events.push({ type: "spawn", fighter: slot, enemy: id, boss });
  return f;
}

function dropLoot(state: SimState, h: HordeState, boss: Fighter): void {
  const drop = boss.loadout.enemy ? BOSS_DROPS[boss.loadout.enemy] : undefined;
  if (!drop) return;
  for (let i = 0; i < (drop.gems ?? 0); i++) {
    const gem = GEM_IDS[Math.floor(rand(state) * GEM_IDS.length)] ?? "ruby";
    h.drops[gem] = (h.drops[gem] ?? 0) + 1;
    state.events.push({ type: "drop", material: gem, count: 1 });
  }
  if (drop.dragonscale) {
    h.drops.dragonscale = (h.drops.dragonscale ?? 0) + drop.dragonscale;
    state.events.push({ type: "drop", material: "dragonscale", count: drop.dragonscale });
  }
}

/** Can this loadout fire projectiles? (Bee Bolts only does anything for bolt and chord users.) */
function firesProjectiles(l: FighterLoadout): boolean {
  return l.sets.some((set) =>
    set.some((id) => !!id && (ITEMS[id].tap.kind === "projectile" || ITEMS[id].hold.kind === "projectile")),
  );
}

function healWaveClear(state: SimState, player: Fighter): void {
  if (player.hp <= 0 || player.hp >= player.maxHp) return;
  const rawHeal = Math.round(player.maxHp * HORDE.waveHealPct);
  const nextHp = Math.min(player.maxHp, Math.round((player.hp + rawHeal) * 100) / 100);
  const heal = Math.round((nextHp - player.hp) * 100) / 100;
  if (heal > 0) {
    player.hp = nextHp;
    state.events.push({ type: "heal", fighter: player.id, amount: heal });
  }
}

function offerBlessings(state: SimState, h: HordeState): void {
  const player = state.fighters.find((f) => f.team === 0);
  const pool = BLESSING_IDS.filter(
    (b) =>
      (!h.chosen.includes(b) || BLESSINGS[b].repeatable) &&
      (!BLESSINGS[b].homing || (player ? firesProjectiles(player.loadout) : true)),
  );
  const choices: BlessingId[] = [];
  while (choices.length < 3 && pool.length) {
    const [b] = pool.splice(Math.floor(rand(state) * pool.length), 1);
    if (b) choices.push(b);
  }
  h.choices = choices;
  h.phase = "blessing";
  h.timer = HORDE.blessingTimeout;
  state.events.push({ type: "blessingOffer", choices });
}

function chooseBlessing(state: SimState, h: HordeState, player: Fighter, id: BlessingId): void {
  const def = BLESSINGS[id];
  h.chosen.push(id);
  player.loadout = { ...player.loadout, blessings: [...(player.loadout.blessings ?? []), id] };
  const d = derivedStats(player.loadout);
  if (def.maxHpMul) {
    player.maxHp = d.maxHp;
    player.hp = Math.min(player.hp, player.maxHp);
  }
  if (def.healNowPct) {
    const heal = Math.min(player.maxHp - player.hp, Math.round(player.maxHp * def.healNowPct));
    player.hp += heal;
    state.events.push({ type: "heal", fighter: player.id, amount: heal });
  }
  player.stamina = Math.min(player.maxStamina, player.stamina + STAMINA.max * 0.25);
  state.events.push({ type: "blessing", id });
  h.choices = [];
  h.wave++;
  h.phase = "intro";
  h.timer = HORDE.introTime;
}

/** Server-paid rewards for a finished run (PRD §6.8): 10 gold + 20 XP per wave reached, plus boss drops. */
export function hordeRewards(h: HordeState): { wave: number; gold: number; xp: number; drops: HordeState["drops"] } {
  return { wave: h.wave, gold: HORDE.goldPerWave * h.wave, xp: HORDE.xpPerWave * h.wave, drops: { ...h.drops } };
}
