import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/jetbrains-mono";
import "./style.css";
import "./ui/flow/flow.css";
import { Engine, Tools } from "@babylonjs/core";
import { datadogRum } from "@datadog/browser-rum";
import { CLASSES, type ClassId } from "@edgewrath/content";
import type { AiMode, FighterLoadout } from "@edgewrath/sim";
import { audio } from "./audio/Audio.js";
import { BUILD, buildLabel, environment, versionLabel } from "./build.js";
import { LocalGame } from "./game/LocalGame.js";
import { LocalHorde } from "./game/LocalHorde.js";
import { Session } from "./game/Session.js";
import { InputManager } from "./input/InputManager.js";
import type { OnlineChoice } from "./net/connect.js";
import { api } from "./profile/api.js";
import { Account, type CharacterView, resolveGear } from "./profile/roster.js";
import { openAbout } from "./ui/AboutDialog.js";
import { loginFailure, openInvite, openResetPassword } from "./ui/AccountDialogs.js";
import { type BugContext, openReport } from "./ui/BugReport.js";
import { showDialog } from "./ui/dialog.js";
import { Flow, type MatchSetup } from "./ui/flow/Flow.js";
import { Hud } from "./ui/Hud.js";
import { installLogCapture } from "./ui/log.js";
import { Popups } from "./ui/Popups.js";
import { mountSoundControl } from "./ui/SoundControl.js";
import { captureComposite } from "./ui/screenshot.js";

installLogCapture();

// A password-reset link (`/#reset=<token>`): take the token and clear the address bar before RUM or anything else
// can record the URL.
/** Take a `#reset=` or `#invite=` token out of the address bar (before RUM can record the URL). */
function takeHashToken(kind: "reset" | "invite"): string | null {
  const token = new RegExp(`^#${kind}=([\\w-]+)$`).exec(location.hash)?.[1] ?? null;
  if (token) history.replaceState(null, "", location.pathname);
  return token;
}
const takeResetToken = () => takeHashToken("reset");
const resetToken = takeResetToken();
const inviteToken = takeHashToken("invite");

// Off on localhost so dev servers and e2e runs don't send sessions.
if (import.meta.env.VITE_DD_APPLICATION_ID && import.meta.env.VITE_DD_CLIENT_TOKEN && environment() !== "local") {
  datadogRum.init({
    applicationId: import.meta.env.VITE_DD_APPLICATION_ID || "",
    clientToken: import.meta.env.VITE_DD_CLIENT_TOKEN || "",
    site: "datadoghq.com",
    service: "edgewrath",
    env: environment(),
    version: versionLabel(BUILD),
    sessionSampleRate: 100,
    sessionReplaySampleRate: 20,
    trackUserInteractions: true,
    trackResources: true,
    trackLongTasks: true,
    defaultPrivacyLevel: "mask-user-input",
    // PartySocket connections (matchmaker, match rooms, horde runs) as `websocket` vitals/resources. Browsers can't
    // add headers to a socket handshake, so those join the Worker spans by room name (`@edgewrath.room`).
    betaTrackWebSockets: true,
    // Same-origin API calls carry a W3C traceparent so RUM resources link to the Workers' APM traces (Cloudflare
    // Traces joins incoming context when the zone is set to accept it). Same origin, so no CORS preflight.
    allowedTracingUrls: [
      { match: (url: string) => url.startsWith(`${location.origin}/api/`), propagatorTypes: ["tracecontext"] },
    ],
    traceSampleRate: 100,
    beforeSend(event) {
      // Socket URLs carry the guest id (`_pk`, `guest`) in the query: keep the party/room path, drop the rest.
      const ws = event.type === "vital" ? (event.vital as { websocket?: { url?: string } }).websocket : undefined;
      if (ws?.url) ws.url = ws.url.split("?")[0];
      return true;
    },
  });
}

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
mountSoundControl();
console.info(`EdgeWrath ${buildLabel()}`);

interface OfflineChoice {
  player: FighterLoadout;
  opponent: FighterLoadout;
  aiMode: AiMode;
  training: boolean;
}

let current: { profile: CharacterView | null; setup: MatchSetup | null } = { profile: null, setup: null };
const account = new Account();
let lastOffline: OfflineChoice | null = null;
let lastOnline: OnlineChoice | null = null;
let lastHorde: { player: FighterLoadout; startWave: number } | null = null;

const session = new Session(engine, input, hud, popups, {
  async onMatchEnd(winner, localId) {
    const won = winner === localId;
    const game = session.active;
    const online = game?.kind === "online";
    const p = current.profile;
    let rewardLine = "";
    if (online && game && "rewards" in game) {
      // The MatchRoom pays out after writing to D1; wait briefly for its message.
      const r = await (game as { rewards: Promise<RewardMsg | null> }).rewards;
      const drops = r?.drops
        ? Object.entries(r.drops)
            .filter(([, n]) => n > 0)
            .map(([m, n]) => `+${n} ${m === "dragonscale" ? "Dragonscale" : m}`)
            .join(" · ")
        : "";
      const waveLine = r?.wave ? `<p class="small">Reached wave ${r.wave}${drops ? ` · ${drops}` : ""}</p>` : "";
      if (r && !r.guest) {
        const ratingLine = r.rating ? `<p class="small">Ranked rating: <b>${r.rating}</b></p>` : "";
        rewardLine = `<p class="rewards">+${r.gold} gold · +${r.xp} XP${r.level > (p?.level ?? 1) ? ` · <b>Level ${r.level}</b>` : ""}</p>${waveLine}${ratingLine}`;
        await account.refresh();
      } else if (r?.guest) {
        rewardLine = `${waveLine}<p class="small">Guest match. Sign in to earn gold and XP.</p>`;
      }
    } else if (current.setup?.mode === "horde") {
      const s = session.active instanceof LocalHorde ? session.active.sim : null;
      rewardLine = `<p class="small">Reached wave ${s?.horde?.wave ?? "?"} (offline, nothing earned)</p>`;
    } else if (p && current.setup?.mode !== "training") {
      account.roster.record(p.id, won);
    }
    const fresh = p ? (account.roster.list().find((c) => c.id === p.id) ?? p) : null;
    const horde = current.setup?.mode === "horde";
    const buttons = [
      {
        label: horde ? "Run it back" : "Rematch",
        action: () => {
          if (current.setup?.mode === "horde" && lastHorde && !online)
            startLocalHorde(lastHorde.player, lastHorde.startWave);
          else if (online && lastOnline) void startOnline(lastOnline);
          else if (lastOffline) startOffline(lastOffline);
        },
      },
    ];
    if (fresh) {
      buttons.push({ label: "Change gear", action: () => toFlow((f) => f.gear(fresh, () => f.wizard(fresh))) });
      buttons.push({ label: "Change mode", action: () => toFlow((f) => f.wizard(fresh)) });
    }
    buttons.push({ label: "Main menu", action: () => toFlow((f) => f.mainMenu()) });
    const record = fresh
      ? `<br><small>${fresh.name}: ${fresh.wins} wins · ${fresh.losses} losses${account.me ? ` · Lv ${fresh.level} (${fresh.xp}/${fresh.xpToNext} XP) · ${account.me.wallet.gold} gold` : ""}</small>`
      : "";
    showDialog(
      menuRoot,
      input,
      horde ? "Run over" : won ? "Victory!" : "Defeat",
      `${won ? "The bards will sing of this. Badly." : "The dice were clearly loaded."}${rewardLine}${record}`,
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
      { label: "Report a problem", action: () => void report() },
      { label: "About", action: () => about() },
    ]);
  },
});

/** What a bug report says about the current game: mode, class and gear. Nothing about the player. */
function bugContext(): BugContext {
  const game = session.active;
  const frame = session.frameData;
  const me = frame?.fighters[frame.localId];
  const mode = !game
    ? "Menus"
    : frame?.horde
      ? "Horde"
      : game.kind === "online"
        ? "Online duel"
        : lastOffline?.training
          ? "Training"
          : "Duel vs AI";
  const screen =
    menuRoot.className.split(/\s+/).find((c) => c && c !== "flow" && c !== "panel-left") ||
    menuRoot.querySelector(".dialog h2")?.textContent?.trim().toLowerCase() ||
    "menu";
  const details = me
    ? [
        `Class: ${me.loadout.cls}${me.loadout.school ? ` (${me.loadout.school})` : ""}`,
        `Armor: ${me.loadout.armor}`,
        `Active set ${me.setIndex + 1}: ${(me.loadout.sets[me.setIndex] ?? []).map((i) => i ?? "empty").join(" + ")}`,
        ...(me.loadout.blessings?.length ? [`Blessings: ${me.loadout.blessings.join(", ")}`] : []),
        `Round ${frame?.match.round ?? "?"}, phase ${frame?.match.phase ?? "?"}`,
      ]
    : [`Screen: ${screen}`];
  return { mode, details, device: input.device };
}

/** PNG of the current view (3D scene plus visible UI overlays) at up to 1280 px wide. */
async function captureView(): Promise<Blob | null> {
  const scene = engine.scenes.find((s) => s.activeCamera);
  if (!scene?.activeCamera) return null;
  const width = Math.min(1280, engine.getRenderWidth());
  const dataUrl = await Tools.CreateScreenshotAsync(engine, scene.activeCamera, { width, precision: 1 }, "image/png");
  return captureComposite(dataUrl, [hudRoot, menuRoot]);
}

function report(): Promise<void> {
  return openReport({ account, context: bugContext, capture: captureView });
}

function about(): void {
  openAbout({ context: bugContext, report: () => void report() });
}

document.body.dataset.device = input.device;
input.onDeviceChange((d) => {
  hud.setDevice(d);
  document.body.dataset.device = d;
});

const flow = new Flow({
  root: menuRoot,
  input,
  session,
  account,
  about: () => about(),
  report: () => void report(),
  play(profile, setup) {
    current = { profile, setup };
    const player = resolveGear(profile, profile.gear, account.roster.inventory());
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
    } else if (setup.mode === "horde") {
      session.preloadHorde();
      // Online (signed-in or guest account): the HordeRun DO runs it and pays out. Otherwise offline.
      if (account.roster.mode === "account") {
        void startOnline({ player, room: null, characterId: profile.id, mode: "horde", startWave: setup.startWave });
      } else startLocalHorde(player, setup.startWave);
    } else {
      void startOnline({
        player,
        room: setup.mode === "room" ? setup.room : null,
        characterId: account.roster.mode === "account" ? profile.id : undefined,
        ranked: setup.mode === "quick" && setup.ranked,
      });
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

function startLocalHorde(player: FighterLoadout, startWave: number): void {
  lastHorde = { player, startWave };
  flow.hide();
  session.preloadHorde();
  session.start(new LocalHorde(player, Number(params.get("seed")) || Date.now() & 0x7fffffff, startWave));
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
  audio,
  build: BUILD,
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
    return g instanceof LocalGame || g instanceof LocalHorde ? g.sim : null;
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
} else if (auto === "horde") {
  const cls = (params.get("cls") as ClassId) ?? "barbarian";
  current = { profile: null, setup: { mode: "horde", startWave: Number(params.get("wave")) || 1 } };
  startLocalHorde(
    { cls, armor: CLASSES[cls].defaultArmor, sets: [...CLASSES[cls].defaultSets] },
    Number(params.get("wave")) || 1,
  );
} else if (auto === "online") {
  const cls = (params.get("cls") as ClassId) ?? "barbarian";
  void startOnline({
    player: { cls, armor: CLASSES[cls].defaultArmor, sets: [...CLASSES[cls].defaultSets] },
    room: params.get("room"),
  });
} else {
  // Restore the session (or log in as ?devUser= in dev) before showing menus.
  const ready = account.init(params.get("devUser"));
  // Back from a Google or Discord sign-in: say how it went, and drop the query so a reload doesn't repeat it.
  const login = params.get("login");
  const emailResult = params.get("email");
  if (inviteToken) {
    flow.splash();
    void ready.then(() => showInvite(inviteToken));
  } else if (resetToken) {
    // Over the splash, not the main menu, which would make a guest account for a signed-out visitor.
    flow.splash();
    void ready.then(() =>
      openResetPassword(account, resetToken, () => flow.mainMenu("Password changed. You're signed in.")),
    );
  } else if (emailResult) {
    history.replaceState(null, "", location.pathname);
    void ready.then(() =>
      emailResult === "verified"
        ? account.me && account.me.account.kind !== "guest"
          ? flow.accountPage("", ["Email confirmed. You can use it to reset your password.", "ok"])
          : flow.mainMenu("Email confirmed. Sign in to see it on your account.")
        : flow.mainMenu("That confirmation link has expired or was already used. Send a new one from your account."),
    );
  } else if (login) {
    const reason = params.get("reason");
    history.replaceState(null, "", location.pathname);
    const invite = params.get("invite");
    const msg =
      login !== "ok"
        ? loginFailure(reason)
        : invite === "accepted"
          ? "Signed in. Your invite is accepted: welcome to EdgeWrath."
          : invite === "failed"
            ? "Signed in, but that invite had expired or was already used."
            : "Signed in.";
    void ready.then(() => flow.mainMenu(msg));
  } else if (params.has("menu")) void ready.then(() => flow.mainMenu());
  else {
    flow.splash();
    void ready;
  }
}

// A reset or invite link pasted into a tab that already has the game open only changes the hash: handle that too.
window.addEventListener("hashchange", () => {
  const invite = takeHashToken("invite");
  if (invite) return void showInvite(invite);
  const token = takeResetToken();
  if (token) openResetPassword(account, token, () => flow.mainMenu("Password changed. You're signed in."));
});

async function showInvite(token: string): Promise<void> {
  try {
    const info = await api.inviteInfo(token);
    openInvite(account, token, info, (msg) => flow.mainMenu(msg));
  } catch (e) {
    flow.mainMenu((e as Error).message);
  }
}

type RewardMsg = {
  guest: boolean;
  gold: number;
  xp: number;
  level: number;
  rating?: number;
  wave?: number;
  drops?: Record<string, number>;
};
