import { MATCH } from "@edgewrath/content";
import {
  type FighterLoadout,
  HordeRunner,
  type InputFrame,
  NEUTRAL_INPUT,
  type SimEvent,
  type SimState,
} from "@edgewrath/sim";

const MAX_QUEUE = 4;
const EVENT_HISTORY_TICKS = 4;

/**
 * Pure horde-run orchestration for one player: input buffering, the authoritative HordeRunner,
 * disconnect grace. No Workers APIs (Durable Object, tests and a Node fallback can all use it).
 */
export class ServerHorde {
  runner: HordeRunner;
  key: string;
  queue: InputFrame[] = [];
  lastInput: InputFrame = { ...NEUTRAL_INPUT };
  ack = 0;
  received = 0;
  connected = true;
  disconnectedAt = 0;
  ended = false;
  abandoned = false;
  private history: [number, SimEvent[]][] = [];

  constructor(seed: number, key: string, loadout: FighterLoadout, startWave = 1) {
    this.key = key;
    this.runner = new HordeRunner(seed, loadout, { startWave });
  }

  get state(): SimState {
    return this.runner.state;
  }

  receiveInputs(frames: InputFrame[]): void {
    for (const f of frames) {
      if (f.seq <= this.received) continue;
      this.received = f.seq;
      this.queue.push(f);
    }
    while (this.queue.length > MAX_QUEUE) this.queue.shift();
  }

  tick(now: number): { tick: number; state: SimState; events: [number, SimEvent[]][] } | null {
    if (this.ended) return null;
    let input = NEUTRAL_INPUT;
    if (this.connected) {
      const next = this.queue.shift();
      if (next) {
        this.lastInput = next;
        this.ack = next.seq;
        input = next;
      } else input = this.lastInput;
    }
    const s = this.runner.tick(input);
    this.history.push([s.tick, s.events]);
    if (this.history.length > EVENT_HISTORY_TICKS) this.history.shift();
    if (this.runner.over) this.ended = true;
    if (!this.connected && now - this.disconnectedAt > MATCH.disconnectGrace * 1000) {
      this.ended = true;
      this.abandoned = true;
    }
    return { tick: s.tick, state: { ...s, events: [] }, events: [...this.history] };
  }
}
