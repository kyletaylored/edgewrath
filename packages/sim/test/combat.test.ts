import { ARMOR_WEIGHTS, BLOCK, ITEMS, MID_RANGE, MIN_RANGED_REACTION, MOVE, RAGE, SORCERY } from "@edgewrath/content";
import { describe, expect, it } from "vitest";
import type { SimState } from "../src/index.js";
import { BTN, createSim, derivedStats, handItem, step } from "../src/index.js";
import { DT, fightingSim, input, loadout, run, runCollect } from "./helpers.js";

const swordOnly = loadout("barbarian", "light", [[null, "sword"]]);
const dummy = (armor: "none" | "light" | "medium" | "heavy" = "light") => loadout("sorcerer", armor, [[null, "staff"]]);

function hits(events: SimState["events"]) {
  return events.filter((e) => e.type === "hit");
}

describe("hands: tap and hold", () => {
  it("tap fires a light attack after the wind-up, hold fires a heavy", () => {
    const s = fightingSim(swordOnly, dummy());
    const tap = runCollect(s, 30, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    const tapSwing = tap.events.find((e) => e.type === "swing");
    expect(tapSwing).toMatchObject({ heavy: false, item: "sword" });
    expect(hits(tap.events)).toHaveLength(1);

    const hold = runCollect(s, 50, (t) => [input({ buttons: t < 12 ? BTN.RIGHT : 0 })]);
    expect(hold.events.find((e) => e.type === "swing")).toMatchObject({ heavy: true });
    expect(hits(hold.events)).toHaveLength(1);
  });

  it("left input uses the left-hand item and two-handers answer both", () => {
    const l = loadout("barbarian", "light", [["axe", "sword"]]);
    const s = fightingSim(l, dummy());
    const { events } = runCollect(s, 3, (t) => [input({ buttons: t === 0 ? BTN.LEFT : 0 })]);
    expect(events.find((e) => e.type === "swing")).toMatchObject({ item: "axe", hand: 0 });

    const ga = loadout("barbarian", "light", [["greataxe", "greataxe"]]);
    const s2 = fightingSim(ga, dummy());
    const f = s2.fighters[0];
    if (!f) throw new Error();
    expect(handItem(f, 0)?.id).toBe("greataxe");
    expect(handItem(f, 1)?.id).toBe("greataxe");
  });

  it("light attack damage follows content numbers and armor reduction", () => {
    const s = fightingSim(swordOnly, dummy("light"));
    // Force no crit by trying seeds until the roll is not 20.
    const { events } = runCollect(s, 30, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    const h = hits(events)[0];
    if (h?.type !== "hit") throw new Error("no hit");
    const expected = ITEMS.sword.tap.kind === "melee" ? ITEMS.sword.tap.damage * (1 - 0.1) : 0;
    expect(h.damage).toBeCloseTo(h.crit ? expected * 2 : expected, 1);
  });

  it("non-proficient items deal 25% less damage", () => {
    const sorcSword = loadout("sorcerer", "light", [[null, "sword"]]);
    const s = fightingSim(sorcSword, dummy("light"), 1.6, 99);
    const { events } = runCollect(s, 30, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    const h = hits(events)[0];
    if (h?.type !== "hit") throw new Error("no hit");
    const base = 10 * 0.75 * 0.9;
    expect(h.damage).toBeCloseTo(h.crit ? base * 2 : base, 1);
  });
});

describe("defense", () => {
  it("parry at block start negates damage and staggers the attacker", () => {
    const s = fightingSim(swordOnly, dummy());
    // Defender starts blocking right before the sword becomes active (windup 0.35s ≈ 11 ticks).
    const { events, state } = runCollect(s, 14, (t) => [
      input({ buttons: t === 0 ? BTN.RIGHT : 0 }),
      input({ buttons: t >= 8 ? BTN.BLOCK : 0 }),
    ]);
    expect(events.some((e) => e.type === "parry")).toBe(true);
    expect(hits(events)).toHaveLength(0);
    expect(state.fighters[0]?.stagger).toBeGreaterThan(0);
  });

  it("late block reduces damage by 60% and costs stamina", () => {
    const s = fightingSim(swordOnly, dummy());
    const { events, state } = runCollect(s, 16, (t) => [
      input({ buttons: t === 0 ? BTN.RIGHT : 0 }),
      input({ buttons: BTN.BLOCK }),
    ]);
    const h = hits(events)[0];
    if (h?.type !== "hit") throw new Error("no hit");
    expect(h.blocked).toBe(true);
    const raw = 10 * 0.9 * (h.crit ? 2 : 1);
    expect(h.damage).toBeCloseTo(raw * (1 - BLOCK.weapon.reduction), 1);
    expect(state.fighters[1]?.stamina).toBeLessThan(100);
  });

  it("shield blocks 90%", () => {
    const shielded = loadout("sorcerer", "light", [["shield", "staff"]]);
    const s = fightingSim(swordOnly, shielded);
    const { events } = runCollect(s, 16, (t) => [
      input({ buttons: t === 0 ? BTN.RIGHT : 0 }),
      input({ buttons: BTN.BLOCK }),
    ]);
    const h = hits(events)[0];
    if (h?.type !== "hit") throw new Error("no hit");
    const raw = 10 * 0.9 * (h.crit ? 2 : 1);
    expect(h.damage).toBeCloseTo(raw * 0.1, 1);
  });

  it("dodge i-frames evade a hit", () => {
    const s = fightingSim(swordOnly, dummy());
    const { events } = runCollect(s, 14, (t) => [
      input({ buttons: t === 0 ? BTN.RIGHT : 0 }),
      input({ buttons: t === 10 ? BTN.DODGE : 0, mx: 127 }),
    ]);
    expect(events.some((e) => e.type === "evade") || hits(events).length === 0).toBe(true);
  });

  it("poise break staggers the target", () => {
    const ga = loadout("barbarian", "light", [["greataxe", "greataxe"]]);
    const s = fightingSim(ga, dummy("light"), 2);
    // Greataxe light deals 25 poise; light armor has 30 → two hits stagger.
    const { events } = runCollect(s, 60, (t) => [input({ buttons: t === 0 || t === 30 ? BTN.RIGHT : 0 })]);
    expect(events.some((e) => e.type === "stagger" && e.target === 1)).toBe(true);
  });
});

describe("armor weights", () => {
  it("move speed and dodge type follow weight", () => {
    const speeds: Record<string, number> = {};
    for (const w of ["light", "medium", "heavy"] as const) {
      const s = fightingSim(loadout("barbarian", w), dummy(), 6);
      const end = run(s, 30, () => [input({ mx: 127, yaw: 0 })]);
      const f = end.fighters[0];
      if (!f) throw new Error();
      speeds[w] = Math.abs(f.x);
      expect(derivedStats(f.loadout).weight.dodge).toBe(ARMOR_WEIGHTS[w].dodge);
    }
    expect(speeds.light).toBeCloseTo(MOVE.baseSpeed * 1.0, 0);
    expect(speeds.medium).toBeLessThan(speeds.light ?? 0);
    expect(speeds.heavy).toBeLessThan(speeds.medium ?? 0);
  });

  it("dodge distance follows weight", () => {
    for (const w of ["light", "medium", "heavy"] as const) {
      const s = fightingSim(loadout("barbarian", w), dummy(), 6);
      const end = run(s, 20, (t) => [input({ buttons: t === 0 ? BTN.DODGE : 0, mx: t === 0 ? 127 : 0 })]);
      expect(Math.abs(end.fighters[0]?.x ?? 0)).toBeCloseTo(ARMOR_WEIGHTS[w].dodgeDistance, 0);
    }
  });

  it("poise follows weight", () => {
    for (const w of ["light", "medium", "heavy"] as const) {
      const s = createSim(1, [loadout("barbarian", w), dummy()]);
      expect(s.fighters[0]?.maxPoise).toBe(ARMOR_WEIGHTS[w].poise);
    }
  });
});

describe("class resources", () => {
  it("rage builds from damage and activates when full", () => {
    const s = fightingSim(swordOnly, dummy());
    const f = s.fighters[0];
    if (!f) throw new Error();
    f.rage = RAGE.max;
    const after = run(s, 2, (t) => [input({ buttons: t === 0 ? BTN.ABILITY : 0 })]);
    expect(after.fighters[0]?.rageActive).toBeGreaterThan(7.5);
    // Can't block during rage.
    const blocking = run(after, 3, () => [input({ buttons: BTN.BLOCK })]);
    expect(blocking.fighters[0]?.block).toBe(-1);
  });

  it("rage accrues from taking damage", () => {
    const s = fightingSim(loadout("sorcerer", "light", [[null, "sword"]]), loadout("barbarian", "light"));
    const end = run(s, 30, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    expect(end.fighters[1]?.rage).toBeGreaterThan(0);
  });

  it("sorcery points start at 3 and regenerate 1 per 5s", () => {
    const s = fightingSim(dummy(), swordOnly);
    expect(s.fighters[0]?.sp).toBe(SORCERY.start);
    const end = run(s, Math.ceil(5 / DT) + 1, () => []);
    expect(end.fighters[0]?.sp).toBe(SORCERY.start + 1);
  });

  it("twin metamagic fires two bolts and spends 2 SP", () => {
    const s = fightingSim(dummy(), swordOnly, 8);
    // ability x2: none → quicken → twin
    let cur = run(s, 4, (t) => [input({ buttons: t === 0 || t === 2 ? BTN.ABILITY : 0 })]);
    expect(cur.fighters[0]?.metamagic).toBe("twin");
    cur = run(cur, 12, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    expect(cur.fighters[0]?.sp).toBe(SORCERY.start - 2);
    expect(cur.projectiles.length).toBe(2);
  });

  it("quicken halves the wind-up", () => {
    const s = fightingSim(dummy(), swordOnly, 8);
    const cur = run(s, 2, (t) => [input({ buttons: t === 0 ? BTN.ABILITY : 0 })]);
    const after = run(cur, 2, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    const a = after.fighters[0]?.action;
    expect(a?.windup).toBeCloseTo(ITEMS.staff.tap.windup * SORCERY.quickenWindupMul, 3);
  });
});

describe("contraption", () => {
  it("pistol uses ammo, auto-reloads and caps rounds", () => {
    const gun = loadout("barbarian", "light", [[null, "pistol"]]);
    const s = fightingSim(gun, dummy(), 8);
    // Fan the hammer: empties the magazine.
    const fan = ITEMS.pistol.hold;
    const fanTicks = Math.ceil((fan.windup + (fan.kind === "fan" ? fan.duration : 0)) / DT) + 6;
    let cur = run(s, fanTicks, (t) => [input({ buttons: t < 10 ? BTN.RIGHT : 0 })]);
    expect(cur.fighters[0]?.ammo.pistol?.mag).toBe(0);
    expect(cur.fighters[0]?.ammo.pistol?.reload).toBeGreaterThan(0);
    cur = run(cur, Math.ceil(2.5 / DT) + 2, () => []);
    expect(cur.fighters[0]?.ammo.pistol?.mag).toBe(6);
    expect(cur.fighters[0]?.ammo.pistol?.reserve).toBe(6);
  });
});

describe("rounds", () => {
  it("KO ends the round and best-of-3 ends the match", () => {
    let s = fightingSim(swordOnly, dummy());
    for (let round = 0; round < 2; round++) {
      const [f0, f1] = s.fighters;
      if (!f0 || !f1) throw new Error();
      f1.hp = 1;
      f0.x = 0;
      f0.z = 0;
      f0.face = 0;
      f1.x = 0;
      f1.z = 1.6;
      s = run(s, 20, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
      expect(s.match.phase).toBe("roundEnd");
      s = run(s, Math.ceil(3 / DT) + 2, () => []);
      if (round === 0) s = run(s, Math.ceil(3 / DT) + 2, () => []);
    }
    expect(s.match.phase).toBe("matchEnd");
    expect(s.match.matchWinner).toBe(0);
  });

  it("round resets HP, stamina and resources", () => {
    let s = fightingSim(swordOnly, dummy());
    const f1 = s.fighters[1];
    if (!f1) throw new Error();
    f1.hp = 1;
    s = run(s, 20, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    s = run(s, Math.ceil(3 / DT) + 2, () => []);
    expect(s.match.phase).toBe("countdown");
    expect(s.fighters[1]?.hp).toBe(s.fighters[1]?.maxHp);
    expect(s.fighters[1]?.sp).toBe(SORCERY.start);
  });
});

describe("purity", () => {
  it("step does not mutate its input state", () => {
    const s = fightingSim(swordOnly, dummy());
    const before = JSON.stringify(s);
    step(s, [input({ buttons: BTN.RIGHT, my: 127 })], DT);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("ranged attacks are readable", () => {
  it(`every ranged attack gives at least ${MIN_RANGED_REACTION} s to parry at mid range, even quickened`, () => {
    for (const item of Object.values(ITEMS)) {
      for (const act of [item.tap, item.hold]) {
        if (act.kind === "melee" || act.kind === "beam") continue;
        const travel = act.kind === "projectile" ? MID_RANGE / act.speed : 0;
        // Quicken halves a focus's wind-up.
        const windup = item.category === "focus" ? act.windup * SORCERY.quickenWindupMul : act.windup;
        expect(windup + travel, `${item.id} ${act.kind}`).toBeGreaterThanOrEqual(MIN_RANGED_REACTION);
      }
    }
  });

  it("a block raised as the pistol fires parries the shot", () => {
    const gun = loadout("barbarian", "light", [[null, "pistol"]]);
    const s = fightingSim(gun, loadout("paladin", "light", [["shield", "sword"]]));
    const windupTicks = Math.round(ITEMS.pistol.tap.windup / DT);
    // Fighter 1 raises the block ~0.15 s before the shot lands: a human reacting to the 0.42 s wind-up.
    const out = runCollect(s, windupTicks + 10, (t) => [
      input({ buttons: t === 0 ? BTN.RIGHT : 0 }),
      input({ buttons: t >= windupTicks - Math.round(0.15 / DT) ? BTN.BLOCK : 0 }),
    ]);
    expect(out.events.some((e) => e.type === "parry")).toBe(true);
  });
});

describe("aim, guns and magic schools", () => {
  it("camera-facing aim turns the fighter to the camera yaw without moving", () => {
    const s = fightingSim(swordOnly, dummy(), 6);
    const out = run(s, 15, () => [input({ buttons: BTN.AIM, yaw: 16384 })]);
    expect(out.fighters[0]?.face).toBeCloseTo(Math.PI / 2, 2);
  });

  it("the Thunder Bucket blast sums its pellets into one hit and spends one shell", () => {
    const gun = loadout("barbarian", "light", [["blunderbuss", "blunderbuss"]]);
    const s = fightingSim(gun, dummy("none"), 2.5);
    const t = Math.ceil(ITEMS.blunderbuss.tap.windup / DT) + 3;
    const out = runCollect(s, t, (k) => [input({ buttons: k === 0 ? BTN.RIGHT : 0 })]);
    const h = out.events.filter((e) => e.type === "hit");
    expect(h).toHaveLength(1);
    expect((h[0] as { damage: number }).damage).toBeGreaterThan(ITEMS.blunderbuss.tap.kind === "scatter" ? 8 : 0);
    expect(out.state.fighters[0]?.ammo.blunderbuss?.mag).toBe(1);
  });

  it("each gun keeps its own magazine", () => {
    const kit = loadout("rogue", "light", [
      ["pistol", "dagger"],
      ["arquebus", "arquebus"],
    ]);
    const s = fightingSim(kit, dummy(), 8);
    expect(s.fighters[0]?.ammo.pistol?.mag).toBe(6);
    expect(s.fighters[0]?.ammo.arquebus?.mag).toBe(1);
  });

  it("Frost bolts chill, Fire bolts burn, Storm bolts hit poise harder", () => {
    const hitWith = (school: "fire" | "frost" | "storm" | "arcane") => {
      const sorc = { ...loadout("sorcerer", "light", [[null, "staff"]]), school };
      const s = fightingSim(sorc, dummy("none"), 4);
      const t = Math.ceil((ITEMS.staff.tap.windup + 0.4) / DT);
      return run(s, t, (k) => [input({ buttons: k === 0 ? BTN.RIGHT : 0 })]).fighters[1];
    };
    expect(hitWith("frost")?.chill).toBeGreaterThan(0);
    expect(hitWith("fire")?.burn).not.toBeNull();
    const storm = hitWith("storm");
    const arcane = hitWith("arcane");
    expect((storm?.maxPoise ?? 0) - (storm?.poise ?? 0)).toBeGreaterThan(
      (arcane?.maxPoise ?? 0) - (arcane?.poise ?? 0),
    );
  });
});

describe("modern weapons", () => {
  it("a Boom Pot explodes and hits every foe in its radius, spending its charge", () => {
    const thrower = loadout("rogue", "light", [["bomb", "dagger"]]);
    const s = fightingSim(thrower, dummy("none"), 5);
    const t = Math.ceil((ITEMS.bomb.tap.windup + 5 / 13 + 0.2) / DT);
    const out = runCollect(s, t, (k) => [input({ buttons: k === 0 ? BTN.LEFT : 0 })]);
    expect(out.events.some((e) => e.type === "explode")).toBe(true);
    expect(out.events.some((e) => e.type === "hit")).toBe(true);
    expect(out.state.fighters[0]?.ammo.bomb?.mag).toBe(0);
  });

  it("the flamethrower sets its target burning for 4 damage over 2 s on both tap and hold", () => {
    expect(ITEMS.flamethrower.burnOnHit).toEqual({ damage: 4, duration: 2 });
    const pyro = loadout("barbarian", "light", [["flamethrower", "flamethrower"]]);

    // Tap attack: applies 2 dps burn for 2 s (~4 burn damage across 120 centi-rounded ticks).
    const tapSim = fightingSim(pyro, dummy("none"), 3);
    const tapFireTicks = Math.ceil((ITEMS.flamethrower.tap.windup + 0.05) / DT);
    const afterTap = run(tapSim, tapFireTicks, (k) => [input({ buttons: k === 0 ? BTN.RIGHT : 0 })]);
    const tapFoe = afterTap.fighters[1];
    expect(tapFoe?.burn).not.toBeNull();
    expect(tapFoe?.burn?.dps).toBe(2);
    const hpAtBurnStart = tapFoe?.hp ?? 0;
    const burnRem = tapFoe?.burn?.t ?? 0;
    expect(burnRem).toBeGreaterThan(1.9);
    expect(burnRem).toBeLessThanOrEqual(2);
    const afterTapBurn = run(afterTap, Math.ceil((burnRem + 0.1) / DT), () => [input()]);
    expect(afterTapBurn.fighters[1]?.burn).toBeNull();
    const burnDealt = hpAtBurnStart - (afterTapBurn.fighters[1]?.hp ?? 0);
    expect(Math.abs(burnDealt - burnRem * 2)).toBeLessThan(0.5);

    // Hold attack: channels and applies the same 4-over-2-s burn on hit.
    const holdSim = fightingSim(pyro, dummy("none"), 4);
    const holdTicks = Math.ceil((0.25 + ITEMS.flamethrower.hold.windup + 0.35) / DT);
    const afterHold = run(holdSim, holdTicks, (k) => [input({ buttons: k < holdTicks - 2 ? BTN.LEFT : 0 })]);
    const holdFoe = afterHold.fighters[1];
    expect(holdFoe?.burn).not.toBeNull();
    expect(holdFoe?.burn?.dps).toBe(2);
  });
});
