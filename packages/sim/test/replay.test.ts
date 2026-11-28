import { describe, expect, it } from "vitest";
import {
  aiInput,
  createAi,
  createSim,
  hashState,
  type InputFrame,
  type Replay,
  runReplay,
  step,
} from "../src/index.js";
import { DT, loadout } from "./helpers.js";

/** Record an AI-vs-AI match, then replay the recorded inputs headlessly. */
function record(seed: number, ticks: number): { replay: Replay; finalHash: string } {
  const loadouts = [loadout("barbarian", "medium"), loadout("sorcerer", "light")];
  const ais = [createAi(seed + 1, "brawler"), createAi(seed + 2, "sparring")];
  let state = createSim(seed, loadouts);
  const frames: InputFrame[][] = [];
  for (let t = 0; t < ticks; t++) {
    const frame = ais.map((ai, i) => aiInput(ai, state, i, DT));
    frames.push(frame);
    state = step(state, frame, DT);
  }
  return { replay: { version: 1, seed, dt: DT, loadouts, frames }, finalHash: hashState(state) };
}

describe("determinism", () => {
  it("a recorded input sequence replays to an identical final state", () => {
    const { replay, finalHash } = record(42, 3000);
    const replayed = runReplay(JSON.parse(JSON.stringify(replay)) as Replay);
    expect(hashState(replayed)).toBe(finalHash);
  });

  it("the recorded match actually contains combat", () => {
    const { replay } = record(7, 3000);
    let state = createSim(replay.seed, replay.loadouts);
    let hits = 0;
    for (const f of replay.frames) {
      state = step(state, f, replay.dt);
      hits += state.events.filter((e) => e.type === "hit").length;
    }
    expect(hits).toBeGreaterThan(5);
  });

  it("different seeds diverge", () => {
    expect(record(1, 600).finalHash).not.toBe(record(2, 600).finalHash);
  });
});
