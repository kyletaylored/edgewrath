import {
  type AccountRow,
  accountFromRequest,
  getCharacter,
  listStash,
  loadoutGearScore,
  ratingOf,
  resolveLoadout,
} from "@edgewrath/db";
import { encode, type MatchmakerServerMessage, roomName } from "@edgewrath/protocol";
import { type Connection, type ConnectionContext, getServerByName, Server, type WSMessage } from "partyserver";
import type { Env } from "./env.js";
import { findPairs, type QueueEntry, type QueueMode, windowFor } from "./matchmaking.js";
import { nearestLocationHint } from "./region.js";
import { tagSpan } from "./telemetry.js";

interface QueueState {
  queued: boolean;
  since: number;
  lat: number | null;
  lon: number | null;
  mode: QueueMode;
  value: number;
  account: string | null;
}

const TICK_MS = 2000;

/**
 * Single-instance 1v1 queue (PRD §4.4). Ranked pairs by rating, casual by Gear Score, both with
 * widening windows and a region preference; rooms are created near both players. Hibernatable:
 * queue membership lives on each connection, and an alarm re-checks pairs while anyone waits.
 */
export class Matchmaker extends Server<Env> {
  static override options = { hibernate: true };
  private auth = new Map<string, Promise<AccountRow | null>>();

  override onConnect(conn: Connection<QueueState>, ctx: ConnectionContext): void {
    tagSpan({ "edgewrath.party": "matchmaker", "edgewrath.room": this.name });
    const cf = (ctx.request as Request & { cf?: { latitude?: string; longitude?: string } }).cf;
    conn.setState({
      queued: false,
      since: 0,
      lat: cf?.latitude ? Number(cf.latitude) : null,
      lon: cf?.longitude ? Number(cf.longitude) : null,
      mode: "casual",
      value: 1,
      account: null,
    });
    this.auth.set(
      conn.id,
      this.env.DB ? accountFromRequest(this.env.DB, ctx.request).catch(() => null) : Promise.resolve(null),
    );
  }

  override onClose(conn: Connection): void {
    this.auth.delete(conn.id);
  }

  override async onMessage(conn: Connection<QueueState>, raw: WSMessage): Promise<void> {
    if (typeof raw !== "string") return;
    let msg: { t?: string; mode?: string; characterId?: string };
    try {
      msg = JSON.parse(raw) as typeof msg;
    } catch {
      return;
    }
    const st = conn.state;
    if (!st) return;
    if (msg.t === "leave") {
      conn.setState({ ...st, queued: false });
      return;
    }
    if (msg.t !== "queue") return;
    const mode: QueueMode = msg.mode === "ranked" ? "ranked" : "casual";
    const account = (await this.auth.get(conn.id)) ?? null;
    let value = 1;
    if (mode === "ranked") {
      if (!account) {
        this.send(conn, { t: "error", message: "Ranked needs an account (guests count)." });
        return;
      }
      value = (await ratingOf(this.env.DB, account.id)).rating;
    } else if (account && typeof msg.characterId === "string") {
      try {
        const ch = await getCharacter(this.env.DB, account.id, msg.characterId);
        value = loadoutGearScore(resolveLoadout(ch, await listStash(this.env.DB, account.id)));
      } catch {
        value = 1;
      }
    }
    conn.setState({ ...st, queued: true, since: Date.now(), mode, value, account: account?.id ?? null });
    await this.pairUp();
  }

  override async onAlarm(): Promise<void> {
    await this.pairUp();
  }

  private async pairUp(): Promise<void> {
    const now = Date.now();
    const conns = [...this.getConnections<QueueState>()].filter((c) => c.state?.queued);
    const entries: QueueEntry[] = conns.map((c) => ({ id: c.id, ...(c.state as QueueState) }));
    for (const [a, b] of findPairs(entries, now)) {
      const ca = this.getConnection<QueueState>(a.id);
      const cb = this.getConnection<QueueState>(b.id);
      if (!ca || !cb) continue;
      for (const c of [ca, cb]) c.setState({ ...(c.state as QueueState), queued: false });
      const room = roomName(a.mode === "ranked" ? "ranked" : "casual");
      const locationHint = nearestLocationHint(a, b);
      // Instantiate the room near both players (and tell it the mode) before they connect.
      await getServerByName(this.env.MatchRoom, room, {
        ...(locationHint ? { locationHint } : {}),
        props: { mode: a.mode },
      });
      for (const c of [ca, cb]) this.send(c, { t: "matched", room, mode: a.mode });
    }
    // Still waiting: tell each player their current window and re-check soon.
    let waiting = 0;
    for (const c of this.getConnections<QueueState>()) {
      const s = c.state;
      if (!s?.queued) continue;
      waiting++;
      this.send(c, {
        t: "queued",
        waiting: 0,
        mode: s.mode,
        value: Math.round(s.value * 100) / 100,
        window: windowFor(s.mode, now - s.since),
      });
    }
    if (waiting > 0) await this.ctx.storage.setAlarm(now + TICK_MS);
  }

  private send(conn: Connection, msg: MatchmakerServerMessage): void {
    conn.send(encode(msg));
  }
}
