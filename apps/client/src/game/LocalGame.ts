import { TICK_DT } from "@edgewrath/content";
import {
  type AiMode,
  type AiState,
  aiInput,
  createAi,
  createSim,
  type FighterLoadout,
  hashState,
  type InputFrame,
  type Replay,
  type SimEvent,
  type SimState,
  step,
  wrapAngle,
} from "@edgewrath/sim";
import type { GameMode, RenderFrame } from "./types.js";

export interface LocalGameOptions {
  player: FighterLoadout;
  opponent: FighterLoadout;
  aiMode: AiMode;
  seed: number;
  training?: boolean;
  /** Attract-mode demos: the AI also drives fighter 0 and local input is ignored. */
  playerAi?: AiMode;
}

/** M1 offline mode: the full sim runs in the browser against an AI dummy. */
export class LocalGame implements GameMode {
  readonly kind = "offline";
  readonly localId = 0;
  readonly showFoeResource = true;
  private prev: SimState;
  private state: SimState;
  private ai: AiState;
  private playerAi: AiState | null;
  private events: SimEvent[] = [];
  private frames: InputFrame[][] = [];

  constructor(private opts: LocalGameOptions) {
    this.state = createSim(opts.seed, [opts.player, opts.opponent], { matchRules: !opts.training });
    this.prev = this.state;
    this.ai = createAi(opts.seed ^ 0x9e3779b9, opts.aiMode);
    this.playerAi = opts.playerAi ? createAi(opts.seed ^ 0x51ed27, opts.playerAi) : null;
  }

  get sim(): SimState {
    return this.state;
  }

  get aiMode(): AiMode {
    return this.ai.mode;
  }

  tick(input: InputFrame): void {
    const aiIn = aiInput(this.ai, this.state, 1, TICK_DT);
    const mine = this.playerAi ? aiInput(this.playerAi, this.state, 0, TICK_DT) : input;
    const frame = [mine, aiIn];
    this.frames.push(frame);
    this.prev = this.state;
    this.state = step(this.state, frame, TICK_DT);
    this.events.push(...this.state.events);
  }

  frame(alpha: number): RenderFrame {
    const a = this.prev;
    const b = this.state;
    const poses = b.fighters.map((f, i) => {
      const p = a.fighters[i] ?? f;
      // Don't interpolate across round resets (teleports).
      const t = Math.hypot(f.x - p.x, f.z - p.z) > 3 ? 1 : alpha;
      return {
        x: p.x + (f.x - p.x) * t,
        z: p.z + (f.z - p.z) * t,
        face: p.face + wrapAngle(f.face - p.face) * t,
      };
    });
    const projectiles = b.projectiles.map((p) => {
      const old = a.projectiles.find((o) => o.id === p.id);
      return old ? { ...p, x: old.x + (p.x - old.x) * alpha, z: old.z + (p.z - old.z) * alpha } : p;
    });
    return { localId: 0, fighters: b.fighters, poses, projectiles, match: b.match, tick: b.tick };
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  debugLines(): string[] {
    return [`mode offline · tick ${this.state.tick} · hash ${hashState(this.state)}`];
  }

  /** Export the recorded inputs so the match can be replayed headlessly. */
  exportReplay(): Replay {
    return {
      version: 1,
      seed: this.opts.seed,
      dt: TICK_DT,
      loadouts: [this.opts.player, this.opts.opponent],
      config: { matchRules: !this.opts.training },
      frames: this.frames,
    };
  }

  dispose(): void {}
}
