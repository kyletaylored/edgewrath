import { TICK_HZ } from "@edgewrath/content";
import {
  type AccountRow,
  accountFromRequest,
  getCharacter,
  listStash,
  type MatchRecord,
  newId,
  recordMatch,
  resolveLoadout,
} from "@edgewrath/db";
import {
  decodeClient,
  encode,
  type PlayerPlate,
  PROTOCOL_VERSION,
  packState,
  type ServerMessage,
} from "@edgewrath/protocol";
import { type FighterLoadout, hashSeed } from "@edgewrath/sim";
import { type Connection, type ConnectionContext, Server, type WSMessage } from "partyserver";
import type { Env } from "./env.js";
import { ServerMatch, type SlotMeta } from "./server-match.js";
import { logError, logInfo, tagSpan } from "./telemetry.js";

interface ConnState {
  /** Identity key: the account id when signed in, otherwise the guest id. */
  key: string;
  accountId: string | null;
  slot: number;
}

const TICK_MS = 1000 / TICK_HZ;

/**
 * One Durable Object per 1v1 match. Runs the authoritative sim at 30 Hz,
 * applies sequence-numbered inputs and broadcasts full-state snapshots.
 * Signed-in players fight with the gear stored in D1 (never what the client claims),
 * and when the match ends this room writes the result and pays rewards.
 * Not hibernatable: it holds a live tick loop while the match runs.
 */
export class MatchRoom extends Server<Env> {
  static override options = { hibernate: false };

  private match!: ServerMatch;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextAt = 0;
  private endedAt = 0;
  private auth = new Map<string, Promise<AccountRow | null>>();
  /** Socket open times, for `ws_close` durations. */
  private openedAt = new Map<string, number>();

  /** "ranked" rooms are created by the Matchmaker; room codes are always casual. */
  private mode: "casual" | "ranked" = "casual";
  /** Names over heads, by slot. Kept across reconnects. */
  private plates = new Map<number, PlayerPlate>();

  override async onStart(props?: Record<string, unknown>): Promise<void> {
    if (props?.mode === "ranked") await this.ctx.storage.put("mode", "ranked");
    this.mode = (await this.ctx.storage.get<"casual" | "ranked">("mode")) ?? "casual";
    const rnd = new Uint32Array(1);
    crypto.getRandomValues(rnd);
    this.match = new ServerMatch((hashSeed(this.name) ^ (rnd[0] ?? 0)) >>> 0);
  }

  private send(conn: Connection, msg: ServerMessage): void {
    conn.send(encode(msg));
  }

  override onConnect(conn: Connection<ConnState>, ctx: ConnectionContext): void {
    // Socket handshakes carry no traceparent, so RUM's WebSocket resources (path /parties/match-room/<room>) are
    // joined to these spans by room name.
    tagSpan({ "edgewrath.party": "match-room", "edgewrath.room": this.name, "edgewrath.mode": this.mode });
    this.openedAt.set(conn.id, Date.now());
    logInfo("ws_connect", { party: "match-room", room: this.name });
    const url = new URL(ctx.request.url);
    const guest = `guest:${(url.searchParams.get("guest") ?? conn.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || conn.id}`;
    conn.setState({ key: guest, accountId: null, slot: -1 });
    // Session cookie → account (resolved before the hello is handled).
    this.auth.set(
      conn.id,
      this.env.DB ? accountFromRequest(this.env.DB, ctx.request).catch(() => null) : Promise.resolve(null),
    );
  }

  override async onMessage(conn: Connection<ConnState>, raw: WSMessage): Promise<void> {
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
        const account = (await this.auth.get(conn.id)) ?? null;
        let loadout: FighterLoadout = msg.loadout;
        let meta: SlotMeta | null = null;
        let key = st.key;
        let character: { name: string; level: number } | null = null;
        if (this.mode === "ranked" && !(account && msg.characterId)) {
          this.send(conn, { t: "error", message: "Ranked needs a character on an account (guests count)." });
          conn.close(4004, "ranked");
          return;
        }
        if (account && msg.characterId) {
          try {
            const ch = await getCharacter(this.env.DB, account.id, msg.characterId);
            loadout = resolveLoadout(ch, await listStash(this.env.DB, account.id), { ranked: this.mode === "ranked" });
            meta = { accountId: account.id, characterId: ch.id };
            character = { name: ch.name, level: ch.level };
            key = `acct:${account.id}`;
          } catch {
            this.send(conn, { t: "error", message: "That character doesn't belong to you." });
            conn.close(4003, "character");
            return;
          }
        }
        // One live connection per identity: kick an older socket on reconnect.
        for (const other of this.getConnections<ConnState>()) {
          if (other.id !== conn.id && other.state?.key === key) other.close(4001, "replaced");
        }
        const slot = this.match.join(key, loadout, Date.now(), meta);
        if (slot < 0) {
          this.send(conn, { t: "error", message: "This room is full. Try another room code." });
          conn.close(4002, "full");
          return;
        }
        conn.setState({ key, accountId: account?.id ?? null, slot });
        this.send(conn, { t: "welcome", you: slot, room: this.name, tickHz: TICK_HZ });
        this.plates.set(slot, {
          slot,
          name: account?.display_name ?? "Guest",
          role: account?.role ?? "player",
          ...(character ? { character: character.name, level: character.level } : {}),
        });
        this.broadcast(encode({ t: "players", players: [...this.plates.values()] }));
        const players = this.match.slots.filter((s) => s?.connected).length;
        if (this.match.status === "waiting") this.broadcast(encode({ t: "waiting", players }));
        else if (this.match.lastJoinWasReconnect) this.broadcastOpponent(slot, "reconnected");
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

  override onClose(conn: Connection<ConnState>, code: number, reason: string, wasClean: boolean): void {
    this.auth.delete(conn.id);
    const opened = this.openedAt.get(conn.id);
    this.openedAt.delete(conn.id);
    tagSpan({ "edgewrath.party": "match-room", "edgewrath.room": this.name });
    logInfo("ws_close", {
      party: "match-room",
      room: this.name,
      code,
      reason,
      wasClean,
      durationMs: opened === undefined ? null : Date.now() - opened,
    });
    const st = conn.state;
    if (!st || st.slot < 0) return;
    // Ignore closes of sockets that were replaced by a reconnect.
    for (const other of this.getConnections<ConnState>())
      if (other.state?.key === st.key && other.id !== conn.id) return;
    this.match.leave(st.key, Date.now());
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
      const packed = packState(snap.state);
      for (const c of this.getConnections<ConnState>()) {
        const slot = c.state?.slot ?? -1;
        const p = slot >= 0 ? this.match.slots[slot] : null;
        c.send(
          encode({
            t: "snap",
            tick: snap.tick,
            ack: p?.ack ?? 0,
            queued: p?.queue.length ?? 0,
            state: packed,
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
        this.ctx.waitUntil(this.settle(reason));
      }
      if (now - this.endedAt > 6000) {
        for (const c of this.getConnections()) c.close(1000, "match over");
        return;
      }
    }
    // Drift-corrected schedule: aim at absolute tick boundaries, never accumulate lag.
    this.nextAt += TICK_MS;
    if (this.nextAt < now - TICK_MS * 5) this.nextAt = now + TICK_MS;
    this.timer = setTimeout(() => this.loop(), Math.max(0, this.nextAt - Date.now()));
  }

  /** Write the result and pay rewards (server-authoritative; PRD §4.4). */
  private async settle(reason: "ko" | "forfeit"): Promise<void> {
    const m = this.match;
    const state = m.state;
    const winner = m.winner;
    const players: MatchRecord["players"] = m.slots.map((s, i) => {
      if (!s?.meta || !state) return null;
      const f = state.fighters[i];
      return {
        accountId: s.meta.accountId,
        characterId: s.meta.characterId,
        result: {
          won: i === winner,
          parries: f?.stats.parries ?? 0,
          flawlessRounds: state.match.flawlessRounds[i] ?? 0,
        },
        forfeited: reason === "forfeit" && i !== winner,
      };
    });
    // Same account in both slots (e.g. two tabs): no payout, no farming.
    const sameAccount = players[0] && players[1] && players[0].accountId === players[1].accountId;
    let paid: Awaited<ReturnType<typeof recordMatch>> = [null, null];
    if (this.env.DB && players.some(Boolean) && !sameAccount) {
      try {
        paid = await recordMatch(this.env.DB, {
          id: newId("mtc"),
          room: this.name,
          mode: this.mode,
          reason,
          winnerSlot: winner,
          players,
          stats: { ticks: state?.tick ?? 0, wins: state?.match.wins ?? [], tick: stats(m) },
        });
      } catch (e) {
        logError("record_match_failed", e, { room: this.name, mode: this.mode });
      }
    }
    for (const c of this.getConnections<ConnState>()) {
      const slot = c.state?.slot ?? -1;
      const p = slot >= 0 ? paid[slot] : null;
      this.send(c, p ? { t: "rewards", guest: false, ...p } : { t: "rewards", guest: true, gold: 0, xp: 0, level: 0 });
    }
    logInfo("match_end", { room: this.name, mode: this.mode, winner, reason, paid, tickStats: stats(m) });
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
