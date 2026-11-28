import { ENEMIES, HORDE, TICK_DT, waveEnemyCount, waveScale } from "@edgewrath/content";
import { describe, expect, it } from "vitest";
import {
  createHordeSim,
  HordeRunner,
  hashState,
  hordeRewards,
  NEUTRAL_INPUT,
  type SimState,
  step,
} from "../src/index.js";
import { input, loadout } from "./helpers.js";

const ticks = (s: number) => Math.ceil(s / TICK_DT) + 1;

function runIdle(s: SimState, n: number): SimState {
  let cur = s;
  for (let i = 0; i < n; i++) cur = step(cur, [NEUTRAL_INPUT], TICK_DT);
  return cur;
}

/** Instantly defeat every enemy on the field (test helper). */
function killAll(s: SimState): void {
  for (const f of s.fighters) if (f.team === 1 && f.active) f.hp = 0;
}

describe("horde waves", () => {
  it("spawns 3 + 2n enemies over the wave, capped at 25 alive", () => {
    let s = createHordeSim(1, loadout("barbarian"));
    s = runIdle(s, ticks(HORDE.introTime));
    expect(s.horde?.phase).toBe("fighting");
    let spawned = 0;
    let maxAlive = 0;
    for (let i = 0; i < ticks(10); i++) {
      s = step(s, [NEUTRAL_INPUT], TICK_DT);
      spawned += s.events.filter((e) => e.type === "spawn").length;
      maxAlive = Math.max(maxAlive, s.fighters.filter((f) => f.team === 1 && f.active).length);
      // Keep the player alive while we count.
      const p = s.fighters[0];
      if (p) p.hp = p.maxHp;
    }
    expect(spawned).toBe(waveEnemyCount(1));
    expect(maxAlive).toBeLessThanOrEqual(HORDE.maxAlive);
  });

  it("caps alive enemies at 25 on a big wave and recycles slots", () => {
    let s = createHordeSim(2, loadout("barbarian"), { startWave: 14 }); // 3 + 28 = 31 enemies
    s = runIdle(s, ticks(HORDE.introTime));
    for (let i = 0; i < ticks(20); i++) {
      s = step(s, [NEUTRAL_INPUT], TICK_DT);
      const p = s.fighters[0];
      if (p) p.hp = p.maxHp;
    }
    const alive = s.fighters.filter((f) => f.team === 1 && f.active && f.hp > 0).length;
    expect(alive).toBe(HORDE.maxAlive);
    expect(s.horde?.toSpawn).toBe(31 - 25);
    // Kill everything: once corpses clear, later spawns reuse their slots; ids always equal indices.
    killAll(s);
    s = runIdle(s, ticks(4));
    killAll(s);
    const size = s.fighters.length;
    expect(size).toBeLessThanOrEqual(1 + 31);
    s = runIdle(s, ticks(4));
    expect(s.fighters.length).toBe(size);
    expect(s.fighters.every((f, i) => f.id === i)).toBe(true);
  });

  it("scales enemy HP 8% per wave and brings a boss every 5th wave", () => {
    let s = createHordeSim(3, loadout("barbarian"), { startWave: 5 });
    s = runIdle(s, ticks(HORDE.introTime));
    const boss = s.fighters.find((f) => f.id === s.horde?.bossId);
    expect(boss?.loadout.enemy).toBe("giantSkeleton");
    expect(boss?.maxHp).toBe(Math.round(ENEMIES.giantSkeleton.hp * waveScale(5)));
    expect(boss?.scale).toBeCloseTo(1.08 ** 4, 6);
  });

  it("clears a wave, offers 3 blessings, and the 1–3 keys pick one", () => {
    let s = createHordeSim(4, loadout("barbarian"));
    s = runIdle(s, ticks(HORDE.introTime));
    for (let i = 0; i < 200 && s.horde?.phase === "fighting"; i++) {
      killAll(s);
      s = step(s, [NEUTRAL_INPUT], TICK_DT);
      const p = s.fighters[0];
      if (p) p.hp = p.maxHp;
    }
    expect(s.horde?.phase).toBe("blessing");
    expect(s.horde?.choices).toHaveLength(3);
    const picked = s.horde?.choices[1];
    s = step(s, [input({ swap: 2 })], TICK_DT);
    expect(s.horde?.chosen).toEqual([picked]);
    expect(s.fighters[0]?.loadout.blessings).toEqual([picked]);
    expect(s.horde?.wave).toBe(2);
    expect(s.horde?.phase).toBe("intro");
  });

  it("the dragon at wave 20 drops 5 Dragonscale", () => {
    let s = createHordeSim(5, loadout("barbarian"), { startWave: 20 });
    s = runIdle(s, ticks(HORDE.introTime));
    const dragon = s.fighters.find((f) => f.id === s.horde?.bossId);
    expect(dragon?.loadout.enemy).toBe("dragon");
    if (dragon) dragon.hp = 0;
    s = step(s, [NEUTRAL_INPUT], TICK_DT);
    expect(s.events).toContainEqual({ type: "drop", material: "dragonscale", count: 5 });
    expect(s.horde?.drops.dragonscale).toBe(5);
  });

  it("ends the run when the player falls and pays per wave reached", () => {
    let s = createHordeSim(6, loadout("barbarian"), { startWave: 7 });
    s = runIdle(s, ticks(HORDE.introTime));
    const p = s.fighters[0];
    if (p) p.hp = 0;
    s = step(s, [NEUTRAL_INPUT], TICK_DT);
    expect(s.horde?.phase).toBe("over");
    expect(s.match.phase).toBe("matchEnd");
    const r = s.horde ? hordeRewards(s.horde) : null;
    expect(r).toMatchObject({ wave: 7, gold: 70, xp: 140 });
  });

  it("Snack Break heals 30%, Glass Cannon trims max HP", () => {
    let s = createHordeSim(7, loadout("barbarian"));
    const h = s.horde;
    const p = s.fighters[0];
    if (!h || !p) throw new Error();
    h.phase = "blessing";
    h.choices = ["snackBreak", "glassCannon", "spicy"];
    p.hp = 20;
    s = step(s, [input({ swap: 1 })], TICK_DT);
    expect(s.fighters[0]?.hp).toBe(20 + Math.round(120 * 0.3));
    const h2 = s.horde;
    if (!h2) throw new Error();
    h2.phase = "blessing";
    h2.choices = ["glassCannon", "spicy", "bigHead"];
    s = step(s, [NEUTRAL_INPUT], TICK_DT); // picks are edge-triggered: release the key first
    s = step(s, [input({ swap: 1 })], TICK_DT);
    expect(s.fighters[0]?.maxHp).toBe(Math.round(120 * 0.7));
  });
});

describe("HordeRunner", () => {
  it("drives enemy AI that actually attacks the player, deterministically", () => {
    const run = () => {
      const r = new HordeRunner(99, loadout("barbarian", "heavy"));
      let hits = 0;
      for (let i = 0; i < ticks(25) && !r.over; i++) {
        r.tick(NEUTRAL_INPUT);
        hits += r.state.events.filter((e) => e.type === "hit" && e.target === 0).length;
      }
      return { hits, hash: hashState(r.state) };
    };
    const a = run();
    const b = run();
    expect(a.hits).toBeGreaterThan(3);
    expect(a.hash).toBe(b.hash);
  });

  it("enemies never damage each other", () => {
    const r = new HordeRunner(11, loadout("sorcerer"), { startWave: 6 });
    for (let i = 0; i < ticks(15) && !r.over; i++) {
      r.tick(NEUTRAL_INPUT);
      for (const e of r.state.events) {
        if (e.type === "hit") expect(r.state.fighters[e.target]?.team).not.toBe(r.state.fighters[e.attacker]?.team);
      }
      const p = r.state.fighters[0];
      if (p) p.hp = p.maxHp;
    }
  });
});
