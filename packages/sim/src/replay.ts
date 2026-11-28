import type { InputFrame } from "./input.js";
import { createSim, step } from "./step.js";
import type { FighterLoadout, SimConfig, SimState } from "./types.js";

/** A recorded match: the seed, the loadouts and every tick's inputs. */
export interface Replay {
  version: 1;
  seed: number;
  dt: number;
  loadouts: FighterLoadout[];
  config?: Partial<SimConfig>;
  /** frames[tick][fighter] */
  frames: InputFrame[][];
}

export function runReplay(replay: Replay): SimState {
  let state = createSim(replay.seed, replay.loadouts, replay.config);
  for (const frame of replay.frames) state = step(state, frame, replay.dt);
  return state;
}
