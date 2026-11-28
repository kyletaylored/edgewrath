import { encode, type MatchmakerServerMessage } from "@edgewrath/protocol";
import type { FighterLoadout } from "@edgewrath/sim";
import PartySocket from "partysocket";
import type { GameMode } from "../game/types.js";
import { LinkSim } from "./LinkSim.js";
import { NetGame } from "./NetGame.js";

export interface OnlineChoice {
  player: FighterLoadout;
  room: string | null;
  /** Signed-in players: the server loads this character's gear from D1. */
  characterId?: string;
  mode?: "duel" | "horde";
  /** Quick Match: ranked queue (rating) instead of casual (Gear Score). */
  ranked?: boolean;
  startWave?: number;
}

export interface ConnectOptions {
  onStatus(text: string): void;
  /** Simulated extra RTT (ms) and packet loss (%), from ?lag= and ?loss=. */
  lag: number;
  loss: number;
  host?: string;
  debugRoot: HTMLElement;
}

/** Anonymous guest id (M1–M2). Per tab, so two tabs can fight each other; survives reloads for reconnects. */
function guestId(): string {
  const dev = new URLSearchParams(location.search).get("devUser");
  if (dev) return `dev-${dev.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}`;
  const key = "edgewrath.guest";
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `g-${crypto.randomUUID().slice(0, 13)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

function quickMatch(
  host: string,
  guest: string,
  onStatus: (t: string) => void,
  ranked: boolean,
  characterId?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new PartySocket({ host, party: "matchmaker", room: "global", id: guest });
    const timeout = window.setTimeout(() => {
      ws.close();
      reject(new Error("no opponent found within 2 minutes"));
    }, 120_000);
    ws.addEventListener("open", () => ws.send(encode({ t: "queue", mode: ranked ? "ranked" : "casual", characterId })));
    ws.addEventListener("message", (e: MessageEvent) => {
      const m = JSON.parse(String(e.data)) as MatchmakerServerMessage;
      if (m.t === "queued")
        onStatus(
          ranked
            ? `Ranked queue · rating ${m.value ?? "?"} (±${m.window ?? 100})`
            : `Casual queue · Gear Score ${m.value ?? "?"} (±${m.window ?? 0.5})`,
        );
      if (m.t === "error") {
        window.clearTimeout(timeout);
        ws.close();
        reject(new Error(m.message));
      }
      if (m.t === "matched") {
        window.clearTimeout(timeout);
        ws.close();
        resolve(m.room);
      }
    });
  });
}

export async function connectOnline(choice: OnlineChoice, opts: ConnectOptions): Promise<GameMode> {
  const host = opts.host ?? location.host;
  const guest = guestId();
  opts.onStatus(
    choice.mode === "horde"
      ? "Summoning the horde…"
      : choice.room
        ? `Joining room “${choice.room}”…`
        : "Searching for a worthy opponent…",
  );
  const horde = choice.mode === "horde";
  const room = horde
    ? `h-${crypto.randomUUID().slice(0, 18)}`
    : (choice.room ?? (await quickMatch(host, guest, opts.onStatus, !!choice.ranked, choice.characterId)));
  const game = new NetGame({
    host,
    room,
    guest,
    loadout: choice.player,
    characterId: choice.characterId,
    party: horde ? "horde-run" : "match-room",
    startWave: choice.startWave,
    link: new LinkSim(opts.lag, opts.loss),
    debugRoot: opts.debugRoot,
    onStatus: opts.onStatus,
  });
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("server did not answer")), 15_000));
  try {
    await Promise.race([game.ready, timeout]);
  } catch (e) {
    game.dispose();
    throw e;
  }
  return game;
}
