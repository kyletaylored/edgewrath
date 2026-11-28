import { ARMOR_WEIGHTS, STAMINA, TAUNT } from "@edgewrath/content";
import { describe, expect, it } from "vitest";
import { BTN, createSim, derivedStats, type FighterLoadout, type SimState } from "../src/index.js";
import { fightingSim, input, loadout, run, runCollect } from "./helpers.js";

const target = () => loadout("sorcerer", "light", [[null, "staff"]]);

function firstHit(events: SimState["events"]) {
  const h = events.find((e) => e.type === "hit");
  if (!h || h.type !== "hit") throw new Error("no hit");
  return h;
}

function swordHit(attacker: FighterLoadout): number {
  const s = fightingSim(attacker, target(), 1.6, 4242);
  const h = firstHit(runCollect(s, 30, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]).events);
  return h.crit ? h.damage / 2 : h.damage;
}

describe("metal tiers", () => {
  it("each tier above Iron adds +10% item damage", () => {
    const iron = swordHit({ ...loadout("barbarian", "light", [[null, "sword"]]) });
    const star = swordHit({ ...loadout("barbarian", "light", [[null, "sword"]]), tiers: { sword: 3 } });
    expect(star / iron).toBeCloseTo(1.3, 1);
  });

  it("each armor tier adds +5% damage reduction", () => {
    const base = derivedStats(loadout("barbarian", "heavy")).damageReduction;
    const steel = derivedStats({ ...loadout("barbarian", "heavy"), armorTier: 1 }).damageReduction;
    expect(steel - base).toBeCloseTo(0.05, 5);
    expect(derivedStats({ ...loadout("barbarian", "none"), armorTier: 3 }).damageReduction).toBeCloseTo(0.15, 5);
  });
});

describe("traits", () => {
  it("Gym Rat: +10 HP, −10% regen", () => {
    const s = createSim(1, [{ ...loadout("barbarian"), trait: "gymRat" }, target()]);
    expect(s.fighters[0]?.maxHp).toBe(130);
    expect(derivedStats({ ...loadout("barbarian", "light"), trait: "gymRat" }).staminaRegenMul).toBeCloseTo(
      ARMOR_WEIGHTS.light.staminaRegenMul * 0.9,
      5,
    );
  });

  it("Glass Jaw: +15% stamina; Thick Skull: +20% poise, slower", () => {
    const s = createSim(1, [
      { ...loadout("barbarian"), trait: "glassJaw" },
      { ...target(), trait: "thickSkull" },
    ]);
    expect(s.fighters[0]?.maxStamina).toBe(Math.round(STAMINA.max * 1.15));
    expect(s.fighters[0]?.stamina).toBe(s.fighters[0]?.maxStamina);
    expect(s.fighters[1]?.maxPoise).toBe(Math.round(ARMOR_WEIGHTS.light.poise * 1.2));
    expect(derivedStats({ ...target(), trait: "thickSkull" }).moveSpeedMul).toBeCloseTo(0.92, 5);
  });

  it("Cowardly Legs: −10% damage", () => {
    const base = swordHit(loadout("barbarian", "light", [[null, "sword"]]));
    const coward = swordHit({ ...loadout("barbarian", "light", [[null, "sword"]]), trait: "cowardlyLegs" });
    expect(coward / base).toBeCloseTo(0.9, 1);
  });

  it("Lucky: 8% crit chance", () => {
    expect(derivedStats({ ...loadout("barbarian"), trait: "lucky" }).critChance).toBe(0.08);
  });

  it("Loudmouth: taunting restores 10 stamina with a 6 s cooldown", () => {
    const s = fightingSim({ ...loadout("barbarian"), trait: "loudmouth" }, target(), 6);
    const f = s.fighters[0];
    if (!f) throw new Error();
    f.stamina = 50;
    const { state, events } = runCollect(s, 3, (t) => [input({ buttons: t === 0 ? BTN.TAUNT : 0 })]);
    expect(events.find((e) => e.type === "taunt")).toMatchObject({ stamina: 10 });
    expect(state.fighters[0]?.stamina).toBeGreaterThanOrEqual(60);
    // Can't attack mid-taunt.
    const during = runCollect(state, 3, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    expect(during.events.some((e) => e.type === "swing")).toBe(false);
    // After the emote, a second taunt within the cooldown restores nothing.
    const later = run(state, Math.ceil(TAUNT.duration * 30) + 2, () => []);
    const again = runCollect(later, 2, (t) => [input({ buttons: t === 0 ? BTN.TAUNT : 0 })]);
    expect(again.events.find((e) => e.type === "taunt")).toMatchObject({ stamina: 0 });
  });
});

describe("flawless rounds", () => {
  it("counts a round won without taking damage", () => {
    let s = fightingSim(loadout("barbarian", "light", [[null, "sword"]]), target());
    const foe = s.fighters[1];
    if (!foe) throw new Error();
    foe.hp = 1;
    s = run(s, 20, (t) => [input({ buttons: t === 0 ? BTN.RIGHT : 0 })]);
    expect(s.match.phase).toBe("roundEnd");
    expect(s.match.flawlessRounds).toEqual([1, 0]);
  });
});
