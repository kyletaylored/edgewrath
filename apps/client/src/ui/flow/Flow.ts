import {
  ARMOR_CHOICES,
  type ArmorChoice,
  type ArmorWeight,
  CLASS_IDS,
  CLASS_LORE,
  CLASSES,
  type ClassId,
  ITEMS,
  type ItemId,
  RANKED_SKILL_BUDGET,
  randomName,
  type ShopEntry,
  SKILL_NODES,
  SKILL_TREES,
  SPELL_SCHOOL_IDS,
  SPELL_SCHOOLS,
  type SpellSchool,
  TIERS,
  TRAIT_IDS,
  TRAITS,
  type TraitId,
} from "@edgewrath/content";
import { roomName } from "@edgewrath/protocol";
import type { AiMode, FighterLoadout } from "@edgewrath/sim";
import { BUILD, buildLabel } from "../../build.js";
import { LocalGame } from "../../game/LocalGame.js";
import type { Session } from "../../game/Session.js";
import type { InputManager } from "../../input/InputManager.js";
import { prompt } from "../../input/prompts.js";
import { ApiError, api, type ShopListing } from "../../profile/api.js";
import {
  type Account,
  type CharacterView,
  type GearState,
  type InvEntry,
  MAX_SLOTS,
  resolveGear,
} from "../../profile/roster.js";
import { openPickUsername, openSignIn, roleBadge } from "../AccountDialogs.js";
import { showDialog } from "../dialog.js";
import { icon } from "../icons.js";
import { note } from "../modal.js";
import { FocusNav } from "../nav.js";
import { accountPageHtml, bindAccountPage } from "./accountPage.js";
import { adminPageHtml, bindAdminPage } from "./adminPage.js";
import {
  ARMOR_ICON,
  armorCardHtml,
  art,
  baseLoadout,
  baseStatsHtml,
  EMPTY_HAND,
  esc,
  gold,
  ITEM_ICON,
  itemCardHtml,
  itemName,
  itemProficient,
  pips,
  score,
  TINTS,
  tierLabel,
} from "./common.js";

export type MatchSetup =
  | { mode: "duel"; opponent: ClassId; foeArmor: ArmorChoice; ai: AiMode }
  | { mode: "training"; opponent: ClassId }
  | { mode: "room"; room: string }
  | { mode: "quick"; ranked: boolean }
  | { mode: "horde"; startWave: number };

export interface FlowDeps {
  root: HTMLElement;
  input: InputManager;
  session: Session;
  account: Account;
  /** The About and Report a problem dialogs (main.ts owns the engine they screenshot). */
  about(): void;
  report(): void;
  play(character: CharacterView, setup: MatchSetup): void;
}

type ModeId = MatchSetup["mode"] | "horde";

const MODES: { id: ModeId; title: string; tag: string; text: string; bullets: string[]; locked?: string }[] = [
  {
    id: "duel",
    title: "Duel the AI",
    tag: "Offline · Best of 3",
    text: "A proper fight against a computer opponent with opinions. 90-second rounds, first to two wins.",
    bullets: [
      "Pick your opponent and how rude it is",
      "Full match rules: timer, rounds, KOs",
      "Plays instantly, no server",
    ],
  },
  {
    id: "training",
    title: "Training grounds",
    tag: "Offline · No timer",
    text: "A patient dummy that mostly stands there and occasionally blocks. Learn your gear, practice parries.",
    bullets: ["No round timer, no pressure", "The dummy blocks now and then", "Perfect for testing combos"],
  },
  {
    id: "room",
    title: "Online duel",
    tag: "Online · Room code",
    text: "Share a room code with a friend and fight through the authoritative server. Same code, same arena.",
    bullets: [
      "Server-authoritative combat",
      "Signed in: earn gold and XP (win 50 / loss 20)",
      "Netcode overlay with F3",
    ],
  },
  {
    id: "quick",
    title: "Quick match",
    tag: "Online · Matchmaker",
    text: "Toss yourself into the queue and get paired with the next brave (or bored) soul.",
    bullets: ["First-come, first-served pairing", "Room placed near both players", "Casual: gear counts fully"],
  },
  {
    id: "horde",
    title: "Horde",
    tag: "PvE · Solo waves",
    text: "Waves of skeletons, a goblin with a crown, and eventually a dragon. Survive as long as you can; every wave pays.",
    bullets: [
      "3 + 2n enemies per wave, a boss every 5th",
      "Pick 1 of 3 silly blessings between waves",
      "10 gold + 20 XP per wave reached; bosses drop gems and Dragonscale",
    ],
  },
];

const AI_LEVELS: { id: AiMode; name: string; text: string }[] = [
  { id: "easy", name: "Easy", text: "Takes its time and leaves openings. Good for warming up." },
  { id: "sparring", name: "Medium", text: "Fights back, strafes, and reacts to telegraphs." },
  { id: "brawler", name: "Hard", text: "Aggressive and relentless. Will not let you breathe." },
];

const TIPS = [
  "Tip: block right as a swing lands to parry and stagger the attacker.",
  "Tip: hold a hand button for that item's heavy (or charged) action.",
  "Tip: heavier armor means more poise — and a dodge that is mostly a shove.",
  "Tip: a Nat 20 doubles damage. A Nat 1 is purely embarrassing.",
  "Tip: Contraptions hit hard but run out of ammo. Reload is long. Plan ahead.",
  "Tip: Barbarians with no armor get unarmored defense. Commit to the bit.",
];

const SHOPKEEPER = {
  name: "Bartholomew Gristle",
  title: "Purveyor of Pointy Things",
  greet: [
    "Welcome, welcome! Everything's 100% legal in at least one kingdom.",
    "Ah, a customer! Or a very convincing mimic. Either way: browse.",
    "No refunds. Well — half refunds. I'm not a monster.",
  ],
  buy: [
    "Excellent choice. I was going to sell that to a goblin.",
    "Pleasure doing business! Mostly mine.",
    "It's yours. Please stab responsibly.",
  ],
  broke: ["Your purse says no. Loudly.", "I accept gold, not compliments. Though keep those coming."],
  sell: [
    "Half price, as is tradition. Ancient, binding, profitable tradition.",
    "I'll give it a loving home. Then sell it.",
  ],
};

const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)] as T;

const SMITH = {
  greet: [
    "Bring me dragon bits and a mountain of gold. I'll bring the hammering.",
    "Everything I make is mythic. The prices especially.",
    "Mind the anvil. It bites. Long story.",
  ],
  done: [
    "Behold! Still warm. Don't lick it.",
    "Another masterpiece. I should start signing these.",
    "Wear it with pride. And oven mitts.",
  ],
};
const MYTHIC_LABEL = `<span class="tier t4">Dragonscale</span>`;
const tierLabelText = (t: number) => TIERS[t] ?? "Iron";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Slot = { kind: "armor" } | { kind: "hand"; set: number; hand: 0 | 1 };

/** The front-end: splash → start menu → characters → gear / shop → mode wizard → match. */
export class Flow {
  private nav: FocusNav | null = null;
  private teardown: (() => void)[] = [];
  private demoKey = "";

  constructor(private deps: FlowDeps) {}

  private get root(): HTMLElement {
    return this.deps.root;
  }

  private get roster() {
    return this.deps.account.roster;
  }

  private mount(cls: string, html: string, opts: ConstructorParameters<typeof FocusNav>[2] = {}): HTMLElement {
    this.unmount();
    this.deps.session.backdropShift = cls.startsWith("splash") ? 0 : cls.startsWith("main") ? 0.22 : 0.3;
    this.root.hidden = false;
    this.root.className = `flow ${cls}`;
    this.root.innerHTML = html;
    if (!cls.startsWith("splash") && !cls.startsWith("main")) {
      const actions = [...this.root.querySelectorAll<HTMLElement>(".actions")].at(-1);
      if (actions) {
        const foot = document.createElement("footer");
        foot.className = "menu-foot panel-foot";
        foot.innerHTML = `<button type="button" data-report>${icon("bug")} Report a problem</button>`;
        actions.appendChild(foot);
        this.on("[data-report]", "click", () => this.deps.report());
      }
    }
    this.nav = new FocusNav(this.deps.input, this.root, opts);
    this.nav.start();
    return this.root;
  }

  private unmount(): void {
    this.nav?.stop();
    this.nav = null;
    for (const t of this.teardown) t();
    this.teardown = [];
  }

  hide(): void {
    this.unmount();
    this.root.hidden = true;
    this.root.className = "";
    this.root.innerHTML = "";
    this.demoKey = "";
  }

  private on<K extends keyof HTMLElementEventMap>(
    sel: string,
    type: K,
    fn: (e: HTMLElementEventMap[K], el: HTMLElement) => void,
  ) {
    for (const el of this.root.querySelectorAll<HTMLElement>(sel)) el.addEventListener(type, (e) => fn(e, el));
  }

  private loadoutOf(c: CharacterView, gear: GearState = c.gear): FighterLoadout {
    return resolveGear(c, gear, this.roster.inventory());
  }

  /** Attract-mode demo behind menus, restarted only when the matchup changes. */
  private demo(key: string, a: FighterLoadout, b: FighterLoadout, aiA: AiMode, aiB: AiMode): void {
    if (key === this.demoKey && this.deps.session.isDemo) return;
    this.demoKey = key;
    this.deps.session.showDemo(
      () =>
        new LocalGame({
          player: a,
          opponent: b,
          aiMode: aiB,
          playerAi: aiA,
          seed: Math.floor(Math.random() * 2 ** 31),
        }),
    );
  }

  private character(loadout: FighterLoadout, setIndex = 0, side: "left" | "right" | "center" = "right"): void {
    this.demoKey = "";
    this.deps.session.showCharacter(loadout, setIndex, side);
  }

  private attract(): void {
    const l = (c: ClassId, tint: number): FighterLoadout => ({ ...baseLoadout(c, CLASSES[c].defaultArmor), tint });
    this.demo("attract", l("barbarian", 0), l("sorcerer", 1), "brawler", "sparring");
  }

  private toast(text: string, kind: "ok" | "bad" = "ok"): void {
    const t = document.createElement("div");
    t.className = `toast ${kind}`;
    t.textContent = text;
    this.root.appendChild(t);
    window.setTimeout(() => t.remove(), 2600);
  }

  /** Character-sheet nameplate under the 3D fighter: name, class and trait, with level and record as score boxes. */
  private plate(c: CharacterView): void {
    const signedIn = this.roster.mode === "account";
    const el = document.createElement("div");
    el.className = "stage-plate";
    el.innerHTML = `<div class="nameplate"><h3>${esc(c.name)}</h3><p>${CLASSES[c.cls].name}${c.trait ? ` · ${esc(TRAITS[c.trait].name)}` : ""}</p></div>
      <div class="plate-scores">${signedIn ? score(c.level, "Level") : ""}${score(c.wins, "Wins")}${score(c.losses, "Losses")}</div>`;
    this.root.appendChild(el);
  }

  // ------------------------------------------------------------ account chip

  private accountChip(): string {
    const a = this.deps.account;
    if (a.me) {
      const guest = a.me.account.kind === "guest";
      const avatar = a.me.account.avatar
        ? `<img src="${esc(a.me.account.avatar)}" alt="" />`
        : `<span class="av"${guest ? "" : " data-redact"}>${esc(a.me.account.name[0] ?? "?")}</span>`;
      const dev = a.config.devLogin
        ? `<span class="devlogin"><input id="ac-dev" type="text" maxlength="24" placeholder="dev user" spellcheck="false" /><button id="ac-devgo" class="mini">Dev login</button></span>`
        : "";
      const who = "Signed in";
      const nameHtml = guest ? esc(a.me.account.name) : `<span data-redact>${esc(a.me.account.name)}</span>`;
      return `<div class="acct">${avatar}<div class="who"><b>${nameHtml} ${roleBadge(a.me.account.role)}</b><small>${guest ? "Guest · saved in this browser only" : who}</small></div>${score(a.me.wallet.gold, "Gold")}${
        guest
          ? `<button id="ac-create" class="mini primary" title="Keeps this guest's characters, gold and gear">Create account</button><button id="ac-signin" class="mini">Sign in</button><button id="ac-forget" class="mini" title="Your guest account lives in this browser's cookie">Forget guest</button>${dev}`
          : `<button id="ac-account" class="mini">Account</button><button id="ac-out" class="mini">Sign out</button>`
      }</div>`;
    }
    if (!a.config.online)
      return `<div class="acct guest"><div><b>Guest</b><small>Offline · local saves only</small></div></div>`;
    const dev = a.config.devLogin
      ? `<span class="devlogin"><input id="ac-dev" type="text" maxlength="24" placeholder="dev user" spellcheck="false" /><button id="ac-devgo" class="mini">Dev login</button></span>`
      : "";
    return `<div class="acct guest"><div><b>Not playing yet</b><small>Guests keep gold, XP and gear</small></div><button id="ac-guest" class="mini primary">Play as guest</button><button id="ac-signin" class="mini">Sign in</button>${dev}</div>`;
  }

  private bindAccountChip(after: () => void): void {
    const a = this.deps.account;
    this.on("#ac-out", "click", async () => {
      await a.logout();
      after();
    });
    this.on("#ac-guest", "click", async () => {
      try {
        await a.playAsGuest();
        after();
      } catch (e) {
        this.toast((e as Error).message, "bad");
      }
    });
    this.on("#ac-forget", "click", async (_e, el) => {
      if (!el.dataset.armed) {
        el.dataset.armed = "1";
        el.textContent = "Lose this guest forever?";
        return;
      }
      await a.logout();
      after();
    });
    this.on("#ac-signin", "click", () => openSignIn(a, { done: after }));
    this.on("#ac-create", "click", () => openSignIn(a, { create: true, done: after }));
    this.on("#ac-account", "click", () => this.accountPage());
    const dev = this.root.querySelector<HTMLInputElement>("#ac-dev");
    const go = async () => {
      const name = dev?.value.trim() ?? "";
      if (!name) return dev?.focus();
      try {
        await a.devLogin(name);
        after();
      } catch (e) {
        this.toast((e as Error).message, "bad");
      }
    };
    this.on("#ac-devgo", "click", () => void go());
    dev?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void go();
    });
  }

  // ------------------------------------------------------------ account page

  accountPage(open: Parameters<typeof accountPageHtml>[1] = "", msg?: [string, "ok" | "bad"]): void {
    const account = this.deps.account;
    if (!account.me || account.me.account.kind === "guest") {
      this.mainMenu();
      return;
    }
    this.mount("account panel-left", accountPageHtml(account, open));
    bindAccountPage(this.root, account, {
      rerender: (o, m) => this.accountPage(o, m),
      back: () => this.mainMenu(),
      signedOut: () => this.mainMenu("Signed out."),
      admin: () => this.adminPage(),
    });
    if (msg) {
      const el = this.root.querySelector<HTMLElement>("#ap-note");
      if (el) note(el, msg[0], msg[1]);
    }
  }

  // ------------------------------------------------------------ admin page

  adminPage(): void {
    const account = this.deps.account;
    if (account.me?.account.role !== "admin") {
      this.mainMenu();
      return;
    }
    this.mount("admin panel-left", adminPageHtml());
    bindAdminPage(this.root, account, () => this.accountPage());
  }

  // ------------------------------------------------------------ splash

  splash(): void {
    this.attract();
    this.mount(
      "splash",
      `<div class="splash-inner">
        <div class="die-spin" aria-hidden="true"><svg viewBox="0 0 100 100"><polygon points="50,3 93,27 93,73 50,97 7,73 7,27"/><path d="M50 3 L27 62 L73 62 Z M7 27 L27 62 L7 73 M93 27 L73 62 L93 73 M27 62 L50 97 L73 62"/></svg><b>20</b></div>
        <h1 class="logo">Edge<span>Wrath</span></h1>
        <p class="tagline">Arcane spells, sharp steel, and duels with a twist.</p>
        <p class="press">Press any key or button</p>
      </div>
      <footer>Prototype · made with open-source everything</footer>`,
    );
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      window.setTimeout(() => this.mainMenu(), 0);
    };
    const key = (e: KeyboardEvent) => {
      if (e.repeat) return;
      e.preventDefault();
      go();
    };
    window.addEventListener("keydown", key);
    this.root.addEventListener("pointerdown", go);
    let raf = 0;
    const poll = () => {
      const pads = navigator.getGamepads?.() ?? [];
      if (pads.some((p) => p?.buttons.some((b) => b.pressed))) {
        this.deps.input.padEdges();
        go();
        return;
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    this.teardown.push(() => {
      window.removeEventListener("keydown", key);
      cancelAnimationFrame(raf);
    });
  }

  // ------------------------------------------------------------ main menu

  private guestTried = false;
  private askedUsername = false;

  mainMenu(message?: string): void {
    // Online and not signed in: become a guest automatically (no sign-in needed).
    const acct = this.deps.account;
    if (acct.config.online && !acct.me && !this.guestTried) {
      this.guestTried = true;
      void acct
        .playAsGuest()
        .catch(() => {})
        .finally(() => this.mainMenu(message));
      return;
    }
    this.attract();
    const roster = this.roster;
    const last = roster.last();
    const count = roster.list().length;
    const signedIn = roster.mode === "account";
    const tip = TIPS[Math.floor(Math.random() * TIPS.length)] ?? "";
    this.mount(
      "main",
      `${this.accountChip()}
      <div class="main-col">
        <h1 class="logo small">Edge<span>Wrath</span></h1>
        ${message ? `<p class="msg">${esc(message)}</p>` : ""}
        <nav class="main-menu">
          ${
            last
              ? `<button id="mm-continue" class="big primary"><span>Continue</span><small>${esc(last.name)} · ${CLASSES[last.cls].name}${signedIn ? ` · Lv ${last.level}` : ""}</small></button>`
              : ""
          }
          <button id="mm-new" class="big ${last ? "" : "primary"}" ${count >= MAX_SLOTS ? "disabled" : ""}><span>New character</span><small>${count >= MAX_SLOTS ? "All 5 slots are full" : "Create a fighter from scratch"}</small></button>
          <button id="mm-load" class="big" ${count === 0 ? "disabled" : ""}><span>Load a character</span><small>${count} / ${MAX_SLOTS} slots used${signedIn ? " · saved to your account" : " · saved in this browser"}</small></button>
          <button id="mm-shop" class="big" ${signedIn ? "" : "disabled"}><span>Shop and stash</span><small>${signedIn ? `${this.deps.account.me?.wallet.gold ?? 0} gold to spend` : "Sign in to buy and sell gear"}</small></button>
          <button id="mm-smith" class="big" ${signedIn ? "" : "disabled"}><span>Blacksmith</span><small>${signedIn ? "Forge mythic gear from boss drops" : "Sign in to craft"}</small></button>
          <button id="mm-controls" class="big"><span>Controls</span><small>Mouse and keyboard, gamepad</small></button>
          <button id="mm-docs" class="big"><span>Field guide</span><small>Classes, items, abilities and blessings</small></button>
        </nav>
        <footer class="menu-foot">
          <span class="ver" id="mm-ver" title="Built ${esc(BUILD.time)}">${esc(buildLabel())}</span>
          <button id="mm-about" type="button">${icon("help")} About</button>
          <button id="mm-report" type="button">${icon("bug")} Report a problem</button>
        </footer>
      </div>
      <p class="tip">${esc(tip)}</p>`,
    );
    this.bindAccountChip(() => this.mainMenu());
    this.on("#mm-continue", "click", () => last && this.wizard(last));
    this.on("#mm-new", "click", () => this.create());
    this.on("#mm-load", "click", () => this.load());
    this.on("#mm-shop", "click", () => void this.shop(() => this.mainMenu()));
    this.on("#mm-docs", "click", () => {
      location.href = "/docs/";
    });
    this.on("#mm-controls", "click", () => this.controls());
    this.on("#mm-about", "click", () => this.deps.about());
    // Google and Discord accounts start without a username: ask once per visit.
    if (acct.me?.account.needsUsername && !this.askedUsername) {
      this.askedUsername = true;
      openPickUsername(acct, () => this.mainMenu());
    }
    this.on("#mm-report", "click", () => this.deps.report());
    this.on("#mm-smith", "click", () => void this.blacksmith(() => this.mainMenu()));
    this.nav?.focusFirst(".main-menu button:not([disabled])");
  }

  private controls(): void {
    const d = this.deps.input.device;
    const rows: [string, string][] = [
      ["Move", prompt(d, "move")],
      ["Camera", prompt(d, "camera")],
      ["Left / right hand (tap · hold)", `${prompt(d, "left")} / ${prompt(d, "right")}`],
      ["Block (early = parry)", prompt(d, "block")],
      ["Class ability", prompt(d, "ability")],
      ["Dodge", prompt(d, "dodge")],
      ["Lock-on", prompt(d, "lock")],
      ["Item set 1–4", prompt(d, "swap")],
      ["Taunt", prompt(d, "taunt")],
      ["Pause", prompt(d, "pause")],
    ];
    this.unmount();
    showDialog(
      this.root,
      this.deps.input,
      "Controls",
      `<table class="controls">${rows.map(([a, k]) => `<tr><td>${a}</td><td><kbd>${k}</kbd></td></tr>`).join("")}</table>
       <span class="hint">Showing ${d === "kbm" ? "mouse & keyboard" : d === "xbox" ? "Xbox" : "PlayStation"} prompts — they follow whatever you touched last.</span>`,
      [
        { label: "Back", action: () => this.mainMenu() },
        {
          label: "Report a problem",
          action: () => {
            this.controls();
            this.deps.report();
          },
        },
      ],
    );
  }

  // ------------------------------------------------------------ load

  load(selectedId?: string): void {
    const list = this.roster.list();
    if (list.length === 0) {
      this.mainMenu();
      return;
    }
    const sel = list.find((p) => p.id === selectedId) ?? list[0];
    if (!sel) return;
    const signedIn = this.roster.mode === "account";
    this.character(this.loadoutOf(sel), 0, "right");
    const slots = Array.from({ length: MAX_SLOTS }, (_, i) => list[i] ?? null);
    this.mount(
      "load panel-left",
      `<section class="panel">
        <header><h2>Load a character</h2><p>${list.length} of ${MAX_SLOTS} slots · ${signedIn ? "account" : "this browser"}</p></header>
        <div class="slots">
          ${slots
            .map((p, i) =>
              p
                ? `<button class="slot ${p.id === sel.id ? "selected" : ""}" data-id="${p.id}">
                    <span class="cls ${p.cls}" style="--tint: ${TINTS[p.tint] ?? TINTS[0]}">${CLASSES[p.cls].name[0]}</span>
                    <span class="who"><b>${esc(p.name)}</b><small>${CLASSES[p.cls].name}${signedIn ? ` · Lv ${p.level}` : ""}${p.trait ? ` · ${TRAITS[p.trait].name}` : ""} · ${p.wins}W ${p.losses}L</small></span>
                  </button>`
                : `<button class="slot empty" data-new="${i}"><span class="cls">${icon("plus")}</span><span class="who"><b>Empty slot</b><small>Create a new character</small></span></button>`,
            )
            .join("")}
        </div>
        <div class="actions">
          <button id="ld-play" class="primary">Play as ${esc(sel.name.split(" ")[0] ?? sel.name)}</button>
          <button id="ld-gear">Gear</button>
          <button id="ld-skills">Skills</button>
          <button id="ld-delete" class="danger">Delete</button>
          <button id="ld-back">Back</button>
        </div>
      </section>`,
      { onBack: () => this.mainMenu() },
    );
    this.on(".slot[data-id]", "click", (_e, el) => this.load(el.dataset.id));
    this.on(".slot[data-id]", "focus", (_e, el) => {
      const p = list.find((x) => x.id === el.dataset.id);
      if (p) this.character(this.loadoutOf(p), 0, "right");
    });
    this.on(".slot[data-new]", "click", () => this.create());
    this.on("#ld-play", "click", () => this.wizard(sel));
    this.on("#ld-gear", "click", () => this.gear(sel, () => this.load(sel.id)));
    this.on("#ld-skills", "click", () => this.skills(sel, () => this.load(sel.id)));
    this.on("#ld-back", "click", () => this.mainMenu());
    this.on("#ld-delete", "click", async (_e, el) => {
      if (el.dataset.armed) {
        try {
          await this.roster.remove(sel.id);
          this.load();
        } catch (e) {
          this.toast((e as Error).message, "bad");
        }
        return;
      }
      el.dataset.armed = "1";
      el.textContent = `Really delete ${sel.name.split(" ")[0]}?`;
    });
    this.plate(sel);
    this.nav?.focusFirst(`.slot[data-id="${sel.id}"]`);
  }

  // ------------------------------------------------------------ create

  create(state?: {
    cls: ClassId;
    name: string;
    trait: TraitId;
    armor: ArmorChoice;
    tint: number;
    school: SpellSchool;
  }): void {
    const st = state ?? {
      cls: "barbarian" as ClassId,
      name: randomName(),
      trait: "gymRat" as TraitId,
      armor: CLASSES.barbarian.defaultArmor,
      tint: 0,
      school: "arcane" as SpellSchool,
    };
    const signedIn = this.roster.mode === "account";
    const render = () => {
      const c = CLASSES[st.cls];
      const lore = CLASS_LORE[st.cls];
      this.character({ ...baseLoadout(st.cls, st.armor, st.trait), tint: st.tint, school: st.school }, 0, "right");
      const schools = this.root.querySelector<HTMLElement>(".school-row");
      if (schools) schools.hidden = st.cls !== "sorcerer";
      const stext = this.root.querySelector<HTMLElement>(".school-text");
      if (stext) stext.textContent = SPELL_SCHOOLS[st.school].text;
      const detail = this.root.querySelector<HTMLElement>(".class-detail");
      if (detail) {
        const r = lore.ratings;
        detail.innerHTML = `
          <h3>${c.name} <small>${esc(c.tagline)}</small></h3>
          <p class="desc">${esc(lore.description)}</p>
          <div class="cols">
            <div>
              <h4>Base stats <small>With trait and armor</small></h4>
              ${baseStatsHtml(baseLoadout(st.cls, st.armor, st.trait))}
            </div>
            <div>
              <h4>Playstyle</h4>
              <div class="ratings">
                <div><span>Offense</span>${pips(r.offense)}</div>
                <div><span>Defense</span>${pips(r.defense)}</div>
                <div><span>Range</span>${pips(r.range)}</div>
                <div><span>Mobility</span>${pips(r.mobility)}</div>
                <div><span>Difficulty</span>${pips(r.difficulty)}</div>
              </div>
              <h4>${esc(lore.resource.name)}</h4>
              <p class="small">${esc(lore.resource.text)}</p>
              <ul>${lore.playstyle.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
            </div>
          </div>`;
      }
      const sel = (selector: string, attr: string, val: string) => {
        for (const b of this.root.querySelectorAll<HTMLElement>(selector))
          b.classList.toggle("selected", b.dataset[attr] === val);
      };
      sel(".class-card[data-cls]", "cls", st.cls);
      sel(".trait", "trait", st.trait);
      sel(".chip[data-armor]", "armor", st.armor);
      sel(".swatch", "tint", String(st.tint));
      sel(".school", "school", st.school);
    };
    this.mount(
      "create panel-left",
      `<section class="panel wide">
        <header><span class="step">Step 1 of 2</span><h2>Create your fighter</h2></header>
        <div class="class-row">
          ${CLASS_IDS.map(
            (id) =>
              `<button class="class-card" data-cls="${id}"><span class="cls ${id}">${CLASSES[id].name[0]}</span><b>${CLASSES[id].name}</b><small>${esc(CLASS_LORE[id].resource.name)}</small></button>`,
          ).join("")}
        </div>
        <div class="class-detail"></div>
        <div class="school-row" hidden>
          <h4>Magic school <small>Colors your spells and adds one rider, permanent</small></h4>
          <div class="chip-row">${SPELL_SCHOOL_IDS.map((s) => `<button class="chip school" data-school="${s}" style="--school:${SPELL_SCHOOLS[s].color}"><i class="dot"></i><span>${SPELL_SCHOOLS[s].name}</span></button>`).join("")}</div>
          <p class="small school-text"></p>
        </div>
        <h4>Trait <small>One perk, one flaw, permanent</small></h4>
        <div class="trait-grid">${TRAIT_IDS.map(
          (t) =>
            `<button class="trait" data-trait="${t}"><b>${TRAITS[t].name}</b><span class="good">${esc(TRAITS[t].perk)}</span><span class="bad">${esc(TRAITS[t].flaw)}</span></button>`,
        ).join("")}</div>
        <div class="cr-row">
          <div><h4>Starting armor <small>Free Iron set${signedIn ? " in your stash" : ""}</small></h4>
            <div class="chip-row">${ARMOR_CHOICES.map((a) => `<button class="chip" data-armor="${a}">${ARMOR_ICON[a]}<span>${a}</span></button>`).join("")}</div></div>
          <div><h4>Colors</h4><div class="swatches">${TINTS.map(
            (c, i) =>
              `<button class="swatch" data-tint="${i}" style="background:${c}" aria-label="Color ${i + 1}"></button>`,
          ).join("")}</div></div>
        </div>
        <label class="name-row">Name
          <span><input id="cr-name" type="text" maxlength="32" value="${esc(st.name)}" spellcheck="false" />
          <button id="cr-dice" title="Random name" aria-label="Random name">${icon("dice")}</button></span>
        </label>
        <div class="actions">
          <button id="cr-back">Back</button>
          <button id="cr-next" class="primary">Next: gear</button>
        </div>
      </section>`,
      { onBack: () => this.mainMenu() },
    );
    const pickClass = (_e: Event, el: HTMLElement) => {
      const id = el.dataset.cls as ClassId | undefined;
      if (id && id !== st.cls) {
        st.cls = id;
        st.armor = CLASSES[id].defaultArmor;
        render();
      }
    };
    this.on(".class-card[data-cls]", "click", pickClass);
    this.on(".class-card[data-cls]", "focus", pickClass);
    this.on(".trait", "click", (_e, el) => {
      st.trait = el.dataset.trait as TraitId;
      render();
    });
    this.on(".chip[data-armor]", "click", (_e, el) => {
      st.armor = el.dataset.armor as ArmorChoice;
      render();
    });
    this.on(".swatch", "click", (_e, el) => {
      st.tint = Number(el.dataset.tint);
      render();
    });
    this.on(".school", "click", (_e, el) => {
      st.school = el.dataset.school as SpellSchool;
      render();
    });
    const input = this.root.querySelector<HTMLInputElement>("#cr-name");
    input?.addEventListener("input", () => {
      st.name = input.value;
    });
    this.on("#cr-dice", "click", () => {
      st.name = randomName();
      if (input) input.value = st.name;
    });
    this.on("#cr-back", "click", () => this.mainMenu());
    this.on("#cr-next", "click", async (_e, el) => {
      const nm = st.name.trim().replace(/\s+/g, " ").slice(0, 32);
      if (!nm) {
        input?.classList.add("invalid");
        input?.focus();
        return;
      }
      (el as HTMLButtonElement).disabled = true;
      try {
        const c = await this.roster.create({
          name: nm,
          cls: st.cls,
          trait: st.trait,
          armor: st.armor,
          tint: st.tint,
          ...(st.cls === "sorcerer" ? { school: st.school } : {}),
        });
        this.gear(c, () => this.create({ ...st, name: nm }), true);
      } catch (e) {
        (el as HTMLButtonElement).disabled = false;
        this.toast((e as Error).message, "bad");
      }
    });
    render();
    this.nav?.focusFirst(`.class-card[data-cls="${st.cls}"]`);
  }

  // ------------------------------------------------------------ gear

  gear(profile: CharacterView, back: () => void, isNew = false): void {
    const gear: GearState = { armor: profile.gear.armor, sets: profile.gear.sets.map((s) => [s[0], s[1]]) };
    let slot: Slot = { kind: "hand", set: 0, hand: 1 };
    let setIndex = 0;
    let detailKey: string | null = null;
    const signedIn = this.roster.mode === "account";

    const inv = () => this.roster.inventory();
    const entry = (k: string | null) => (k ? inv().find((e) => e.key === k) : undefined);
    const twoHanded = (k: string | null) => {
      const e = entry(k);
      return !!e && e.kind === "item" && ITEMS[e.base as ItemId].twoHanded;
    };

    const equip = (key: string | null) => {
      const s = slot.kind === "hand" ? slot : { kind: "hand" as const, set: setIndex, hand: 1 as const };
      const set = [...(gear.sets[s.set] ?? [null, null])] as [string | null, string | null];
      const other: 0 | 1 = s.hand === 0 ? 1 : 0;
      if (key && twoHanded(key)) {
        set[0] = key;
        set[1] = key;
      } else {
        set[s.hand] = key;
        if (twoHanded(set[other])) set[other] = null;
      }
      gear.sets[s.set] = set;
      slot = s;
    };

    const label = (k: string | null) => {
      const e = entry(k);
      if (e?.kind !== "item") return `${art(EMPTY_HAND, "empty")}<span><b>Empty hand</b></span>`;
      return `${art(ITEM_ICON[e.base as ItemId])}<span><b>${esc(ITEMS[e.base as ItemId].name)}</b></span>${tierLabel(e.tier)}`;
    };

    const card = (e: InvEntry) =>
      e.kind === "item"
        ? itemCardHtml(e.base as ItemId, profile.cls, e.tier)
        : armorCardHtml(e.base as ArmorChoice, profile.cls, e.tier);

    const render = (focusKey?: string) => {
      const key = focusKey ?? (document.activeElement as HTMLElement | null)?.dataset.key;
      const set = gear.sets[setIndex] ?? [null, null];
      const isSel = (s: Slot) =>
        slot.kind === s.kind &&
        (s.kind === "armor" || (slot.kind === "hand" && slot.hand === s.hand && slot.set === s.set));
      const handSlot = (hand: 0 | 1) =>
        `<button class="gslot ${isSel({ kind: "hand", set: setIndex, hand }) ? "selected" : ""} ${twoHanded(set[hand]) ? "two" : ""}" data-key="slot-${hand}" data-hand="${hand}">
          <em>${hand === 0 ? "Left hand" : "Right hand"} <kbd>${prompt(this.deps.input.device, hand === 0 ? "left" : "right")}</kbd></em>${label(set[hand] ?? null)}</button>`;
      const armorSel = slot.kind === "armor";
      const items = inv().filter((e) => e.kind === "item");
      const armors = inv().filter((e) => e.kind === "armor");
      const invItems = items
        .map((e) => {
          const it = ITEMS[e.base as ItemId];
          const prof = itemProficient(profile.cls, it);
          const worn = set[0] === e.key || set[1] === e.key;
          return `<button class="inv ${worn ? "worn" : ""}" data-key="${esc(e.key)}" data-item="${esc(e.key)}">
            ${art(ITEM_ICON[e.base as ItemId])}<span><b>${esc(it.name)}</b><small>${worn ? `<em class="good">Equipped</em> · ` : ""}${it.twoHanded ? "Two-handed" : "One-handed"} · ${
              it.category === "contraption" ? "classless" : prof ? "proficient" : "<em class=bad>not proficient</em>"
            }</small></span>${tierLabel(e.tier)}</button>`;
        })
        .join("");
      const armorAvail = CLASSES[profile.cls].proficientArmor;
      const invArmor =
        `<button class="inv ${gear.armor === null ? "worn" : ""}" data-key="armor-none" data-armor="">${art(ARMOR_ICON.none)}<span><b>Birthday Suit</b><small>${gear.armor === null ? `<em class="good">Equipped</em> · ` : ""}No armor</small></span></button>` +
        armors
          .map(
            (
              e,
            ) => `<button class="inv ${gear.armor === e.key ? "worn" : ""}" data-key="${esc(e.key)}" data-armor="${esc(e.key)}">
            ${art(ARMOR_ICON[e.base as ArmorChoice])}<span><b>${cap(e.base)} armor</b><small>${gear.armor === e.key ? `<em class="good">Equipped</em> · ` : ""}${
              armorAvail.includes(e.base as ArmorChoice) ? "proficient" : "<em class=bad>not proficient</em>"
            }</small></span>${e.material === "dragonscale" ? MYTHIC_LABEL : tierLabel(e.tier)}</button>`,
          )
          .join("");
      const detailEntry = detailKey ? entry(detailKey) : undefined;
      const detail = detailEntry
        ? card(detailEntry)
        : `<div class="itemcard muted"><h3>Pick a slot, then an item</h3><p class="flavor">Any item fits in either hand, and two-handers fill both. You get four quick-swap sets (${prompt(this.deps.input.device, "swap")} in combat).${signedIn ? " Need more gear? Visit the shop." : ""}</p></div>`;
      const armorEntry = entry(gear.armor);
      const loadout = this.loadoutOf(profile, gear);

      this.mount(
        "gear",
        `<section class="panel inv-panel">
          <header>${isNew ? `<span class="step">Step 2 of 2</span>` : ""}<h2>${signedIn ? "Stash" : "Inventory"}</h2><p>${esc(profile.name)} · ${CLASSES[profile.cls].name}</p></header>
          <h4>${armorSel ? "Armor" : "Hand items"} <small>${armorSel ? "Choose one" : "Fits either hand"}</small></h4>
          <div class="inv-list">${armorSel ? invArmor : `${invItems}<button class="inv" data-key="item-none" data-item="">${art(EMPTY_HAND, "empty")}<span><b>Empty hand</b><small>Unequip this slot</small></span></button>`}</div>
          ${signedIn ? `<button id="gr-shop" class="linkish">${icon("store")}Visit the shop</button>` : ""}
          <div class="detail">${detail}</div>
        </section>
        <section class="panel equip-panel">
          <header><h2>Equipment</h2><p>Armor, then four quick-swap sets</p></header>
          <button class="gslot armor ${armorSel ? "selected" : ""}" data-key="slot-armor" data-slot="armor"><em>Armor</em>${art(ARMOR_ICON[loadout.armor])}<span><b>${
            armorEntry ? `${cap(armorEntry.base)} armor` : "Birthday Suit"
          }</b></span>${armorEntry ? (armorEntry.material === "dragonscale" ? MYTHIC_LABEL : tierLabel(armorEntry.tier)) : ""}</button>
          <div class="set-tabs">${gear.sets
            .map((s, i) => {
              const ic = (k: string | null) => {
                const e = entry(k);
                return e && e.kind === "item"
                  ? ITEM_ICON[e.base as ItemId]
                  : `<span class="dim-ico">${EMPTY_HAND}</span>`;
              };
              const icons = twoHanded(s[0]) ? ic(s[0]) : `${ic(s[0])}${ic(s[1])}`;
              return `<button class="set-tab ${i === setIndex ? "selected" : ""}" data-key="set-${i}" data-set="${i}"><span>${icons}</span><small>Set ${i + 1}</small></button>`;
            })
            .join("")}</div>
          <div class="hands">${handSlot(0)}${handSlot(1)}</div>
          <h4>Stats with this gear ${profile.trait ? `<small>${TRAITS[profile.trait].name}</small>` : ""}</h4>
          <div class="stats">${baseStatsHtml(loadout)}</div>
          <div class="actions">
            <button data-key="back" id="gr-back">Back</button>
            <button data-key="save" id="gr-save" class="primary">${isNew ? "Save and choose a mode" : "Save"}</button>
          </div>
        </section>`,
        { onBack: () => back() },
      );
      this.plate(profile);
      this.character(loadout, setIndex, "center");

      this.on(".gslot[data-hand]", "click", (_e, el) => {
        slot = { kind: "hand", set: setIndex, hand: Number(el.dataset.hand) as 0 | 1 };
        render(set[slot.hand] ?? "item-none");
      });
      this.on(".gslot[data-slot=armor]", "click", () => {
        slot = { kind: "armor" };
        render(gear.armor ?? "armor-none");
      });
      this.on(".set-tab", "click", (_e, el) => {
        setIndex = Number(el.dataset.set);
        if (slot.kind === "hand") slot = { ...slot, set: setIndex };
        render(`set-${setIndex}`);
      });
      this.on(".inv[data-item]", "click", (_e, el) => {
        equip(el.dataset.item || null);
        render(el.dataset.key);
      });
      this.on(".inv[data-armor]", "click", (_e, el) => {
        gear.armor = el.dataset.armor || null;
        render(el.dataset.key);
      });
      const hover = (_e: Event, el: HTMLElement) => {
        const k = el.dataset.item || el.dataset.armor || null;
        if (!k || k === detailKey) return;
        detailKey = k;
        const e = entry(k);
        const d = this.root.querySelector<HTMLElement>(".detail");
        if (d && e) d.innerHTML = card(e);
      };
      this.on(".inv", "focus", hover);
      this.on(".inv", "mouseenter", hover);
      this.on("#gr-back", "click", () => back());
      this.on("#gr-shop", "click", () => void this.shop(() => this.gear({ ...profile, gear }, back, isNew), profile));
      this.on("#gr-save", "click", async (_e, el) => {
        (el as HTMLButtonElement).disabled = true;
        try {
          const saved = await this.roster.saveGear(profile.id, gear);
          this.roster.touch(saved.id);
          if (isNew) this.wizard(saved);
          else back();
        } catch (e) {
          (el as HTMLButtonElement).disabled = false;
          this.toast((e as Error).message, "bad");
        }
      });
      const target = key ? this.root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) : null;
      if (target) target.focus();
      else this.nav?.focusFirst(".gslot.selected");
    };
    render("slot-1");
  }

  // ------------------------------------------------------------ shop

  async shop(back: () => void, previewAs?: CharacterView, tab: "core" | "rare" | "sell" = "core"): Promise<void> {
    const account = this.deps.account;
    if (!account.me) {
      this.mainMenu("Sign in to use the shop.");
      return;
    }
    let listing: ShopListing;
    try {
      listing = await api.shop();
    } catch (e) {
      this.mainMenu(`The shop is closed: ${(e as Error).message}`);
      return;
    }
    const who = previewAs ?? this.roster.last();
    const cls: ClassId = who?.cls ?? "barbarian";
    let current = tab;
    let quip = pick(SHOPKEEPER.greet);
    let hoverSku: string | null = null;

    const preview = (e: { kind: "item" | "armor"; base: string; tier: number } | null) => {
      const base = who ? this.loadoutOf(who) : baseLoadout(cls, CLASSES[cls].defaultArmor);
      if (!e) return this.character(base, 0, "right");
      if (e.kind === "armor")
        return this.character({ ...base, armor: e.base as ArmorWeight, armorTier: e.tier }, 0, "right");
      const id = e.base as ItemId;
      const sets = [ITEMS[id].twoHanded ? [id, id] : [base.sets[0]?.[0] ?? null, id]] as FighterLoadout["sets"];
      this.character({ ...base, sets, tiers: { ...base.tiers, [id]: e.tier } }, 0, "right");
    };

    const render = (focus?: string) => {
      const me = account.me;
      if (!me) return this.mainMenu();
      const purse = me.wallet.gold;
      const row = (e: ShopEntry) => {
        const name = e.kind === "item" ? esc(ITEMS[e.base as ItemId].name) : `${cap(e.base)} armor`;
        const glyph = e.kind === "item" ? ITEM_ICON[e.base as ItemId] : ARMOR_ICON[e.base as ArmorChoice];
        return `<button class="inv shopitem ${purse < e.price ? "cant" : ""}" data-key="${e.sku}" data-sku="${e.sku}">
          ${art(glyph)}<span><b>${name}</b><small>${tierLabelText(e.tier)} · ${e.kind === "armor" ? "armor set" : ITEMS[e.base as ItemId].category === "contraption" ? "classless" : itemProficient(cls, ITEMS[e.base as ItemId]) ? "proficient" : "<em class=bad>not proficient for you</em>"}</small></span>
          <b class="price">${gold(e.price)}</b></button>`;
      };
      // Core stock sells every item at two tiers; show one row per item with a buy button per tier, so the
      // list doesn't read as duplicates.
      const grouped = (entries: ShopEntry[]) => {
        const groups = new Map<string, ShopEntry[]>();
        for (const e of entries) {
          const k = `${e.kind}:${e.base}`;
          groups.set(k, [...(groups.get(k) ?? []), e]);
        }
        return [...groups.values()]
          .map((g) => {
            const e = g[0] as ShopEntry;
            const it = e.kind === "item" ? ITEMS[e.base as ItemId] : null;
            const name = it ? esc(it.name) : `${cap(e.base)} armor`;
            const glyph = it ? ITEM_ICON[e.base as ItemId] : ARMOR_ICON[e.base as ArmorChoice];
            const meta = !it
              ? "Armor set"
              : `${it.twoHanded ? "Two-handed" : "One-handed"} · ${it.category === "contraption" ? "classless" : itemProficient(cls, it) ? "proficient" : "<em class=bad>not proficient for you</em>"}`;
            const buys = g
              .map(
                (t) =>
                  `<button class="shopitem tierbuy ${purse < t.price ? "cant" : ""}" data-key="${t.sku}" data-sku="${t.sku}">${tierLabelText(t.tier)}<b>${gold(t.price)}</b></button>`,
              )
              .join("");
            return `<div class="inv shopgroup">${art(glyph)}<span><b>${name}</b><small>${meta}</small></span><span class="tiers">${buys}</span></div>`;
          })
          .join("");
      };
      const refresh = Math.max(0, listing.refreshAt - Date.now());
      const hrs = Math.floor(refresh / 3_600_000);
      const mins = Math.floor((refresh % 3_600_000) / 60_000);
      const stash = me.stash;
      const equipped = new Set(
        me.characters.flatMap((c) => [c.loadout.armor, ...c.loadout.sets.flat()]).filter(Boolean),
      );
      const list =
        current === "core"
          ? grouped(listing.core)
          : current === "rare"
            ? `<p class="small">Rotates in ${hrs}h ${mins}m (00:00 UTC).</p>${listing.rotation.map(row).join("")}`
            : stash.length
              ? stash
                  .map((s) => {
                    const name = s.kind === "item" ? esc(ITEMS[s.base as ItemId].name) : `${cap(s.base)} armor`;
                    const glyph = s.kind === "item" ? ITEM_ICON[s.base as ItemId] : ARMOR_ICON[s.base as ArmorChoice];
                    return `<button class="inv shopitem" data-key="sell-${s.id}" data-sell="${s.id}" data-kind="${s.kind}" data-base="${s.base}" data-tier="${s.tier}">
                      ${art(glyph)}<span><b>${name}</b><small>${tierLabelText(s.tier)} · ${equipped.has(s.id) ? "equipped on a character" : "in stash"}</small></span>
                      <b class="price">${s.sellPrice > 0 ? `+${gold(s.sellPrice)}` : "Worthless"}</b></button>`;
                  })
                  .join("")
              : `<p class="small">Your stash is empty. Impressive, in a sad way.</p>`;
      this.mount(
        "shop panel-left",
        `<section class="panel">
          <header class="with-score"><div><h2>${SHOPKEEPER.name}</h2><p>${SHOPKEEPER.title}</p></div>${score(purse, "Gold")}</header>
          <p class="quip-line">“${esc(quip)}”</p>
          <div class="tabs">
            <button class="tab ${current === "core" ? "selected" : ""}" data-key="tab-core" data-tab="core">Core stock</button>
            <button class="tab ${current === "rare" ? "selected" : ""}" data-key="tab-rare" data-tab="rare">Today's rare</button>
            <button class="tab ${current === "sell" ? "selected" : ""}" data-key="tab-sell" data-tab="sell">Sell <span class="count">${stash.length}</span></button>
          </div>
          <div class="inv-list">${list}</div>
          <div class="detail"></div>
          <div class="actions"><button id="sh-back" data-key="back">Back</button></div>
        </section>`,
        { onBack: back },
      );
      this.on(".tab", "click", (_e, el) => {
        current = el.dataset.tab as typeof current;
        render(`tab-${current}`);
      });
      const describe = (el: HTMLElement) => {
        const d = this.root.querySelector<HTMLElement>(".detail");
        if (!d) return;
        const sku = el.dataset.sku;
        const e = sku ? [...listing.core, ...listing.rotation].find((x) => x.sku === sku) : null;
        const kind = (e?.kind ?? el.dataset.kind) as "item" | "armor" | undefined;
        const base = e?.base ?? el.dataset.base;
        const tier = e?.tier ?? Number(el.dataset.tier ?? 0);
        if (!kind || !base) return;
        d.innerHTML =
          kind === "item" ? itemCardHtml(base as ItemId, cls, tier) : armorCardHtml(base as ArmorChoice, cls, tier);
        preview({ kind, base, tier });
      };
      const hover = (_e: Event, el: HTMLElement) => {
        const k = el.dataset.key ?? null;
        if (k === hoverSku) return;
        hoverSku = k;
        describe(el);
      };
      this.on(".shopitem", "focus", hover);
      this.on(".shopitem", "mouseenter", hover);
      this.on(".shopitem[data-sku]", "click", async (_e, el) => {
        try {
          const r = await api.buy(el.dataset.sku as string);
          await account.refresh();
          quip = pick(SHOPKEEPER.buy);
          this.toast(
            `Bought ${TIERS[r.item.tier]} ${r.item.kind === "item" ? ITEMS[r.item.base as ItemId].name : `${r.item.base} armor`}`,
          );
        } catch (e) {
          quip = e instanceof ApiError && e.status === 402 ? pick(SHOPKEEPER.broke) : (e as Error).message;
        }
        render(el.dataset.key);
      });
      this.on(".shopitem[data-sell]", "click", async (_e, el) => {
        if (!el.dataset.armed) {
          el.dataset.armed = "1";
          const p = el.querySelector(".price");
          if (p) p.textContent = "Sell? (again)";
          return;
        }
        try {
          const r = await api.sell(el.dataset.sell as string);
          await account.refresh();
          quip = pick(SHOPKEEPER.sell);
          this.toast(`Sold for ${r.gold} gold`);
        } catch (e) {
          quip = (e as Error).message;
        }
        render("tab-sell");
      });
      this.on("#sh-back", "click", back);
      preview(null);
      const target = focus ? this.root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focus)}"]`) : null;
      if (target) target.focus();
      else this.nav?.focusFirst(`.tab.selected`);
    };
    render();
  }

  // ------------------------------------------------------------ skills

  skills(profile: CharacterView, back: () => void, tab: "casual" | "ranked" = "casual"): void {
    const signedIn = this.roster.mode === "account";
    let current = tab;
    const saved = { casual: [...profile.skills.casual], ranked: [...profile.skills.ranked] };
    const work = { casual: [...saved.casual], ranked: [...saved.ranked] };
    let hover: string | null = null;
    const budget = () => (current === "casual" ? profile.skillPoints : RANKED_SKILL_BUDGET);
    const tree = SKILL_TREES[profile.cls];
    const render = (focus?: string) => {
      const list = work[current];
      const has = (id: string) => list.includes(id);
      this.character({ ...this.loadoutOf(profile), skills: work.casual }, 0, "right");
      const cols = tree
        .map((br, b) => {
          const nodes = br.nodes
            .map((n) => {
              const owned = has(n.id);
              const prev = n.index === 0 || has(`${profile.cls}.${b}.${n.index - 1}`);
              const lockedByLevel = n.level > profile.level && !(this.roster.mode === "guest");
              const isSaved = current === "casual" && saved.casual.includes(n.id);
              const can = !owned && prev && !lockedByLevel && list.length < budget();
              const cls = owned ? "owned" : can ? "avail" : "locked";
              return `<button class="node ${cls} ${n.keystone ? "key" : ""} ${isSaved ? "saved" : ""}" data-node="${n.id}" data-key="${n.id}">
                <b>${esc(n.name)}</b><small>${n.keystone ? "Keystone · " : ""}${lockedByLevel ? `Lv ${n.level}` : esc(n.text)}</small></button>`;
            })
            .join("");
          return `<div class="branch"><h4>${esc(br.name)}</h4>${nodes}</div>`;
        })
        .join("");
      const node = hover ? SKILL_NODES[hover] : null;
      const dirty = JSON.stringify(work[current]) !== JSON.stringify(saved[current]);
      this.mount(
        "skills panel-left",
        `<section class="panel wide">
          <header><h2>Skills</h2><p>${esc(profile.name)} · ${CLASSES[profile.cls].name}${signedIn ? "" : " · offline sandbox, 20 points"}</p></header>
          <div class="tabs">
            <button class="tab ${current === "casual" ? "selected" : ""}" data-key="tab-casual" data-tab="casual">Casual · ${work.casual.length}/${profile.skillPoints}</button>
            ${signedIn ? `<button class="tab ${current === "ranked" ? "selected" : ""}" data-key="tab-ranked" data-tab="ranked">Ranked · ${work.ranked.length}/${RANKED_SKILL_BUDGET}</button>` : ""}
          </div>
          <p class="small">${
            current === "casual"
              ? "One point per level. Spent points are permanent until you respec."
              : "Ranked gives everyone the same 20 points, spent on nodes you've unlocked by level. Re-allocate freely."
          }</p>
          <div class="tree">${cols}</div>
          <div class="detail">${node ? `<div class="itemcard"><h3>${esc(node.name)}</h3><div class="tags"><span>${esc(tree[node.branch]?.name ?? "")}</span>${node.keystone ? "<span class=good>Keystone</span>" : ""}<span>Unlocks at Lv ${node.level}</span></div><p class="flavor">${esc(node.text)}</p></div>` : ""}</div>
          <div class="actions">
            <button id="sk-back">Back</button>
            ${current === "casual" ? `<button id="sk-respec" class="danger">${signedIn ? `Respec (${profile.respecCost} gold)` : "Reset"}</button>` : `<button id="sk-clear">Clear</button>`}
            <button id="sk-save" class="primary" ${dirty ? "" : "disabled"}>Save</button>
          </div>
        </section>`,
        { onBack: back },
      );
      this.plate(profile);
      this.on(".tab", "click", (_e, el) => {
        current = el.dataset.tab as typeof current;
        render(`tab-${current}`);
      });
      this.on(".node", "mouseenter", (_e, el) => {
        hover = el.dataset.node ?? null;
        const d = this.root.querySelector<HTMLElement>(".detail");
        const n = hover ? SKILL_NODES[hover] : null;
        if (d && n)
          d.innerHTML = `<div class="itemcard"><h3>${esc(n.name)}</h3><p class="flavor">${esc(n.text)}</p><p class="note">Unlocks at Lv ${n.level}${n.keystone ? " · Keystone" : ""}</p></div>`;
      });
      this.on(".node", "click", (_e, el) => {
        const id = el.dataset.node as string;
        const n = SKILL_NODES[id];
        if (!n) return;
        const l = work[current];
        if (l.includes(id)) {
          // Remove this node and the rest of its chain — but casual can't drop already-saved nodes.
          const drop = l.filter((x) => {
            const m = SKILL_NODES[x];
            return m && m.branch === n.branch && m.index >= n.index;
          });
          if (current === "casual" && drop.some((x) => saved.casual.includes(x))) {
            this.toast("Saved skills can only be removed with a respec.", "bad");
            return;
          }
          work[current] = l.filter((x) => !drop.includes(x));
        } else if (el.classList.contains("avail")) {
          work[current] = [...l, id];
        }
        render(id);
      });
      this.on("#sk-back", "click", back);
      this.on("#sk-clear", "click", () => {
        work.ranked = [];
        render("tab-ranked");
      });
      this.on("#sk-respec", "click", async (_e, el) => {
        if (!el.dataset.armed) {
          el.dataset.armed = "1";
          el.textContent = signedIn ? `Pay ${profile.respecCost} gold to reset?` : "Reset all?";
          return;
        }
        try {
          const fresh = await this.roster.respec(profile.id);
          this.skills(fresh, back, "casual");
        } catch (e) {
          this.toast((e as Error).message, "bad");
        }
      });
      this.on("#sk-save", "click", async () => {
        try {
          const fresh = await this.roster.saveSkills(profile.id, { [current]: work[current] });
          this.toast("Skills saved");
          this.skills(fresh, back, current);
        } catch (e) {
          this.toast((e as Error).message, "bad");
        }
      });
      const t = focus ? this.root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focus)}"]`) : null;
      if (t) t.focus();
      else this.nav?.focusFirst(".node.avail, .node.owned");
    };
    render();
  }

  // ------------------------------------------------------------ blacksmith

  async blacksmith(back: () => void): Promise<void> {
    const account = this.deps.account;
    if (!account.me) {
      this.mainMenu("Sign in to use the blacksmith.");
      return;
    }
    let info: Awaited<ReturnType<typeof api.blacksmith>>;
    try {
      info = await api.blacksmith();
    } catch (e) {
      this.mainMenu(`The forge is cold: ${(e as Error).message}`);
      return;
    }
    const who = this.roster.last();
    let weight: ArmorWeight = "light";
    let quip = pick(SMITH.greet);
    const render = () => {
      const me = account.me;
      if (!me) return this.mainMenu();
      const mats = me.wallet.materials;
      const r = info.recipes[0];
      const scales = mats.dragonscale ?? 0;
      const canCraft = !!r && scales >= r.cost.dragonscale && me.wallet.gold >= r.cost.gold;
      const base = who ? this.loadoutOf(who) : baseLoadout("barbarian", "light");
      this.character({ ...base, armor: weight, armorTier: 3, armorMythic: "dragonscale" }, 0, "right");
      this.mount(
        "blacksmith shop panel-left",
        `<section class="panel">
          <header class="with-score"><div><h2>${esc(info.name)}</h2><p>${esc(info.title)}</p></div>${score(me.wallet.gold, "Gold")}</header>
          <p class="quip-line">“${esc(quip)}”</p>
          <h4>Materials</h4>
          <div class="mats">${["dragonscale", "ruby", "sapphire", "onyx"]
            .map((m) => score(mats[m] ?? 0, m === "dragonscale" ? "Dragonscale" : cap(m), `mat ${m}`))
            .join("")}</div>
          ${
            r
              ? `<h4>Recipe: ${esc(r.name)} armor</h4>
          <div class="itemcard"><header>${art(icon("hammer"), "lg")}<h3>${esc(r.name)} armor</h3></header>
            <div class="tags">${MYTHIC_LABEL}<span>Mythic</span><span>3 gem sockets</span></div>
            <p class="flavor">Scales from a dragon you personally inconvenienced. Halves your armor weight's speed and stamina penalties.</p>
            <table><tr><th>Cost</th><td>${r.cost.dragonscale} Dragonscale + ${r.cost.gold} gold</td></tr>
            <tr><th>Set bonus</th><td>${esc(r.bonus)}</td></tr></table></div>
          <h4>Weight</h4>
          <div class="chip-row">${(["light", "medium", "heavy"] as const)
            .map(
              (w) =>
                `<button class="chip ${w === weight ? "selected" : ""}" data-w="${w}">${ARMOR_ICON[w]}<span>${w}</span></button>`,
            )
            .join("")}</div>
          <div class="detail">${armorCardHtml(weight, who?.cls ?? "barbarian", 3)}</div>`
              : ""
          }
          <div class="actions"><button id="bs-back">Back</button><button id="bs-craft" class="primary" ${canCraft ? "" : "disabled"}>${
            canCraft ? "Forge" : `Needs ${r?.cost.dragonscale ?? 10} Dragonscale and ${r?.cost.gold ?? 2000} gold`
          }</button></div>
        </section>`,
        { onBack: back },
      );
      this.on(".chip[data-w]", "click", (_e, el) => {
        weight = el.dataset.w as ArmorWeight;
        render();
      });
      this.on("#bs-back", "click", back);
      this.on("#bs-craft", "click", async () => {
        try {
          await api.craft("dragonscale", weight);
          await account.refresh();
          quip = pick(SMITH.done);
          this.toast(`Forged Dragonscale ${weight} armor — it's in your stash`);
        } catch (e) {
          quip = (e as Error).message;
        }
        render();
      });
      this.nav?.focusFirst(".chip.selected");
    };
    render();
  }

  // ------------------------------------------------------------ mode wizard

  wizard(profile: CharacterView, step: 1 | 2 | 3 | 4 = 1, state?: Partial<WizardState>): void {
    this.roster.touch(profile.id);
    const st: WizardState = {
      mode: "duel",
      opponent: profile.cls === "barbarian" ? "sorcerer" : "barbarian",
      foeArmor: "light",
      ai: "sparring",
      room: randomRoom(),
      startWave: 1,
      ranked: false,
      ...state,
    };
    const signedIn = this.roster.mode === "account";
    const me = this.loadoutOf(profile);
    const foe = (): FighterLoadout => ({ ...baseLoadout(st.opponent, st.foeArmor), tint: profile.tint === 1 ? 0 : 1 });
    const preview = (mode: ModeId) => {
      if (mode === "duel") this.demo(`duel:${st.opponent}:${st.foeArmor}:${st.ai}`, me, foe(), "sparring", st.ai);
      else if (mode === "training") this.demo(`train:${st.opponent}`, me, foe(), "brawler", "dummy");
      else if (mode === "horde")
        this.demo(
          "horde",
          me,
          { cls: "barbarian", armor: "none", sets: [[null, "goblinClub"]], enemy: "goblinBrute" },
          "brawler",
          "sparring",
        );
      else if (mode === "room" || mode === "quick")
        this.demo("online", me, { ...foe(), cls: profile.cls }, "brawler", "brawler");
    };
    const skipSetup = (id: ModeId) =>
      (id === "quick" && !signedIn) || (id === "horde" && !this.deps.account.config.devLogin);
    const stepsFor = (m: ModeId) =>
      m === "duel" ? ["Mode", "Setup", "Difficulty", "Ready"] : ["Mode", "Setup", "Ready"];
    const stepperInner = (m: ModeId, cur: number) =>
      stepsFor(m)
        .map(
          (s, i) =>
            `<li class="${i + 1 === cur ? "on" : i + 1 < cur ? "done" : ""}"><b>${i + 1 < cur ? icon("check") : i + 1}</b>${s}</li>`,
        )
        .join("");
    const stepper = `<ol class="stepper">${stepperInner(st.mode, step)}</ol>`;
    const go = (next: 1 | 2 | 3 | 4, patch: Partial<WizardState> = {}) =>
      this.wizard(profile, next, { ...st, ...patch });
    const back = () => {
      if (step === 1) this.mainMenu();
      else if (step === 4) go(3);
      else if (step === 3 && st.mode !== "duel" && skipSetup(st.mode)) go(1);
      else go((step - 1) as 1 | 2);
    };

    if (step === 1) {
      this.mount(
        "wizard",
        `<section class="panel wizard-panel">
          <header>${stepper}<h2>Choose a mode</h2><p>Fighting as <b>${esc(profile.name)}</b> · ${CLASSES[profile.cls].name}${signedIn ? ` · Lv ${profile.level}` : ""} · <a href="#" id="wz-gear">change gear</a> · <a href="#" id="wz-skills">skills</a></p></header>
          <div class="modes">${MODES.map(
            (
              m,
            ) => `<button class="mode ${m.id === st.mode ? "selected" : ""} ${m.locked ? "locked" : ""}" data-mode="${m.id}" ${m.locked ? "aria-disabled=true" : ""}>
              <b>${m.title}</b><small>${m.tag}</small>${m.locked ? `<span class="lock">${m.locked}</span>` : ""}</button>`,
          ).join("")}</div>
          <div class="mode-detail"></div>
          <div class="actions"><button id="wz-back">Back</button><button id="wz-next" class="primary">Next</button></div>
        </section>`,
        { onBack: back },
      );
      let focused: ModeId = st.mode;
      const show = (id: ModeId) => {
        focused = id;
        const m = MODES.find((x) => x.id === id);
        const stepList = this.root.querySelector<HTMLElement>(".stepper");
        if (stepList) stepList.innerHTML = stepperInner(id, 1);
        const d = this.root.querySelector<HTMLElement>(".mode-detail");
        const online = id === "room" || id === "quick";
        if (m && d)
          d.innerHTML = `<h3>${m.title}</h3><p>${esc(m.text)}</p><ul>${m.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>${
            m.locked ? `<p class="msg">Not playable yet. The horde is still doing its warm-up stretches.</p>` : ""
          }${online && !signedIn ? `<p class="small dim">Playing as a guest: you can fight, but nothing is earned. Sign in from the main menu to get paid.</p>` : ""}`;
        for (const b of this.root.querySelectorAll<HTMLElement>(".mode"))
          b.classList.toggle("selected", b.dataset.mode === id);
        const next = this.root.querySelector<HTMLButtonElement>("#wz-next");
        if (next) next.disabled = !!m?.locked;
        preview(id);
      };
      const choose = (id: ModeId) => {
        if (id === "horde") this.deps.session.preloadHorde();
        go(skipSetup(id) ? 3 : 2, { mode: id });
      };
      this.on(".mode", "focus", (_e, el) => show(el.dataset.mode as ModeId));
      this.on(".mode", "mouseenter", (_e, el) => show(el.dataset.mode as ModeId));
      this.on(".mode", "click", (_e, el) => choose(el.dataset.mode as ModeId));
      this.on("#wz-next", "click", () => choose(focused));
      this.on("#wz-back", "click", back);
      this.on("#wz-skills", "click", (e) => {
        e.preventDefault();
        this.skills(profile, () => {
          const fresh = this.roster.list().find((c) => c.id === profile.id) ?? profile;
          this.wizard(fresh, 1, st);
        });
      });
      this.on("#wz-gear", "click", (e) => {
        e.preventDefault();
        this.gear(profile, () => {
          const fresh = this.roster.list().find((c) => c.id === profile.id) ?? profile;
          this.wizard(fresh, 1, st);
        });
      });
      show(st.mode);
      this.nav?.focusFirst(`.mode[data-mode="${st.mode}"]`);
      return;
    }

    if (step === 2) {
      preview(st.mode);
      let body = "";
      if (st.mode === "duel" || st.mode === "training") {
        body = `<h4>Opponent</h4><div class="opp-row">${CLASS_IDS.map(
          (c) =>
            `<button class="opp ${c === st.opponent ? "selected" : ""}" data-opp="${c}"><span class="cls ${c}">${CLASSES[c].name[0]}</span><b>${CLASSES[c].name}</b><small>${esc(CLASSES[c].tagline)}</small></button>`,
        ).join("")}</div>`;
        if (st.mode === "duel") {
          body += `<h4>Opponent armor</h4><div class="chip-row">${ARMOR_CHOICES.map(
            (a) =>
              `<button class="chip ${a === st.foeArmor ? "selected" : ""}" data-armor="${a}">${ARMOR_ICON[a]}<span>${a}</span></button>`,
          ).join("")}</div>`;
        }
      } else if (st.mode === "quick") {
        const r = this.deps.account.me?.rating;
        body = `<h4>Queue</h4><div class="diff-row">
          <button class="diff q ${!st.ranked ? "selected" : ""}" data-q="casual"><b>Casual</b><small>Gear counts fully. Matched by Gear Score (${profile.gearScore ?? "?"}) and region.</small></button>
          <button class="diff q ${st.ranked ? "selected" : ""}" data-q="ranked"><b>Ranked</b><small>Steel-normalized gear, your 20-point ranked skills. Rating ${r?.rating ?? 1500} (Glicko-2).</small></button>
        </div>`;
      } else if (st.mode === "horde") {
        body = `<h4>Start at wave <small>Dev only, the server ignores this elsewhere</small></h4>
          <div class="room-row"><input id="wz-wave" type="text" inputmode="numeric" maxlength="3" value="${st.startWave}" /></div>
          <p class="small">Wave 5: Giant Skeleton · 10: Goblin King · 15: Bone Sorcerer · 20: the Dragon (drops Dragonscale).</p>`;
      } else if (st.mode === "room") {
        body = `<h4>Room code</h4><p class="small">Both players type the same code. Share it however you like — shouting works.</p>
          <div class="room-row"><input id="wz-room" type="text" maxlength="40" value="${esc(st.room)}" spellcheck="false" /><button id="wz-reroll" title="New code" aria-label="New code">${icon("dice")}</button></div>`;
      }
      this.mount(
        "wizard",
        `<section class="panel wizard-panel">
          <header>${stepper}<h2>${MODES.find((m) => m.id === st.mode)?.title ?? ""}</h2><p>Setup</p></header>
          <div class="setup">${body}</div>
          <div class="actions"><button id="wz-back">Back</button><button id="wz-next" class="primary">Next</button></div>
        </section>`,
        { onBack: back },
      );
      const sync = () => {
        for (const b of this.root.querySelectorAll<HTMLElement>(".opp"))
          b.classList.toggle("selected", b.dataset.opp === st.opponent);
        for (const b of this.root.querySelectorAll<HTMLElement>(".chip"))
          b.classList.toggle("selected", b.dataset.armor === st.foeArmor);
        preview(st.mode);
      };
      this.on(".opp", "click", (_e, el) => {
        st.opponent = el.dataset.opp as ClassId;
        st.foeArmor = CLASSES[st.opponent].defaultArmor;
        sync();
      });
      this.on(".chip", "click", (_e, el) => {
        st.foeArmor = el.dataset.armor as ArmorChoice;
        sync();
      });
      this.on(".diff.q", "click", (_e, el) => {
        st.ranked = el.dataset.q === "ranked";
        for (const x of this.root.querySelectorAll<HTMLElement>(".diff.q")) x.classList.toggle("selected", x === el);
      });
      const waveInput = this.root.querySelector<HTMLInputElement>("#wz-wave");
      waveInput?.addEventListener("input", () => {
        st.startWave = Math.max(1, Math.min(200, Number(waveInput.value.replace(/\D/g, "")) || 1));
      });
      const room = this.root.querySelector<HTMLInputElement>("#wz-room");
      room?.addEventListener("input", () => {
        st.room = room.value.replace(/[^a-zA-Z0-9_-]/g, "");
      });
      this.on("#wz-reroll", "click", () => {
        st.room = randomRoom();
        if (room) room.value = st.room;
      });
      this.on("#wz-back", "click", back);
      this.on("#wz-next", "click", () => {
        if (st.mode === "room" && !st.room) {
          room?.classList.add("invalid");
          return;
        }
        go(3);
      });
      this.nav?.focusFirst(".setup .selected, .setup input, #wz-next");
      return;
    }

    if (step === 3 && st.mode === "duel") {
      preview(st.mode);
      const body = `<h4>Difficulty</h4><div class="diff-row">${AI_LEVELS.map(
        (l) =>
          `<button class="diff ${l.id === st.ai ? "selected" : ""}" data-ai="${l.id}" aria-pressed="${l.id === st.ai}"><b>${l.name}</b><small>${l.text}</small></button>`,
      ).join("")}</div>`;
      this.mount(
        "wizard",
        `<section class="panel wizard-panel">
          <header>${stepper}<h2>${MODES.find((m) => m.id === st.mode)?.title ?? ""}</h2><p>Difficulty</p></header>
          <div class="setup">${body}</div>
          <div class="actions"><button id="wz-back">Back</button><button id="wz-next" class="primary">Next</button></div>
        </section>`,
        { onBack: back },
      );
      const sync = () => {
        for (const b of this.root.querySelectorAll<HTMLElement>(".diff")) {
          const on = b.dataset.ai === st.ai;
          b.classList.toggle("selected", on);
          b.setAttribute("aria-pressed", String(on));
        }
        preview(st.mode);
      };
      this.on(".diff", "click", (_e, el) => {
        st.ai = el.dataset.ai as AiMode;
        sync();
      });
      this.on("#wz-back", "click", back);
      this.on("#wz-next", "click", () => go(4));
      this.nav?.focusFirst(".diff.selected, #wz-next");
      return;
    }

    // Final step: summary (step 4 for Duel the AI, step 3 for other modes).
    preview(st.mode);
    const set1 = me.sets[0] ?? [null, null];
    const item = (id: ItemId | null) =>
      id
        ? `<span class="inline-item">${ITEM_ICON[id]}${esc(itemName(id, me.tiers?.[id] ?? 0))}</span>`
        : `<span class="inline-item dim">${EMPTY_HAND}Empty hand</span>`;
    const vs =
      st.mode === "duel"
        ? `vs ${CLASSES[st.opponent].name} (${st.foeArmor} armor) · ${AI_LEVELS.find((l) => l.id === st.ai)?.name}`
        : st.mode === "training"
          ? `vs a ${CLASSES[st.opponent].name} training dummy`
          : st.mode === "room"
            ? `Room code <code>${esc(st.room)}</code>, waiting for whoever else types it`
            : st.mode === "horde"
              ? `The horde${st.startWave > 1 ? ` from wave ${st.startWave}` : ""}, solo, until you drop`
              : st.ranked
                ? `Ranked queue · rating ${this.deps.account.me?.rating?.rating ?? 1500} · gear normalized to Steel, ranked skills`
                : `Casual queue · Gear Score ${profile.gearScore ?? "?"}`;
    const stakes =
      st.mode === "horde"
        ? signedIn
          ? "Stakes: 10 gold + 20 XP per wave reached, plus boss drops (gems, Dragonscale). Paid by the server."
          : "Stakes: none offline. Sign in or play as a guest online to earn rewards."
        : st.mode === "room" || st.mode === "quick"
          ? signedIn
            ? "Stakes: win 50 gold + 100 XP · loss 20 gold + 40 XP · +2 per parry · +10 per flawless round"
            : "Stakes: none (guest). Sign in to earn gold and XP."
          : "Stakes: pride only (offline).";
    const d = this.deps.input.device;
    this.mount(
      "wizard",
      `<section class="panel wizard-panel">
        <header>${stepper}<h2>Ready</h2></header>
        <div class="summary">
          <div class="who"><span class="cls ${profile.cls}" style="--tint: ${TINTS[profile.tint] ?? TINTS[0]}">${CLASSES[profile.cls].name[0]}</span><div><b>${esc(profile.name)}</b><small>${CLASSES[profile.cls].name}${signedIn ? ` · Lv ${profile.level}` : ""} · ${esc(
            me.armor === "none" ? "no armor" : `${TIERS[me.armorTier ?? 0]} ${me.armor} armor`,
          )}${profile.trait ? ` · ${TRAITS[profile.trait].name}` : ""}</small></div></div>
          <p class="vs">${vs}</p>
          <table><tr><th><kbd>${prompt(d, "left")}</kbd></th><td>${item(set1[0] ?? null)}</td></tr><tr><th><kbd>${prompt(d, "right")}</kbd></th><td>${item(set1[1] ?? null)}</td></tr></table>
          <p class="small">${stakes}</p>
          <p class="small">Block early to parry (${prompt(d, "block")}), dodge with ${prompt(d, "dodge")}, lock on with ${prompt(d, "lock")}, swap sets with ${prompt(d, "swap")}, taunt with ${prompt(d, "taunt")}.</p>
        </div>
        <div class="actions"><button id="wz-back">Back</button><button id="wz-go" class="primary big-go">Fight</button></div>
      </section>`,
      { onBack: back },
    );
    this.on("#wz-back", "click", back);
    this.on("#wz-go", "click", () => {
      const setup: MatchSetup =
        st.mode === "duel"
          ? { mode: "duel", opponent: st.opponent, foeArmor: st.foeArmor, ai: st.ai }
          : st.mode === "training"
            ? { mode: "training", opponent: st.opponent }
            : st.mode === "room"
              ? { mode: "room", room: st.room }
              : st.mode === "horde"
                ? { mode: "horde", startWave: st.startWave }
                : { mode: "quick", ranked: st.ranked };
      this.hide();
      this.deps.play(profile, setup);
    });
    this.nav?.focusFirst("#wz-go");
  }
}

interface WizardState {
  mode: MatchSetup["mode"];
  opponent: ClassId;
  foeArmor: ArmorChoice;
  ai: AiMode;
  room: string;
  startWave: number;
  ranked: boolean;
}

function randomRoom(): string {
  return roomName();
}
