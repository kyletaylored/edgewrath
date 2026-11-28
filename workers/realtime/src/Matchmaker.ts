import { encode, type MatchmakerServerMessage } from "@edgewrath/protocol";
import { type Connection, type ConnectionContext, getServerByName, Server, type WSMessage } from "partyserver";
import type { Env } from "./env.js";
import { nearestLocationHint } from "./region.js";

interface QueueState {
  queued: boolean;
  since: number;
  lat: number | null;
  lon: number | null;
}

/**
 * Single-instance 1v1 queue (PRD §4.4). Hibernatable: queue membership lives in
 * each connection's attached state, so it survives the DO being evicted.
 * M2 pairs first-come-first-served; rating / Gear Score windows arrive in M5.
 */
export class Matchmaker extends Server<Env> {
  static override options = { hibernate: true };

  override onConnect(conn: Connection<QueueState>, ctx: ConnectionContext): void {
    const cf = (ctx.request as Request & { cf?: { latitude?: string; longitude?: string } }).cf;
    const lat = cf?.latitude ? Number(cf.latitude) : null;
    const lon = cf?.longitude ? Number(cf.longitude) : null;
    conn.setState({ queued: false, since: 0, lat, lon });
  }

  override async onMessage(conn: Connection<QueueState>, raw: WSMessage): Promise<void> {
    if (typeof raw !== "string") return;
    let msg: { t?: string };
    try {
      msg = JSON.parse(raw) as { t?: string };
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
    conn.setState({ ...st, queued: true, since: Date.now() });

    const waiting = [...this.getConnections<QueueState>()]
      .filter((c) => c.state?.queued)
      .sort((a, b) => (a.state?.since ?? 0) - (b.state?.since ?? 0));
    if (waiting.length < 2) {
      this.send(conn, { t: "queued", waiting: waiting.length });
      return;
    }
    const [a, b] = waiting as [Connection<QueueState>, Connection<QueueState>];
    for (const c of [a, b]) c.setState({ ...(c.state as QueueState), queued: false });
    const room = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const locationHint = nearestLocationHint(a.state, b.state);
    // Instantiate the room near both players before they connect to it.
    await getServerByName(this.env.MatchRoom, room, locationHint ? { locationHint } : undefined);
    for (const c of [a, b]) this.send(c, { t: "matched", room });
  }

  private send(conn: Connection, msg: MatchmakerServerMessage): void {
    conn.send(encode(msg));
  }
}
