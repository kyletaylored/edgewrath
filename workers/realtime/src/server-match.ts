import { MATCH, TICK_DT } from "@edgewrath/content";
import type { TickStats } from "@edgewrath/protocol";
import {
  createSim,
  type FighterLoadout,
  type InputFrame,
  NEUTRAL_INPUT,
  type SimEvent,
  type SimState,
  step,
} from "@edgewrath/sim";

/**
 * Pure match orchestration: input buffering, the authoritative sim loop, round
 * and forfeit rules and tick-timing stats. No Workers APIs, so it runs in the
 * MatchRoom Durable Object, in Vitest, and in the Node fallback server unchanged.
 */

/** Keep at most this many future inputs per player; extras are dropped (anti speed-hack, bounds latency). */
const MAX_QUEUE = 4;
const EVENT_HISTORY_TICKS = 4;
const STATS_WINDOW = 300;

export interface SlotMeta {
  accountId: string;
  characterId: string;
}

export interface PlayerSlot {
  guest: string;
  /** Signed-in players only: who gets paid. Guests play for glory. */
  meta: SlotMeta | null;
  loadout: FighterLoadout;
  queue: InputFrame[];
  lastInput: InputFrame;
  /** Highest seq applied by the sim. */
  ack: number;
  /** Highest seq ever accepted into the queue. */
  received: number;
  connected: boolean;
  disconnectedAt: number;
}

export interface Snapshot {
  tick: number;
  state: SimState;
  events: [number, SimEvent[]][];
}

export type MatchStatus = "waiting" | "playing" | "ended";

export class ServerMatch {
  readonly slots: (PlayerSlot | null)[] = [null, null];
  state: SimState | null = null;
  status: MatchStatus = "waiting";
  endReason: "ko" | "forfeit" | null = null;
  winner = -1;
  private eventHistory: [number, SimEvent[]][] = [];
  private intervals: number[] = [];
  private lastTickAt = 0;
  /** Inputs that arrived when the queue was empty (server had to repeat the last input). */
  starvedTicks = 0;
  droppedInputs = 0;
  /** True when the most recent join() re-attached an existing slot. */
  lastJoinWasReconnect = false;

  constructor(private readonly seed: number) {}

  /** Join or rejoin. Returns the slot index, or -1 if the room is full. */
  join(guest: string, loadout: FighterLoadout, now: number, meta: SlotMeta | null = null): number {
    const existing = this.slots.findIndex((s) => s?.guest === guest);
    this.lastJoinWasReconnect = existing >= 0;
    if (existing >= 0) {
      const s = this.slots[existing];
      if (s) {
        s.connected = true;
        s.disconnectedAt = 0;
        s.queue = [];
      }
      return existing;
    }
    if (this.status !== "waiting") return -1;
    const free = this.slots.indexOf(null);
    if (free < 0) return -1;
    this.slots[free] = {
      guest,
      meta,
      loadout,
      queue: [],
      lastInput: { ...NEUTRAL_INPUT },
      ack: 0,
      received: 0,
      connected: true,
      disconnectedAt: 0,
    };
    if (this.slots.every((s) => s !== null)) {
      this.state = createSim(
        this.seed,
        this.slots.map((s) => (s as PlayerSlot).loadout),
      );
      this.status = "playing";
      this.lastTickAt = now;
    }
    return free;
  }

  leave(guest: string, now: number): void {
    const s = this.slots.find((p) => p?.guest === guest);
    if (!s) return;
    if (this.status === "waiting") {
      this.slots[this.slots.indexOf(s)] = null;
      return;
    }
    s.connected = false;
    s.disconnectedAt = now;
  }

  slotOf(guest: string): number {
    return this.slots.findIndex((s) => s?.guest === guest);
  }

  receiveInputs(slot: number, frames: InputFrame[]): void {
    const s = this.slots[slot];
    if (!s) return;
    for (const f of frames) {
      if (f.seq <= s.received) continue; // duplicate (inputs are resent until acked)
      s.received = f.seq;
      s.queue.push(f);
    }
    while (s.queue.length > MAX_QUEUE) {
      s.queue.shift();
      this.droppedInputs++;
    }
  }

  /** Advance one authoritative tick. `now` in ms, used only for timing stats and forfeits. */
  tick(now: number): Snapshot | null {
    if (this.lastTickAt > 0) {
      this.intervals.push(now - this.lastTickAt);
      if (this.intervals.length > STATS_WINDOW) this.intervals.shift();
    }
    this.lastTickAt = now;
    if (this.status !== "playing" || !this.state) return null;

    const inputs = this.slots.map((s) => {
      if (!s?.connected) return NEUTRAL_INPUT;
      const next = s.queue.shift();
      if (next) {
        s.lastInput = next;
        s.ack = next.seq;
        return next;
      }
      this.starvedTicks++;
      return s.lastInput;
    });
    this.state = step(this.state, inputs, TICK_DT);
    this.eventHistory.push([this.state.tick, this.state.events]);
    if (this.eventHistory.length > EVENT_HISTORY_TICKS) this.eventHistory.shift();

    if (this.state.match.phase === "matchEnd") {
      this.status = "ended";
      this.endReason = "ko";
      this.winner = this.state.match.matchWinner;
    }
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s && !s.connected && now - s.disconnectedAt > MATCH.disconnectGrace * 1000 && this.status === "playing") {
        this.status = "ended";
        this.endReason = "forfeit";
        this.winner = i === 0 ? 1 : 0;
      }
    }
    return { tick: this.state.tick, state: { ...this.state, events: [] }, events: [...this.eventHistory] };
  }

  stats(): TickStats {
    const n = this.intervals.length;
    if (n === 0) return { mean: 0, p95: 0, samples: 0 };
    const mean = this.intervals.reduce((a, b) => a + b, 0) / n;
    const sorted = [...this.intervals].sort((a, b) => a - b);
    const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))] ?? 0;
    return { mean, p95, samples: n };
  }

  /** |interval - nominal| percentile, for the M2 go/no-go (target p95 within ±10 ms). */
  deviationP95(nominalMs: number): number {
    const devs = this.intervals.map((i) => Math.abs(i - nominalMs)).sort((a, b) => a - b);
    return devs[Math.min(devs.length - 1, Math.floor(devs.length * 0.95))] ?? 0;
  }
}
