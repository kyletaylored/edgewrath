import { ENEMIES, TICK_DT } from "@edgewrath/content";
import { type AiMode, type AiState, aiInput, createAi } from "./ai.js";
import { createHordeSim, type HordeOptions } from "./horde.js";
import { type InputFrame, NEUTRAL_INPUT } from "./input.js";
import { step } from "./step.js";
import type { Fighter, FighterLoadout, SimState } from "./types.js";

const AI_FOR: Record<string, AiMode> = { melee: "brawler", ranged: "sparring", brute: "sparring", boss: "brawler" };

/**
 * Drives a horde run: the player's input plus one AI per enemy slot (reset on each respawn).
 * Pure TypeScript, so the HordeRun Durable Object, offline play and tests share it.
 */
export class HordeRunner {
  state: SimState;
  private ais = new Map<number, { spawn: number; ai: AiState }>();

  constructor(
    private seed: number,
    player: FighterLoadout,
    opts: HordeOptions = {},
  ) {
    this.state = createHordeSim(seed, player, opts);
  }

  private aiFor(f: Fighter): AiState {
    const cur = this.ais.get(f.id);
    if (cur && cur.spawn === f.spawn) return cur.ai;
    const def = f.loadout.enemy ? ENEMIES[f.loadout.enemy] : null;
    const ai = createAi(
      (this.seed ^ Math.imul(f.id + 1, 2654435761) ^ Math.imul(f.spawn, 40503)) >>> 0,
      AI_FOR[def?.ai ?? "melee"] ?? "brawler",
    );
    this.ais.set(f.id, { spawn: f.spawn, ai });
    return ai;
  }

  inputs(playerInput: InputFrame): InputFrame[] {
    return this.state.fighters.map((f) => {
      if (f.id === 0) return playerInput;
      if (f.team === 1 && f.active && f.hp > 0) return aiInput(this.aiFor(f), this.state, f.id, TICK_DT);
      return NEUTRAL_INPUT;
    });
  }

  tick(playerInput: InputFrame): SimState {
    this.state = step(this.state, this.inputs(playerInput), TICK_DT);
    return this.state;
  }

  get over(): boolean {
    return this.state.horde?.phase === "over";
  }
}
