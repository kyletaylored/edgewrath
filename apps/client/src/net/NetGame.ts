import { TICK_DT } from "@edgewrath/content";
import {
  type ClientMessage,
  decodeServer,
  encode,
  MAX_INPUTS_PER_MESSAGE,
  type PlayerPlate,
  PROTOCOL_VERSION,
  type ServerMessage,
  type TickStats,
  unpackState,
} from "@edgewrath/protocol";
import {
  type Fighter,
  type FighterLoadout,
  type InputFrame,
  NEUTRAL_INPUT,
  type SimEvent,
  type SimState,
  step,
  wrapAngle,
} from "@edgewrath/sim";
import PartySocket from "partysocket";
import type { GameMode, RenderFrame } from "../game/types.js";
import type { Pose } from "../render/CameraRig.js";
import { LinkSim } from "./LinkSim.js";

const TICK_MS = TICK_DT * 1000;
/** Opponent is drawn ~100 ms in the past (PRD §4.3). */
const INTERP_TICKS = 3;
const MAX_PENDING = 90;
const CORRECTION_EPS = 0.05; // meters

interface Snap {
  tick: number;
  state: SimState;
}

export interface NetGameOptions {
  host: string;
  room: string;
  guest: string;
  loadout: FighterLoadout;
  characterId?: string;
  /** "match-room" (1v1, default) or "horde-run". */
  party?: string;
  /** Dev-only horde start wave (ignored by the server outside dev). */
  startWave?: number;
  link: LinkSim;
  debugRoot: HTMLElement;
  onStatus(text: string): void;
}

/**
 * M2 networked 1v1. The server is authoritative; this client:
 *  - predicts its own fighter by running the shared sim on local inputs,
 *  - reconciles on every snapshot (rewind to server state, replay unacked inputs),
 *  - renders the opponent ~100 ms in the past, interpolated between snapshots.
 */
export class NetGame implements GameMode {
  readonly kind = "online";
  readonly showFoeResource = false;
  private players: PlayerPlate[] = [];

  plates(): readonly PlayerPlate[] {
    return this.players;
  }
  localId = 0;

  private sock: PartySocket;
  private predicted: SimState | null = null;
  private prevPredicted: SimState | null = null;
  private pending: InputFrame[] = [];
  private snaps: Snap[] = [];
  private lastEventTick = 0;
  private events: SimEvent[] = [];
  private renderTick = 0;
  private lastFrameAt = performance.now();
  private errX = 0;
  private errZ = 0;
  private forcedEnd: { winner: number } | null = null;

  // Debug stats.
  private rtt = 0;
  private pingId = 0;
  private serverStats: TickStats = { mean: 0, p95: 0, samples: 0 };
  private snapTimes: number[] = [];
  private corrections: number[] = [];
  correctionsTotal = 0;
  private lastCorrection = 0;
  private serverQueued = 0;
  private queuedEma = 1.5;
  private timers: number[] = [];
  private debugVisible = true;

  private rewardsResolve!: (r: RewardMsg | null) => void;
  /** Resolves with the server's reward message (or null after a timeout). */
  readonly rewards: Promise<RewardMsg | null>;
  private readyResolve!: () => void;
  private readyReject!: (e: Error) => void;
  readonly ready: Promise<void>;

  constructor(private opts: NetGameOptions) {
    this.rewards = new Promise((res) => {
      this.rewardsResolve = res;
    });
    this.ready = new Promise((res, rej) => {
      this.readyResolve = res;
      this.readyReject = rej;
    });
    this.sock = new PartySocket({
      host: opts.host,
      party: opts.party ?? "match-room",
      room: opts.room,
      id: opts.guest,
      query: { guest: opts.guest },
    });
    this.sock.addEventListener("open", () =>
      this.send({
        t: "hello",
        v: PROTOCOL_VERSION,
        loadout: opts.loadout,
        characterId: opts.characterId,
        startWave: opts.startWave,
      }),
    );
    this.sock.addEventListener("message", (e: MessageEvent) => {
      const data = String(e.data);
      opts.link.incoming(() => this.onMessage(data));
    });
    this.sock.addEventListener("close", () => {
      if (!this.forcedEnd) opts.onStatus("Connection lost — reconnecting…");
    });
    this.timers.push(window.setInterval(() => this.ping(), 1000));
    this.timers.push(window.setInterval(() => this.renderDebug(), 250));
    window.addEventListener("keydown", this.onKey);
    opts.debugRoot.hidden = false;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.code === "F3") {
      e.preventDefault();
      this.debugVisible = !this.debugVisible;
      this.opts.debugRoot.hidden = !this.debugVisible;
    }
  };

  private send(msg: ClientMessage): void {
    const raw = encode(msg);
    this.opts.link.outgoing(() => {
      if (this.sock.readyState === WebSocket.OPEN) this.sock.send(raw);
    });
  }

  private ping(): void {
    this.send({ t: "ping", id: ++this.pingId, c: performance.now() });
  }

  private onMessage(raw: string): void {
    const m = decodeServer(raw);
    if (!m) return;
    this.handle(m);
  }

  private handle(m: ServerMessage): void {
    switch (m.t) {
      case "welcome":
        this.localId = m.you;
        this.opts.onStatus(`Joined room “${m.room}” as player ${m.you + 1}`);
        this.readyResolve();
        break;
      case "players":
        this.players = m.players;
        break;
      case "waiting":
        if (m.players < 2) this.opts.onStatus(`Room “${this.opts.room}”: waiting for an opponent…`);
        break;
      case "error":
        this.opts.onStatus(m.message);
        this.readyReject(new Error(m.message));
        break;
      case "pong":
        {
          const sample = performance.now() - m.c;
          this.rtt = this.rtt === 0 ? sample : this.rtt * 0.8 + sample * 0.2;
        }
        break;
      case "opponent":
        this.opts.onStatus(
          m.status === "disconnected" ? `Opponent disconnected — ${m.grace}s to come back` : "Opponent reconnected",
        );
        break;
      case "rewards":
        this.rewardsResolve({
          guest: m.guest,
          gold: m.gold,
          xp: m.xp,
          level: m.level,
          wave: m.wave,
          drops: m.drops,
          rating: m.rating,
        });
        break;
      case "end":
        window.setTimeout(() => this.rewardsResolve(null), 6000);
        // Any end is final (KO, forfeit, horde wipe): freeze on it so the server closing the socket a few
        // seconds later isn't read as a dropped connection.
        this.forcedEnd = { winner: m.winner };
        if (m.reason === "forfeit") {
          this.opts.onStatus(m.winner === this.localId ? "Opponent forfeited. A win is a win." : "You forfeited.");
        }
        break;
      case "snap":
        this.onSnap(m);
        break;
    }
  }

  private onSnap(m: Extract<ServerMessage, { t: "snap" }>): void {
    const latest = this.snaps[this.snaps.length - 1];
    if (latest && m.tick <= latest.tick) return;
    const now = performance.now();
    this.snapTimes.push(now);
    this.serverStats = m.stats;
    this.serverQueued = m.queued;
    this.queuedEma = this.queuedEma * 0.9 + m.queued * 0.1;

    for (const [tick, evs] of m.ev) {
      if (tick > this.lastEventTick) {
        this.events.push(...evs);
        this.lastEventTick = tick;
      }
    }
    const full = unpackState(m.state);
    this.snaps.push({ tick: m.tick, state: full });
    if (this.snaps.length > 40) this.snaps.shift();
    if (this.renderTick === 0) this.renderTick = m.tick - INTERP_TICKS;

    // Reconcile: start from the authoritative state and replay inputs the server hasn't applied yet.
    this.pending = this.pending.filter((p) => p.seq > m.ack);
    let s = full;
    for (const p of this.pending) s = step(s, this.inputsFor(p), TICK_DT);
    const before = this.predicted?.fighters[this.localId];
    const after = s.fighters[this.localId];
    if (before && after) {
      const dx = before.x - after.x;
      const dz = before.z - after.z;
      const err = Math.hypot(dx, dz);
      if (err > CORRECTION_EPS) {
        this.corrections.push(now);
        this.correctionsTotal++;
        this.lastCorrection = err;
        if (err < 2) {
          // Hide small corrections by blending the visual position back over a few frames.
          this.errX += dx;
          this.errZ += dz;
        } else {
          this.errX = 0;
          this.errZ = 0;
        }
      }
    }
    if (!this.predicted) this.prevPredicted = s;
    this.predicted = { ...s, events: [] };
  }

  private inputsFor(local: InputFrame): InputFrame[] {
    const arr: InputFrame[] = [NEUTRAL_INPUT, NEUTRAL_INPUT];
    arr[this.localId] = local;
    return arr;
  }

  tick(input: InputFrame): void {
    // Once the server has ended the match, stop predicting: the last snapshot is the truth.
    if (!this.predicted || this.forcedEnd) return;
    this.pending.push(input);
    if (this.pending.length > MAX_PENDING) this.pending.shift();
    this.send({ t: "input", frames: this.pending.slice(-MAX_INPUTS_PER_MESSAGE) });
    this.prevPredicted = this.predicted;
    this.predicted = step(this.predicted, this.inputsFor(input), TICK_DT);
    this.predicted.events = [];
  }

  frame(alpha: number): RenderFrame | null {
    const pred = this.predicted;
    const prev = this.prevPredicted ?? pred;
    const latest = this.snaps[this.snaps.length - 1];
    if (!pred || !prev || !latest) return null;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;

    // Own fighter: predicted, with correction error decaying away.
    const me = pred.fighters[this.localId] as Fighter;
    const mePrev = prev.fighters[this.localId] ?? me;
    const decay = Math.exp(-dt * 12);
    this.errX *= decay;
    this.errZ *= decay;
    const myPose: Pose = {
      x: mePrev.x + (me.x - mePrev.x) * alpha + this.errX,
      z: mePrev.z + (me.z - mePrev.z) * alpha + this.errZ,
      face: mePrev.face + wrapAngle(me.face - mePrev.face) * alpha,
    };

    // Opponent: interpolated in the past. Advance the render clock and steer it toward latest - INTERP_TICKS.
    this.renderTick += dt / TICK_DT;
    const target = latest.tick - INTERP_TICKS;
    const drift = target - this.renderTick;
    if (Math.abs(drift) > 8) this.renderTick = target;
    else this.renderTick += drift * Math.min(1, dt * 2);
    const rt = Math.min(this.renderTick, latest.tick);
    let a: Snap = latest;
    let b: Snap = latest;
    for (let i = this.snaps.length - 1; i >= 0; i--) {
      const s = this.snaps[i] as Snap;
      if (s.tick <= rt) {
        a = s;
        b = this.snaps[i + 1] ?? s;
        break;
      }
      a = s;
      b = s;
    }
    const span = b.tick - a.tick;
    const t = span > 0 ? (rt - a.tick) / span : 0;

    const fighters: Fighter[] = [];
    const poses: Pose[] = [];
    for (let id = 0; id < latest.state.fighters.length; id++) {
      if (id === this.localId) {
        // HP/stagger/etc. are authoritative; position/action are predicted.
        const auth = latest.state.fighters[id] as Fighter;
        fighters[id] = { ...me, hp: auth.hp, stats: auth.stats };
        poses[id] = myPose;
        continue;
      }
      // Horde slots can appear between snapshots: fall back to whichever side has the fighter.
      const fb0 = b.state.fighters[id] ?? latest.state.fighters[id];
      const fa = (a.state.fighters[id] ?? fb0) as Fighter;
      const fb = fb0 ?? fa;
      const teleport = Math.hypot(fb.x - fa.x, fb.z - fa.z) > 3;
      const k = teleport ? 1 : t;
      poses[id] = {
        x: fa.x + (fb.x - fa.x) * k,
        z: fa.z + (fb.z - fa.z) * k,
        face: fa.face + wrapAngle(fb.face - fa.face) * k,
      };
      const action =
        fa.action && fb.action && fa.action.item === fb.action.item && fb.action.t >= fa.action.t
          ? { ...fa.action, t: fa.action.t + (fb.action.t - fa.action.t) * k }
          : fa.action;
      fighters[id] = { ...fa, action, hp: (latest.state.fighters[id] as Fighter).hp };
    }

    const projectiles = b.state.projectiles.map((p) => {
      const old = a.state.projectiles.find((o) => o.id === p.id);
      return old ? { ...p, x: old.x + (p.x - old.x) * t, z: old.z + (p.z - old.z) * t } : p;
    });

    const match = { ...latest.state.match };
    if (this.forcedEnd) {
      match.phase = "matchEnd";
      match.matchWinner = this.forcedEnd.winner;
    }
    return { localId: this.localId, fighters, poses, projectiles, match, horde: latest.state.horde, tick: pred.tick };
  }

  /**
   * Input-buffer clock sync: if the server keeps running dry it repeats our last input
   * (a misprediction), so tick slightly faster; if inputs pile up, tick slightly slower.
   */
  timeScale(): number {
    const target = 1.5;
    return 1 + Math.max(-0.05, Math.min(0.05, (target - this.queuedEma) * 0.03));
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  debugLines(): string[] {
    const now = performance.now();
    this.snapTimes = this.snapTimes.filter((t) => now - t < 1000);
    this.corrections = this.corrections.filter((t) => now - t < 10_000);
    const s = this.serverStats;
    const link = this.opts.link;
    return [
      `EdgeWrath netcode · room ${this.opts.room} · you are P${this.localId + 1}   [F3 hide]`,
      `RTT              ${this.rtt.toFixed(0)} ms${link.active ? `  (simulated +${link.rttMs} ms, ${link.lossPct}% loss)` : ""}`,
      `server tick      mean ${s.mean.toFixed(1)} ms · p95 ${s.p95.toFixed(1)} ms · n=${s.samples} (nominal ${TICK_MS.toFixed(1)})`,
      `snapshots        ${this.snapTimes.length}/s`,
      `reconciliation   ${this.corrections.length} corrections / 10 s · total ${this.correctionsTotal} · last ${this.lastCorrection.toFixed(2)} m`,
      `inputs           ${this.pending.length} unacked · ${this.serverQueued} buffered on server (avg ${this.queuedEma.toFixed(1)}) · clock ×${this.timeScale().toFixed(3)}`,
      `dropped (sim)    ${link.dropped}/${link.sent}`,
    ];
  }

  private renderDebug(): void {
    if (this.debugVisible) this.opts.debugRoot.textContent = this.debugLines().join("\n");
  }

  /** Exposed for tests. */
  get debugStats() {
    const s = this.serverStats;
    return {
      rtt: this.rtt,
      serverMean: s.mean,
      serverP95: s.p95,
      snapshotsPerSec: this.snapTimes.filter((t) => performance.now() - t < 1000).length,
      corrections: this.correctionsTotal,
      tick: this.snaps[this.snaps.length - 1]?.tick ?? 0,
      localId: this.localId,
    };
  }

  dispose(): void {
    for (const t of this.timers) clearInterval(t);
    window.removeEventListener("keydown", this.onKey);
    this.sock.close();
    this.opts.debugRoot.hidden = true;
  }
}

export { LinkSim };

export interface RewardMsg {
  guest: boolean;
  gold: number;
  xp: number;
  level: number;
  rating?: number;
  wave?: number;
  drops?: Record<string, number>;
}
