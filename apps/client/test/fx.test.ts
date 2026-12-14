import { Color3, DirectionalLight, NullEngine, Scene, ShadowGenerator, Vector3 } from "@babylonjs/core";
import { ITEMS, TICK_DT } from "@edgewrath/content";
import { BTN, createSim, type FighterLoadout, type InputFrame, NEUTRAL_INPUT, step } from "@edgewrath/sim";
import { describe, expect, it } from "vitest";
import { FighterView } from "../src/render/FighterView.js";
import { Fx } from "../src/render/Fx.js";

function makeInput(seq: number, buttons = 0): InputFrame {
  return { ...NEUTRAL_INPUT, seq, buttons };
}

function createTestScene() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sun = new DirectionalLight("sun", new Vector3(0, -1, 1), scene);
  const shadows = new ShadowGenerator(128, sun);
  return { engine, scene, shadows };
}

describe("Fx and FighterView flamethrower fire and target burn visuals", () => {
  it("renders flowing flame lobes and puffs (no laser cylinder) on both flamethrower tap and hold, and shows burn FX for the 2 s burn", () => {
    const { engine, scene, shadows } = createTestScene();
    const fx = new Fx(scene);

    const pyro: FighterLoadout = {
      cls: "barbarian",
      armor: "light",
      sets: [["flamethrower", "flamethrower"]],
    };
    const foe: FighterLoadout = {
      cls: "sorcerer",
      armor: "none",
      sets: [[null, "staff"]],
    };

    let state = createSim(7, [pyro, foe]);
    state.match.phase = "fighting";
    state.match.timer = 90;
    const a = state.fighters[0];
    const b = state.fighters[1];
    if (!a || !b) throw new Error("expected two fighters");
    a.x = 0;
    a.z = -1.5;
    a.face = 0;
    b.x = 0;
    b.z = 1.5;
    b.face = Math.PI;

    const viewA = new FighterView(scene, shadows, a, new Color3(0.8, 0.2, 0.2));
    const viewB = new FighterView(scene, shadows, b, new Color3(0.2, 0.4, 0.8));
    let seq = 0;

    const syncFrame = (dt: number) => {
      const poses = state.fighters.map((f) => ({ x: f.x, z: f.z, face: f.face }));
      const f0 = state.fighters[0];
      const f1 = state.fighters[1];
      const p0 = poses[0];
      const p1 = poses[1];
      if (f0 && p0) viewA.update(dt, f0, p0);
      if (f1 && p1) viewB.update(dt, f1, p1);
      fx.syncBeams(state.fighters, poses, (id, hand) => (id === 0 ? viewA : viewB).handPosition(hand));
      fx.update(dt);
    };

    // 1. Tap attack: press on tick 1, release on tick 2, step past wind-up so the gout discharges.
    state = step(state, [makeInput(++seq, BTN.RIGHT), NEUTRAL_INPUT], TICK_DT);
    state = step(state, [makeInput(++seq, 0), NEUTRAL_INPUT], TICK_DT);
    const tapWindupTicks = Math.ceil((ITEMS.flamethrower.tap.windup + 0.04) / TICK_DT);
    for (let i = 0; i < tapWindupTicks; i++) {
      state = step(state, [makeInput(++seq, 0), NEUTRAL_INPUT], TICK_DT);
      syncFrame(TICK_DT);
    }

    const enabledFlameLobes = () => scene.meshes.filter((m) => m.name.startsWith("flameStream_0_") && m.isEnabled());
    const enabledLaserBeams = () => scene.meshes.filter((m) => m.name.startsWith("beam") && m.isEnabled());
    const flamePuffs = () => scene.meshes.filter((m) => m.name === "flamePuff");
    const enabledBurnTongues = () => scene.meshes.filter((m) => m.name.startsWith("burnFlame_1_") && m.isEnabled());
    const burnEmbers = () => scene.meshes.filter((m) => m.name === "burnEmber");
    const foeTorsoGlow = () => {
      const torso = scene.meshes.find((m) => m.name === "f1torsoMesh");
      return (torso?.material as { emissiveColor?: Color3 } | undefined)?.emissiveColor?.r ?? 0;
    };

    expect(enabledFlameLobes().length).toBe(6);
    expect(enabledLaserBeams().length).toBe(0);
    expect(flamePuffs().length).toBeGreaterThan(0);
    // Lobes expand into a cone from nozzle to tip rather than staying a uniform cylinder.
    const lobeWidths = enabledFlameLobes().map((m) => m.scaling.x);
    expect(lobeWidths[lobeWidths.length - 1] ?? 0).toBeGreaterThan(lobeWidths[0] ?? 0);

    // Target was hit and is visibly burning (clinging tongues, embers, and body firelight).
    expect(state.fighters[1]?.burn).not.toBeNull();
    expect(enabledBurnTongues().length).toBe(4);
    expect(burnEmbers().length).toBeGreaterThan(0);
    expect(foeTorsoGlow()).toBeGreaterThan(0.1);

    // Advance past the 2-second burn and reload so the burn expires and ammo refills.
    const waitTicks = Math.ceil(3.3 / TICK_DT);
    for (let i = 0; i < waitTicks; i++) {
      state = step(state, [makeInput(++seq, 0), NEUTRAL_INPUT], TICK_DT);
      syncFrame(TICK_DT);
    }
    expect(state.fighters[1]?.burn).toBeNull();
    expect(enabledBurnTongues().length).toBe(0);
    expect(foeTorsoGlow()).toBe(0);

    // 2. Hold attack: hold left button past HOLD_THRESHOLD + hold wind-up so sustained flame stream channels.
    const holdTicks = Math.ceil((0.25 + ITEMS.flamethrower.hold.windup + 0.2) / TICK_DT);
    for (let i = 0; i < holdTicks; i++) {
      state = step(state, [makeInput(++seq, BTN.LEFT), NEUTRAL_INPUT], TICK_DT);
      syncFrame(TICK_DT);
    }
    expect(state.fighters[0]?.action?.heavy).toBe(true);
    expect(enabledFlameLobes().length).toBe(6);
    expect(enabledLaserBeams().length).toBe(0);
    expect(state.fighters[1]?.burn).not.toBeNull();
    expect(enabledBurnTongues().length).toBe(4);
    expect(foeTorsoGlow()).toBeGreaterThan(0.1);

    // 3. Sorcerer's focus beam still renders as the arcane beam cylinder.
    const sorcHoldTicks = Math.ceil((0.25 + ITEMS.staff.hold.windup + 0.15) / TICK_DT);
    for (let i = 0; i < sorcHoldTicks; i++) {
      state = step(state, [makeInput(++seq, 0), makeInput(seq, BTN.RIGHT)], TICK_DT);
      syncFrame(TICK_DT);
    }
    expect(scene.meshes.some((m) => m.name === "beam1" && m.isEnabled())).toBe(true);

    fx.dispose();
    viewA.dispose();
    viewB.dispose();
    scene.dispose();
    engine.dispose();
  });
});
