import { TICK_HZ } from "@edgewrath/content";
import {
  type AccountRow,
  accountFromRequest,
  getCharacter,
  listStash,
  newId,
  recordHordeRun,
  resolveLoadout,
} from "@edgewrath/db";
import { decodeClient, encode, PROTOCOL_VERSION, packState, type ServerMessage } from "@edgewrath/protocol";
import { type FighterLoadout, hashSeed, hordeRewards } from "@edgewrath/sim";
import { type Connection, type ConnectionContext, Server, type WSMessage } from "partyserver";
import type { Env } from "./env.js";
import { ServerHorde } from "./server-horde.js";
import { logError, logInfo, tagSpan } from "./telemetry.js";

interface ConnState {
  key: string;
}

const TICK_MS = 1000 / TICK_HZ;

/**
 * One Durable Object per horde run (solo, PRD §3.6). Runs the waves, enemy AI and blessing
 * choices authoritatively so rewards can't be faked, then pays out to D1.
 */
export class HordeRun extends Server<Env> {
  static override options = { hibernate: false };

  private run: ServerHorde | null = null;
  private meta: { accountId: string; characterId: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextAt = 0;
  private endedAt = 0;
  private auth = new Map<string, Promise<AccountRow | null>>();
  /** Socket open times, for `ws_close` durations. */
  private openedAt = new Map<string, number>();

  private send(conn: Connection, msg: ServerMessage): void {
    conn.send(encode(msg));
  }

  override onConnect(conn: Connection<ConnState>, ctx: ConnectionContext): void {
    // Socket handshakes carry no traceparent, so RUM's WebSocket resources (path /parties/horde-run/<room>) are
    // joined to these spans by room name.
    tagSpan({ "edgewrath.party": "horde-run", "edgewrath.room": this.name });
    this.openedAt.set(conn.id, Date.now());
    logInfo("ws_connect", { party: "horde-run", room: this.name });
    const url = new URL(ctx.request.url);
    const guest = `guest:${(url.searchParams.get("guest") ?? conn.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)}`;
    conn.setState({ key: guest });
    this.auth.set(
      conn.id,
      this.env.DB ? accountFromRequest(this.env.DB, ctx.request).catch(() => null) : Promise.resolve(null),
    );
  }

  override async onMessage(conn: Connection<ConnState>, raw: WSMessage): Promise<void> {
    if (typeof raw !== "string") return;
    const msg = decodeClient(raw);
    if (!msg || !conn.state) return;
    if (msg.t === "ping") return this.send(conn, { t: "pong", id: msg.id, c: msg.c });
    if (msg.t === "input") {
      if (this.run && conn.state.key === this.run.key) this.run.receiveInputs(msg.frames);
      return;
    }
    // hello
    if (msg.v !== PROTOCOL_VERSION) {
      this.send(conn, { t: "error", message: `protocol ${msg.v} != ${PROTOCOL_VERSION}; refresh the page` });
      conn.close(4000, "version");
      return;
    }
    const account = (await this.auth.get(conn.id)) ?? null;
    let key = conn.state.key;
    let loadout: FighterLoadout = { cls: msg.loadout.cls, armor: msg.loadout.armor, sets: msg.loadout.sets };
    let meta: { accountId: string; characterId: string } | null = null;
    if (account && msg.characterId) {
      try {
        const ch = await getCharacter(this.env.DB, account.id, msg.characterId);
        loadout = resolveLoadout(ch, await listStash(this.env.DB, account.id));
        meta = { accountId: account.id, characterId: ch.id };
        key = `acct:${account.id}`;
      } catch {
        this.send(conn, { t: "error", message: "That character doesn't belong to you." });
        conn.close(4003, "character");
        return;
      }
    }
    if (this.run && this.run.key !== key) {
      this.send(conn, { t: "error", message: "This run belongs to someone else." });
      conn.close(4002, "taken");
      return;
    }
    for (const other of this.getConnections<ConnState>())
      if (other.id !== conn.id && other.state?.key === key) other.close(4001, "replaced");
    conn.setState({ key });
    if (!this.run) {
      const devWave = ["dev", "local", "test"].includes(this.env.ENVIRONMENT) ? (msg.startWave ?? 1) : 1;
      const rnd = new Uint32Array(1);
      crypto.getRandomValues(rnd);
      this.run = new ServerHorde((hashSeed(this.name) ^ (rnd[0] ?? 0)) >>> 0, key, loadout, devWave);
      this.meta = meta;
    } else {
      this.run.connected = true;
      this.run.queue = [];
    }
    this.send(conn, { t: "welcome", you: 0, room: this.name, tickHz: TICK_HZ });
    this.startLoop();
  }

  override onClose(conn: Connection<ConnState>, code: number, reason: string, wasClean: boolean): void {
    this.auth.delete(conn.id);
    const opened = this.openedAt.get(conn.id);
    this.openedAt.delete(conn.id);
    tagSpan({ "edgewrath.party": "horde-run", "edgewrath.room": this.name });
    logInfo("ws_close", {
      party: "horde-run",
      room: this.name,
      code,
      reason,
      wasClean,
      durationMs: opened === undefined ? null : Date.now() - opened,
    });
    if (!this.run || conn.state?.key !== this.run.key) return;
    for (const other of this.getConnections<ConnState>())
      if (other.state?.key === this.run.key && other.id !== conn.id) return;
    this.run.connected = false;
    this.run.disconnectedAt = Date.now();
  }

  private startLoop(): void {
    if (this.timer) return;
    this.nextAt = Date.now() + TICK_MS;
    this.timer = setTimeout(() => this.loop(), TICK_MS);
  }

  private loop(): void {
    this.timer = null;
    const run = this.run;
    if (!run) return;
    const now = Date.now();
    const snap = run.tick(now);
    // Bigger crowds: snapshot at 15 Hz (every other tick) to keep bandwidth sane.
    const every = run.state.fighters.length > 4 ? 2 : 1;
    // Always send the tick the run ends on: skipping it left clients predicting a fight the server had finished.
    if (snap && (snap.tick % every === 0 || run.ended)) {
      const packed = packState(snap.state);
      for (const c of this.getConnections<ConnState>()) {
        if (c.state?.key !== run.key) continue;
        c.send(
          encode({
            t: "snap",
            tick: snap.tick,
            ack: run.ack,
            queued: run.queue.length,
            state: packed,
            ev: snap.events,
            stats: { mean: TICK_MS, p95: TICK_MS, samples: 0 },
          }),
        );
      }
    }
    if (run.ended) {
      if (!this.endedAt) {
        this.endedAt = now;
        this.broadcast(encode({ t: "end", winner: 1, reason: run.abandoned ? "forfeit" : "ko" }));
        this.ctx.waitUntil(this.settle());
      }
      if (now - this.endedAt > 6000) {
        for (const c of this.getConnections()) c.close(1000, "run over");
        return;
      }
    }
    this.nextAt += TICK_MS;
    if (this.nextAt < now - TICK_MS * 5) this.nextAt = now + TICK_MS;
    this.timer = setTimeout(() => this.loop(), Math.max(0, this.nextAt - Date.now()));
  }

  private async settle(): Promise<void> {
    const run = this.run;
    const h = run?.state.horde;
    if (!run || !h) return;
    const r = hordeRewards(h);
    let paid: Awaited<ReturnType<typeof recordHordeRun>> = null;
    if (this.meta && this.env.DB && !run.abandoned) {
      try {
        paid = await recordHordeRun(this.env.DB, {
          id: newId("hrd"),
          accountId: this.meta.accountId,
          characterId: this.meta.characterId,
          wave: r.wave,
          drops: r.drops,
        });
      } catch (e) {
        logError("record_horde_run_failed", e, { room: this.name });
      }
    }
    const msg: ServerMessage = paid
      ? {
          t: "rewards",
          guest: false,
          gold: paid.gold,
          xp: paid.xp,
          level: paid.level,
          wave: r.wave,
          drops: paid.drops as Record<string, number>,
        }
      : { t: "rewards", guest: true, gold: 0, xp: 0, level: 0, wave: r.wave, drops: r.drops as Record<string, number> };
    for (const c of this.getConnections()) this.send(c, msg);
    logInfo("horde_end", { room: this.name, wave: r.wave, paid });
  }
}
