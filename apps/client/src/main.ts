import "./style.css";
import "./ui/flow/flow.css";
import { Engine } from "@babylonjs/core";
import { CLASSES, type ClassId } from "@edgewrath/content";
import type { AiMode, FighterLoadout } from "@edgewrath/sim";
import { LocalGame } from "./game/LocalGame.js";
import { Session } from "./game/Session.js";
import { InputManager } from "./input/InputManager.js";
import type { OnlineChoice } from "./net/connect.js";
import { type CharacterProfile, loadoutOf, saveProfile } from "./profile/profiles.js";
import { showDialog } from "./ui/dialog.js";
import { Flow, type MatchSetup } from "./ui/flow/Flow.js";
import { Hud } from "./ui/Hud.js";
import { Popups } from "./ui/Popups.js";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const hudRoot = document.getElementById("hud") as HTMLElement;
const menuRoot = document.getElementById("menu") as HTMLElement;
const popupRoot = document.getElementById("popups") as HTMLElement;
const debugRoot = document.getElementById("debug") as HTMLElement;
const params = new URLSearchParams(location.search);

const engine = new Engine(canvas, true, { stencil: true, antialias: true, preserveDrawingBuffer: false }, true);
engine.setHardwareScalingLevel(Math.max(1, (window.devicePixelRatio || 1) / 1.5));
const input = new InputManager(canvas);
const hud = new Hud(hudRoot);
const popups = new Popups(popupRoot);

interface OfflineChoice {
  player: FighterLoadout;
  opponent: FighterLoadout;
  aiMode: AiMode;
  training: boolean;
}

let current: { profile: CharacterProfile | null; setup: MatchSetup | null } = { profile: null, setup: null };
let lastOffline: OfflineChoice | null = null;
let lastOnline: OnlineChoice | null = null;

const session = new Session(engine, input, hud, popups, {
  onMatchEnd(winner, localId) {
    const won = winner === localId;
    const online = session.active?.kind === "online";
    const p = current.profile;
    if (p && current.setup?.mode !== "training") {
      // Local, cosmetic record only (rewards are server-side from M3).
      if (won) p.wins++;
      else p.losses++;
      saveProfile(p);
    }
    const buttons = [
      {
        label: "Rematch",
        action: () => {
          if (online && lastOnline) void startOnline(lastOnline);
          else if (lastOffline) startOffline(lastOffline);
        },
      },
    ];
    if (p) {
      buttons.push({ label: "Change gear", action: () => toFlow((f) => f.gear(p, () => f.wizard(p))) });
      buttons.push({ label: "Change mode", action: () => toFlow((f) => f.wizard(p)) });
    }
    buttons.push({ label: "Main menu", action: () => toFlow((f) => f.mainMenu()) });
    const record = p ? `<br><small>${p.name}: ${p.wins} wins · ${p.losses} losses</small>` : "";
    showDialog(
      menuRoot,
      input,
      won ? "Victory!" : "Defeat",
      `${won ? "The bards will sing of this. Badly." : "The dice were clearly loaded."}${record}`,
      buttons,
    );
  },
  onPause() {
    if (session.isPaused || !menuRoot.hidden) return;
    // Online matches keep running while the menu is open.
    if (session.active?.kind === "offline") session.setPaused(true);
    else if (document.pointerLockElement) document.exitPointerLock();
    showDialog(menuRoot, input, "Paused", "Catch your breath. The dice can wait.", [
      { label: "Resume", action: () => session.setPaused(false) },
      { label: "Quit to menu", action: () => toFlow((f) => f.mainMenu()) },
    ]);
  },
});

document.body.dataset.device = input.device;
input.onDeviceChange((d) => {
  hud.setDevice(d);
  document.body.dataset.device = d;
});

const flow = new Flow({
  root: menuRoot,
  input,
  session,
  play(profile, setup) {
    current = { profile, setup };
    const player = loadoutOf(profile);
    if (setup.mode === "duel" || setup.mode === "training") {
      const opp = setup.opponent;
      startOffline({
        player,
        opponent: {
          cls: opp,
          armor: setup.mode === "duel" ? setup.foeArmor : CLASSES[opp].defaultArmor,
          sets: [...CLASSES[opp].defaultSets],
        },
        aiMode: setup.mode === "duel" ? setup.ai : "dummy",
        training: setup.mode === "training",
      });
    } else {
      void startOnline({ player, room: setup.mode === "room" ? setup.room : null });
    }
  },
});

function toFlow(fn: (f: Flow) => void): void {
  session.setPaused(false);
  session.stop();
  fn(flow);
}

function startOffline(choice: OfflineChoice): void {
  lastOffline = choice;
  flow.hide();
  session.start(
    new LocalGame({
      player: choice.player,
      opponent: choice.opponent,
      aiMode: choice.aiMode,
      seed: Number(params.get("seed")) || Date.now() & 0x7fffffff,
      training: choice.training,
    }),
  );
}

async function startOnline(choice: OnlineChoice): Promise<void> {
  lastOnline = choice;
  flow.hide();
  session.stop();
  const { connectOnline } = await import("./net/connect.js");
  try {
    const game = await connectOnline(choice, {
      onStatus: (text) => hud.announce(text, 3),
      lag: Number(params.get("lag")) || 0,
      loss: Number(params.get("loss")) || 0,
      host: params.get("host") ?? undefined,
      debugRoot,
    });
    session.start(game);
  } catch (err) {
    toFlow((f) => f.mainMenu(`Couldn't go online: ${(err as Error).message}`));
  }
}

// Debug / test hooks (PRD §3.2: input must be injectable).
const hooks = {
  input,
  session,
  engine,
  flow,
  startOffline: (
    opts: Partial<{ cls: ClassId; armor: FighterLoadout["armor"]; foe: ClassId; ai: AiMode; training: boolean }> = {},
  ) => {
    const cls = opts.cls ?? "barbarian";
    const foe = opts.foe ?? "sorcerer";
    current = { profile: null, setup: null };
    startOffline({
      player: { cls, armor: opts.armor ?? CLASSES[cls].defaultArmor, sets: [...CLASSES[cls].defaultSets] },
      opponent: { cls: foe, armor: CLASSES[foe].defaultArmor, sets: [...CLASSES[foe].defaultSets] },
      aiMode: opts.ai ?? "sparring",
      training: opts.training ?? false,
    });
  },
  state: () => {
    const g = session.active;
    return g instanceof LocalGame ? g.sim : null;
  },
  frame: () => session.frameData,
  fps: () => session.fps(),
  ticks: () => session.tickCount,
  replay: () => {
    const g = session.active;
    return g instanceof LocalGame ? g.exportReplay() : null;
  },
};
(window as unknown as { __edgewrath: typeof hooks }).__edgewrath = hooks;

const auto = params.get("autostart");
if (auto === "offline") {
  hooks.startOffline({
    cls: (params.get("cls") as ClassId) ?? undefined,
    armor: (params.get("armor") as FighterLoadout["armor"]) ?? undefined,
    foe: (params.get("foe") as ClassId) ?? undefined,
    ai: (params.get("ai") as AiMode) ?? undefined,
    training: params.has("training"),
  });
} else if (auto === "online") {
  const cls = (params.get("cls") as ClassId) ?? "barbarian";
  void startOnline({
    player: { cls, armor: CLASSES[cls].defaultArmor, sets: [...CLASSES[cls].defaultSets] },
    room: params.get("room"),
  });
} else if (params.has("menu")) {
  flow.mainMenu();
} else {
  flow.splash();
}
