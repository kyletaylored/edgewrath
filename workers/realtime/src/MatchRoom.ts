import { TICK_HZ } from "@edgewrath/content";
import { decodeClient, encode, PROTOCOL_VERSION, type ServerMessage } from "@edgewrath/protocol";
import { hashSeed } from "@edgewrath/sim";
import { type Connection, type ConnectionContext, Server, type WSMessage } from "partyserver";
import type { Env } from "./env.js";
import { ServerMatch } from "./server-match.js";

interface ConnState {
  guest: string;
  slot: number;
}

const TICK_MS = 1000 / TICK_HZ;

/**
 * One Durable Object per 1v1 match. Runs the authoritative sim at 30 Hz,
 * applies sequence-numbered inputs and broadcasts full-state snapshots.
 * Not hibernatable: it holds a live tick loop while the match runs.
 */
export class MatchRoom extends Server<Env> {
  static override options = { hibernate: false };

  private match!: ServerMatch;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextAt = 0;
  private endedAt = 0;

  override onStart(): void {
    const rnd = new Uint32Array(1);
    crypto.getRandomValues(rnd);
    this.match = new ServerMatch((hashSeed(this.name) ^ (rnd[0] ?? 0)) >>> 0);
  }

  private send(conn: Connection, msg: ServerMessage): void {
    conn.send(encode(msg));
  }

  override onConnect(conn: Connection<ConnState>, ctx: ConnectionContext): void {
    const url = new URL(ctx.request.url);
    const guest = (url.searchParams.get("guest") ?? conn.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || conn.id;
    conn.setState({ guest, slot: -1 });
  }

  override onMessage(conn: Connection<ConnState>, raw: WSMessage): void {
    if (typeof raw !== "string") return;
    const msg = decodeClient(raw);
    const st = conn.state;
    if (!msg || !st) return;
    switch (msg.t) {
      case "hello": {
        if (msg.v !== PROTOCOL_VERSION) {
          this.send(conn, { t: "error", message: `protocol ${msg.v} != ${PROTOCOL_VERSION}; refresh the page` });
          conn.close(4000, "version");
          return;
        }
        // One live connection per guest: kick an older socket on reconnect.
        for (const other of this.getConnections<ConnState>()) {
          if (other.id !== conn.id && other.state?.guest === st.guest) other.close(4001, "replaced");
        }
        const slot = this.match.join(st.guest, msg.loadout, Date.now());
        if (slot < 0) {
          this.send(conn, { t: "error", message: "This room is full. Try another room code." });
          conn.close(4002, "full");
          return;
        }
        conn.setState({ ...st, slot });
        this.send(conn, { t: "welcome", you: slot, room: this.name, tickHz: TICK_HZ });
        const players = this.match.slots.filter((s) => s?.connected).length;
        if (this.match.status === "waiting") this.broadcast(encode({ t: "waiting", players }));
        else this.broadcastOpponent(slot, "reconnected");
        if (this.match.status === "playing") this.startLoop();
        break;
      }
      case "input":
        if (st.slot >= 0) this.match.receiveInputs(st.slot, msg.frames);
        break;
      case "ping":
        this.send(conn, { t: "pong", id: msg.id, c: msg.c });
        break;
    }
  }

  override onClose(conn: Connection<ConnState>): void {
    const st = conn.state;
    if (!st || st.slot < 0) return;
    // Ignore closes of sockets that were replaced by a reconnect.
    for (const other of this.getConnections<ConnState>())
      if (other.state?.guest === st.guest && other.id !== conn.id) return;
    this.match.leave(st.guest, Date.now());
    this.broadcastOpponent(st.slot, "disconnected");
  }

  private broadcastOpponent(slot: number, status: "disconnected" | "reconnected"): void {
    for (const c of this.getConnections<ConnState>()) {
      if (c.state && c.state.slot >= 0 && c.state.slot !== slot) this.send(c, { t: "opponent", status, grace: 20 });
    }
  }

  private startLoop(): void {
    if (this.timer) return;
    this.nextAt = Date.now() + TICK_MS;
    this.timer = setTimeout(() => this.loop(), TICK_MS);
  }

  private loop(): void {
    this.timer = null;
    const now = Date.now();
    const snap = this.match.tick(now);
    if (snap) {
      const stats = this.match.stats();
      for (const c of this.getConnections<ConnState>()) {
        const slot = c.state?.slot ?? -1;
        const p = slot >= 0 ? this.match.slots[slot] : null;
        c.send(
          encode({
            t: "snap",
            tick: snap.tick,
            ack: p?.ack ?? 0,
            queued: p?.queue.length ?? 0,
            state: snap.state,
            ev: snap.events,
            stats,
          }),
        );
      }
    }
    if (this.match.status === "ended") {
      if (!this.endedAt) {
        this.endedAt = now;
        const reason = this.match.endReason ?? "ko";
        this.broadcast(encode({ t: "end", winner: this.match.winner, reason }));
        // M3: write results and rewards to D1 here (server-authoritative), then shut down.
        console.log(
          JSON.stringify({
            event: "match_end",
            room: this.name,
            winner: this.match.winner,
            reason,
            tickStats: stats(this.match),
          }),
        );
      }
      if (now - this.endedAt > 5000) {
        for (const c of this.getConnections()) c.close(1000, "match over");
        return;
      }
    }
    // Drift-corrected schedule: aim at absolute tick boundaries, never accumulate lag.
    this.nextAt += TICK_MS;
    if (this.nextAt < now - TICK_MS * 5) this.nextAt = now + TICK_MS;
    this.timer = setTimeout(() => this.loop(), Math.max(0, this.nextAt - Date.now()));
  }

  /** GET /parties/match-room/<room> → timing stats for the go/no-go report. */
  override onRequest(): Response {
    return Response.json({
      room: this.name,
      status: this.match.status,
      tick: this.match.state?.tick ?? 0,
      tickStats: stats(this.match),
      starvedTicks: this.match.starvedTicks,
      droppedInputs: this.match.droppedInputs,
    });
  }
}

function stats(m: ServerMatch) {
  return { ...m.stats(), deviationP95: m.deviationP95(TICK_MS), nominal: TICK_MS };
}
