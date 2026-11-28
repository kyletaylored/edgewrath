import {
  type FighterLoadout,
  HordeRunner,
  type InputFrame,
  type SimEvent,
  type SimState,
  wrapAngle,
} from "@edgewrath/sim";
import type { GameMode, RenderFrame } from "./types.js";

/** Offline horde run (guests without a server): same HordeRunner as the Durable Object, no rewards. */
export class LocalHorde implements GameMode {
  readonly kind = "offline";
  readonly localId = 0;
  readonly showFoeResource = false;
  readonly horde = true;
  private runner: HordeRunner;
  private prev: SimState;
  private events: SimEvent[] = [];

  constructor(player: FighterLoadout, seed: number, startWave = 1) {
    this.runner = new HordeRunner(seed, player, { startWave });
    this.prev = this.runner.state;
  }

  get sim(): SimState {
    return this.runner.state;
  }

  tick(input: InputFrame): void {
    this.prev = this.runner.state;
    this.runner.tick(input);
    this.events.push(...this.runner.state.events);
  }

  frame(alpha: number): RenderFrame {
    const a = this.prev;
    const b = this.runner.state;
    const poses = b.fighters.map((f, i) => {
      const p = a.fighters[i] ?? f;
      const t = Math.hypot(f.x - p.x, f.z - p.z) > 3 || p.spawn !== f.spawn ? 1 : alpha;
      return { x: p.x + (f.x - p.x) * t, z: p.z + (f.z - p.z) * t, face: p.face + wrapAngle(f.face - p.face) * t };
    });
    const projectiles = b.projectiles.map((p) => {
      const old = a.projectiles.find((o) => o.id === p.id);
      return old ? { id: p.id, x: old.x + (p.x - old.x) * alpha, z: old.z + (p.z - old.z) * alpha } : p;
    });
    return { localId: 0, fighters: b.fighters, poses, projectiles, match: b.match, horde: b.horde, tick: b.tick };
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  dispose(): void {}
}
