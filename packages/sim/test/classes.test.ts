import { CLASSES, INSPIRATION, PALADIN, RAGE, ROGUE, SKILL_TREES, TICK_DT, validateSkills } from "@edgewrath/content";
import { describe, expect, it } from "vitest";
import {
  aiInput,
  BTN,
  createAi,
  createSim,
  derivedStats,
  type FighterLoadout,
  hashState,
  type SimState,
  step,
} from "../src/index.js";
import { DT, fightingSim, input, loadout, run, runCollect } from "./helpers.js";

const target = () => loadout("sorcerer", "light", [[null, "staff"]]);
const hold = (s: SimState, ticks: number, btn: number) => run(s, ticks, () => [input({ buttons: btn })]);

function hits(events: SimState["events"]) {
  return events.filter((e) => e.type === "hit");
}

describe("new classes", () => {
  it("have the PRD base HP and proficiencies", () => {
    expect(CLASSES.paladin.maxHp).toBe(110);
    expect(CLASSES.bard.maxHp).toBe(95);
    expect(CLASSES.rogue.maxHp).toBe(90);
    expect(CLASSES.paladin.proficientArmor).toContain("heavy");
  });

  it("Bard: on-beat hits build Inspiration; off-beat hits don't", () => {
    const beatTicks = Math.round(60 / INSPIRATION.bpm / TICK_DT); // 15 ticks per beat at 30 Hz
    const tryHit = (offsetTicks: number) => {
      const s = fightingSim(loadout("bard", "light", [[null, "dagger"]]), target(), 1.2);
      // Advance so the dagger's active frame lands at a chosen phase of the beat.
      s.tick = beatTicks * 10 + offsetTicks;
      const { events } = runCollect(s, 12, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
      const h = hits(events)[0];
      if (!h) throw new Error("no hit");
      return events.some((e) => e.type === "onBeat");
    };
    const results = Array.from({ length: beatTicks }, (_, i) => tryHit(i));
    expect(results.some(Boolean)).toBe(true);
    expect(results.some((r) => !r)).toBe(true);
  });

  it("Bard: Mockery interrupts a wind-up; Anthem needs 3 Inspiration", () => {
    let s = fightingSim(loadout("bard"), loadout("barbarian", "light", [[null, "greataxe"]]), 3);
    const bard = s.fighters[0];
    if (!bard) throw new Error();
    bard.insp = 5;
    let found = false;
    s = fightingSim(loadout("bard"), loadout("barbarian", "light", [[null, "greataxe"]]), 3);
    (s.fighters[0] as { insp: number }).insp = 5;
    s = run(s, 2, (t) => [input(), input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    expect(s.fighters[1]?.action).not.toBeNull();
    const r = runCollect(s, 2, (t) => [input({ buttons: t === 0 ? BTN.ABILITY : 0 })]);
    found = r.events.some((e) => e.type === "mockery" && e.interrupted);
    expect(found).toBe(true);
    expect(r.state.fighters[1]?.action).toBeNull();
    expect(r.state.fighters[0]?.insp).toBe(3);
    // Hold for Anthem.
    const a = hold(r.state, 10, BTN.ABILITY);
    expect(a.fighters[0]?.anthem).toBeGreaterThan(5);
    expect(a.fighters[0]?.insp).toBe(0);
  });

  it("Paladin: armed Smite adds +15 to the next hit; Lay on Hands heals once per round", () => {
    const pal = loadout("paladin", "heavy", [[null, "sword"]]);
    const base = fightingSim(pal, target(), 1.6, 77);
    const plain = hits(runCollect(base, 25, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]).events)[0];
    const armed = runCollect(base, 25, (t) => [input({ buttons: t === 0 ? BTN.ABILITY : t === 2 ? BTN.RIGHT : 0 })]);
    const smitten = hits(armed.events)[0];
    if (plain?.type !== "hit" || !smitten || smitten.type !== "hit") throw new Error("no hits");
    expect(armed.events.some((e) => e.type === "smite")).toBe(true);
    const mul = 0.9; // target's light armor
    expect(smitten.damage - plain.damage).toBeCloseTo(PALADIN.smiteDamage * mul * (smitten.crit ? 2 : 1), 0);
    expect(armed.state.fighters[0]?.smite).toBe(PALADIN.smiteCharges - 1);

    const hurt = fightingSim(pal, target(), 6);
    const p = hurt.fighters[0];
    if (!p) throw new Error();
    p.hp = 50;
    const healed = hold(hurt, 10, BTN.ABILITY);
    expect(healed.fighters[0]?.hp).toBe(50 + PALADIN.layOnHands);
    const again = hold(
      run(healed, 2, () => []),
      10,
      BTN.ABILITY,
    );
    expect(again.fighters[0]?.hp).toBe(50 + PALADIN.layOnHands);
  });

  it("Paladin aura adds 10% damage reduction", () => {
    const pal = derivedStats(loadout("paladin", "heavy")).damageReduction;
    const barb = derivedStats(loadout("barbarian", "heavy")).damageReduction;
    expect(pal - barb).toBeCloseTo(PALADIN.auraDamageReduction, 5);
  });

  it("Rogue: hitting from behind is a sneak attack and poisons", () => {
    const rogue = loadout("rogue", "light", [[null, "dagger"]]);
    const front = fightingSim(rogue, target(), 1.0, 5);
    const back = fightingSim(rogue, target(), 1.0, 5);
    const t = back.fighters[1];
    if (!t) throw new Error();
    t.face = 0; // target faces away from the rogue
    const fe = runCollect(front, 12, (k) => [input({ buttons: k === 0 ? BTN.RIGHT : 0 })]);
    const be = runCollect(back, 12, (k) => [input({ buttons: k === 0 ? BTN.RIGHT : 0 })]);
    expect(fe.events.some((e) => e.type === "sneak")).toBe(false);
    expect(be.events.some((e) => e.type === "sneak")).toBe(true);
    const fh = hits(fe.events)[0];
    const bh = hits(be.events)[0];
    if (fh?.type !== "hit" || !bh || bh.type !== "hit") throw new Error();
    expect(bh.damage / (bh.crit ? 2 : 1) / (fh.damage / (fh.crit ? 2 : 1))).toBeCloseTo(ROGUE.sneakMul, 1);
    expect(be.state.fighters[1]?.poison.length).toBe(1);
    const later = run(be.state, Math.ceil(ROGUE.poisonDuration / DT) + 2, () => []);
    expect(later.fighters[1]?.poison.length).toBe(0);
  });

  it("Rogue: smoke bomb breaks nearby lock-on and blocks relocking briefly", () => {
    let s = fightingSim(loadout("rogue"), target(), 4);
    s = run(s, 2, (t) => [input(), input({ buttons: t === 0 ? BTN.LOCK : 0 })]);
    expect(s.fighters[1]?.lockTarget).toBe(0);
    s = run(s, 2, (t) => [input({ buttons: t === 0 ? BTN.ABILITY : 0 })]);
    expect(s.fighters[1]?.lockTarget).toBe(-1);
    s = run(s, 2, (t) => [input(), input({ buttons: t === 0 ? BTN.LOCK : 0 })]);
    expect(s.fighters[1]?.lockTarget).toBe(-1);
    expect(s.fighters[0]?.smokeCd).toBeGreaterThan(10);
  });
});

describe("skill trees", () => {
  it("every class has 3 branches of 8 nodes ending in a keystone", () => {
    for (const tree of Object.values(SKILL_TREES)) {
      expect(tree).toHaveLength(3);
      for (const b of tree) {
        expect(b.nodes).toHaveLength(8);
        expect(b.nodes[7]?.keystone).toBeTruthy();
      }
    }
  });

  it("validates chains, level gates and budgets", () => {
    expect(validateSkills("barbarian", ["barbarian.0.0", "barbarian.0.1"], 5, 5).ok).toBe(true);
    expect(validateSkills("barbarian", ["barbarian.0.1"], 5, 5).ok).toBe(false); // skips node 0
    expect(validateSkills("barbarian", ["sorcerer.0.0"], 5, 5).ok).toBe(false); // wrong class
    const chain = Array.from({ length: 8 }, (_, i) => `barbarian.0.${i}`);
    expect(validateSkills("barbarian", chain, 14, 20).ok).toBe(false); // keystone needs level 15
    expect(validateSkills("barbarian", chain, 15, 7).ok).toBe(false); // over budget
    expect(validateSkills("barbarian", chain, 15, 20).ok).toBe(true);
  });

  it("nodes change stats and keystones change behavior", () => {
    const juggChain = Array.from({ length: 8 }, (_, i) => `barbarian.1.${i}`);
    const d = derivedStats({ ...loadout("barbarian"), skills: juggChain });
    expect(d.maxHp).toBe(120 + 16);
    expect(d.keystones.has("juggernaut")).toBe(true);
    // Berserker: rage never expires.
    const zerk = Array.from({ length: 8 }, (_, i) => `barbarian.0.${i}`);
    let s = fightingSim({ ...loadout("barbarian"), skills: zerk }, target(), 8);
    const b = s.fighters[0];
    if (!b) throw new Error();
    b.rage = RAGE.max;
    s = run(s, 2, (t) => [input({ buttons: t === 0 ? BTN.ABILITY : 0 })]);
    s = run(s, Math.ceil(12 / DT), () => []);
    expect(s.fighters[0]?.rageActive).toBeGreaterThan(0);
    expect(s.fighters[0]?.hp).toBeLessThan(120);
  });

  it("Totem keystone pulses shockwaves while raging", () => {
    const totem = Array.from({ length: 8 }, (_, i) => `barbarian.2.${i}`);
    let s = fightingSim({ ...loadout("barbarian"), skills: totem }, target(), 2);
    const b = s.fighters[0];
    if (!b) throw new Error();
    b.rage = RAGE.max;
    const r = runCollect(s, Math.ceil(5 / DT), (t) => [input({ buttons: t === 0 ? BTN.ABILITY : 0 })]);
    expect(r.events.filter((e) => e.type === "shockwave").length).toBeGreaterThanOrEqual(2);
    s = r.state;
    expect(s.fighters[1]?.hp).toBeLessThan(85);
  });
});

describe("ranked normalization", () => {
  it("clamps item and armor tiers to Steel, keeping mythic set bonuses", () => {
    const star: FighterLoadout = { ...loadout("barbarian", "heavy"), armorTier: 3, tiers: { axe: 3 } };
    const iron: FighterLoadout = { ...loadout("barbarian", "heavy"), armorTier: 0, tiers: { axe: 0 } };
    expect(derivedStats({ ...star, ranked: true }).damageReduction).toBeCloseTo(
      derivedStats({ ...iron, ranked: true }).damageReduction,
      5,
    );
    const mythic: FighterLoadout = { ...star, armorMythic: "dragonscale", ranked: true };
    expect(derivedStats(mythic).maxHp).toBe(Math.round(120 * 1.1));
  });
});

describe("determinism with new classes", () => {
  it("AI-vs-AI bard vs rogue replays identically", () => {
    const go = () => {
      const lo = [loadout("bard"), loadout("rogue")];
      const ais = [createAi(3, "brawler"), createAi(4, "sparring")];
      let s = createSim(9, lo);
      for (let i = 0; i < 2000; i++)
        s = step(
          s,
          ais.map((a, k) => aiInput(a, s, k, DT)),
          DT,
        );
      return hashState(s);
    };
    expect(go()).toBe(go());
  });

  it("easy AI fights deterministically and swings less aggressively than brawler", () => {
    const countSwings = (mode: "easy" | "brawler") => {
      const ai = createAi(17, mode);
      let s = createSim(23, [loadout("barbarian"), loadout("barbarian")]);
      let swings = 0;
      let wasActing = false;
      for (let i = 0; i < 900; i++) {
        const f1 = aiInput(ai, s, 1, DT);
        s = step(s, [{ seq: i + 1, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0 }, f1], DT);
        const acting = !!s.fighters[1]?.action;
        if (acting && !wasActing) swings++;
        wasActing = acting;
      }
      return { swings, hash: hashState(s) };
    };
    const easyA = countSwings("easy");
    const easyB = countSwings("easy");
    const hard = countSwings("brawler");
    expect(easyA.hash).toBe(easyB.hash);
    expect(easyA.swings).toBeGreaterThan(0);
    expect(easyA.swings).toBeLessThan(hard.swings);
  });
});
