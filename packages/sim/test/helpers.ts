import type { ArmorChoice, HandSet } from "@edgewrath/content";
import { CLASSES, type ClassId, MATCH, TICK_DT } from "@edgewrath/content";
import type { FighterLoadout, SimState } from "../src/index.js";
import { BTN, createSim, type InputFrame, quantizeYaw, step } from "../src/index.js";

export const DT = TICK_DT;

export function loadout(cls: ClassId, armor: ArmorChoice = "light", sets?: HandSet[]): FighterLoadout {
  return { cls, armor, sets: sets ?? [...CLASSES[cls].defaultSets] };
}

export function input(partial: Partial<InputFrame> = {}): InputFrame {
  return { seq: 0, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0, ...partial };
}

/** A sim already in the fighting phase, fighters placed `gap` meters apart facing each other. */
export function fightingSim(a: FighterLoadout, b: FighterLoadout, gap = 1.6, seed = 1234): SimState {
  let s = createSim(seed, [a, b]);
  const ticks = Math.ceil(MATCH.countdown / DT) + 1;
  for (let i = 0; i < ticks; i++) s = step(s, [], DT);
  const [f0, f1] = s.fighters;
  if (!f0 || !f1) throw new Error("fighters missing");
  f0.x = 0;
  f0.z = 0;
  f0.face = 0;
  f1.x = 0;
  f1.z = gap;
  f1.face = Math.PI;
  return s;
}

export function run(s: SimState, ticks: number, inputs: (tick: number) => (InputFrame | undefined)[]): SimState {
  let cur = s;
  for (let i = 0; i < ticks; i++) cur = step(cur, inputs(i), DT);
  return cur;
}

/** Collect every event emitted over a run. */
export function runCollect(
  s: SimState,
  ticks: number,
  inputs: (tick: number) => (InputFrame | undefined)[],
): { state: SimState; events: SimState["events"] } {
  let cur = s;
  const events: SimState["events"] = [];
  for (let i = 0; i < ticks; i++) {
    cur = step(cur, inputs(i), DT);
    events.push(...cur.events);
  }
  return { state: cur, events };
}

export const TAP_RIGHT = (tick: number) => (tick === 0 ? BTN.RIGHT : 0);
export const yawToward = (rad: number) => quantizeYaw(rad);
