import {
  ARMOR_CHOICES,
  ARMOR_NAMES,
  type ArmorChoice,
  CLASS_IDS,
  CLASS_LORE,
  CLASSES,
  type ClassId,
  ITEM_IDS,
  ITEMS,
  type ItemId,
  randomName,
} from "@edgewrath/content";
import type { AiMode, FighterLoadout } from "@edgewrath/sim";
import { LocalGame } from "../../game/LocalGame.js";
import type { Session } from "../../game/Session.js";
import type { InputManager } from "../../input/InputManager.js";
import { prompt } from "../../input/prompts.js";
import {
  type CharacterProfile,
  deleteProfile,
  lastProfile,
  listProfiles,
  loadoutOf,
  MAX_SLOTS,
  newProfile,
  saveProfile,
} from "../../profile/profiles.js";
import { showDialog } from "../dialog.js";
import { FocusNav } from "../nav.js";
import {
  ARMOR_ICON,
  armorCardHtml,
  baseStatsHtml,
  esc,
  ITEM_ICON,
  itemCardHtml,
  itemProficient,
  pips,
} from "./common.js";

export type MatchSetup =
  | { mode: "duel"; opponent: ClassId; foeArmor: ArmorChoice; ai: AiMode }
  | { mode: "training"; opponent: ClassId }
  | { mode: "room"; room: string }
  | { mode: "quick" };

export interface FlowDeps {
  root: HTMLElement;
  input: InputManager;
  session: Session;
  play(profile: CharacterProfile, setup: MatchSetup): void;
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
    title: "Training Grounds",
    tag: "Offline · No timer",
    text: "A patient dummy that mostly stands there and occasionally blocks. Learn your gear, practice parries.",
    bullets: ["No round timer, no pressure", "The dummy blocks now and then", "Perfect for testing combos"],
  },
  {
    id: "room",
    title: "Online Duel",
    tag: "Online · Room code",
    text: "Share a room code with a friend and fight through the authoritative server. Same code, same arena.",
    bullets: ["Server-authoritative combat", "Prediction + interpolation netcode", "Netcode overlay with F3"],
  },
  {
    id: "quick",
    title: "Quick Match",
    tag: "Online · Matchmaker",
    text: "Toss yourself into the queue and get paired with the next brave (or bored) soul.",
    bullets: ["First-come, first-served pairing", "Room placed near both players", "Casual: gear counts fully"],
  },
  {
    id: "horde",
    title: "Horde",
    tag: "PvE · Coming in M4",
    text: "Waves of skeletons, a goblin with a crown, and eventually a dragon. Not yet. Soon. Probably.",
    bullets: ["Escalating waves, boss every 5th", "Pick 1 of 3 silly blessings", "Mythic material drops"],
    locked: "Coming soon",
  },
];

const AI_LEVELS: { id: AiMode; name: string; text: string }[] = [
  { id: "dummy", name: "Training dummy", text: "Mostly stands there. Blocks out of spite." },
  { id: "sparring", name: "Sparring partner", text: "Fights back, reacts to telegraphs sometimes." },
  { id: "brawler", name: "Brawler", text: "Aggressive and rude. Will not let you breathe." },
];

const TIPS = [
  "Tip: block right as a swing lands to parry and stagger the attacker.",
  "Tip: hold a hand button for that item's heavy (or charged) action.",
  "Tip: heavier armor means more poise — and a dodge that is mostly a shove.",
  "Tip: a Nat 20 doubles damage. A Nat 1 is purely embarrassing.",
  "Tip: Contraptions hit hard but run out of ammo. Reload is long. Plan ahead.",
  "Tip: Barbarians with no armor get unarmored defense. Commit to the bit.",
];

type Slot = { kind: "armor" } | { kind: "hand"; set: number; hand: 0 | 1 };

/** The front-end: splash → start menu → characters → gear → mode wizard → match. */
export class Flow {
  private nav: FocusNav | null = null;
  private teardown: (() => void)[] = [];
  private demoKey = "";

  constructor(private deps: FlowDeps) {}

  private get root(): HTMLElement {
    return this.deps.root;
  }

  private mount(cls: string, html: string, opts: ConstructorParameters<typeof FocusNav>[2] = {}): HTMLElement {
    this.unmount();
    this.deps.session.backdropShift = cls.startsWith("splash") ? 0 : cls.startsWith("main") ? 0.22 : 0.3;
    this.root.hidden = false;
    this.root.className = `flow ${cls}`;
    this.root.innerHTML = html;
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
    const l = (c: ClassId): FighterLoadout => ({
      cls: c,
      armor: CLASSES[c].defaultArmor,
      sets: [...CLASSES[c].defaultSets],
    });
    this.demo("attract", l("barbarian"), l("sorcerer"), "brawler", "sparring");
  }

  // ------------------------------------------------------------ splash

  splash(): void {
    this.attract();
    this.mount(
      "splash",
      `<div class="splash-inner">
        <div class="die-spin" aria-hidden="true"><svg viewBox="0 0 100 100"><polygon points="50,3 93,27 93,73 50,97 7,73 7,27"/><path d="M50 3 L27 62 L73 62 Z M7 27 L27 62 L7 73 M93 27 L73 62 L93 73 M27 62 L50 97 L73 62"/></svg><b>20</b></div>
        <h1 class="logo">Edge<span>Wrath</span></h1>
        <p class="tagline">Roll initiative. Then roll everything else.</p>
        <p class="press">Press any key or button</p>
      </div>
      <footer>Prototype · M1 + M2 · Made with open-source everything</footer>`,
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
        this.deps.input.padEdges(); // swallow the press so the menu doesn't activate it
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

  mainMenu(message?: string): void {
    this.attract();
    const last = lastProfile();
    const count = listProfiles().length;
    const tip = TIPS[Math.floor(Math.random() * TIPS.length)] ?? "";
    this.mount(
      "main",
      `<div class="main-col">
        <h1 class="logo small">Edge<span>Wrath</span></h1>
        ${message ? `<p class="msg">${esc(message)}</p>` : ""}
        <nav class="main-menu">
          ${
            last
              ? `<button id="mm-continue" class="big primary"><span>Continue</span><small>${esc(last.name)} · ${CLASSES[last.cls].name}</small></button>`
              : ""
          }
          <button id="mm-new" class="big ${last ? "" : "primary"}" ${count >= MAX_SLOTS ? "disabled" : ""}><span>New Character</span><small>${count >= MAX_SLOTS ? "All 5 slots are full" : "Create a fighter from scratch"}</small></button>
          <button id="mm-load" class="big" ${count === 0 ? "disabled" : ""}><span>Load Character</span><small>${count} / ${MAX_SLOTS} slots used</small></button>
          <button id="mm-controls" class="big"><span>Controls</span><small>Mouse/keyboard & gamepad</small></button>
        </nav>
      </div>
      <p class="tip">${esc(tip)}</p>`,
    );
    this.on("#mm-continue", "click", () => last && this.wizard(last));
    this.on("#mm-new", "click", () => this.create());
    this.on("#mm-load", "click", () => this.load());
    this.on("#mm-controls", "click", () => this.controls());
    this.nav?.focusFirst("button:not([disabled])");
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
      ["Pause", prompt(d, "pause")],
    ];
    this.unmount();
    showDialog(
      this.root,
      this.deps.input,
      "Controls",
      `<table class="controls">${rows.map(([a, k]) => `<tr><td>${a}</td><td><kbd>${k}</kbd></td></tr>`).join("")}</table>
       <span class="hint">Showing ${d === "kbm" ? "mouse & keyboard" : d === "xbox" ? "Xbox" : "PlayStation"} prompts — they follow whatever you touched last.</span>`,
      [{ label: "Back", action: () => this.mainMenu() }],
    );
  }

  // ------------------------------------------------------------ load

  load(selectedId?: string): void {
    const list = listProfiles();
    if (list.length === 0) {
      this.mainMenu();
      return;
    }
    const sel = list.find((p) => p.id === selectedId) ?? list[0];
    if (!sel) return;
    this.character(loadoutOf(sel), 0, "right");
    const slots = Array.from({ length: MAX_SLOTS }, (_, i) => list[i] ?? null);
    const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    this.mount(
      "load panel-left",
      `<section class="panel">
        <header><h2>Load Character</h2><p>${list.length} of ${MAX_SLOTS} slots</p></header>
        <div class="slots">
          ${slots
            .map((p, i) =>
              p
                ? `<button class="slot ${p.id === sel.id ? "selected" : ""}" data-id="${p.id}">
                    <span class="cls ${p.cls}">${CLASSES[p.cls].name[0]}</span>
                    <span class="who"><b>${esc(p.name)}</b><small>${CLASSES[p.cls].name} · ${p.wins}W ${p.losses}L · ${date(p.lastPlayed)}</small></span>
                  </button>`
                : `<button class="slot empty" data-new="${i}"><span class="cls">+</span><span class="who"><b>Empty slot</b><small>Create a new character</small></span></button>`,
            )
            .join("")}
        </div>
        <div class="actions">
          <button id="ld-play" class="primary">Play as ${esc(sel.name.split(" ")[0] ?? sel.name)}</button>
          <button id="ld-gear">Gear</button>
          <button id="ld-delete" class="danger">Delete</button>
          <button id="ld-back">Back</button>
        </div>
      </section>`,
      { onBack: () => this.mainMenu() },
    );
    this.on(".slot[data-id]", "click", (_e, el) => this.load(el.dataset.id));
    this.on(".slot[data-id]", "focus", (_e, el) => {
      const p = list.find((x) => x.id === el.dataset.id);
      if (p) this.character(loadoutOf(p), 0, "right");
    });
    this.on(".slot[data-new]", "click", () => this.create());
    this.on("#ld-play", "click", () => this.wizard(sel));
    this.on("#ld-gear", "click", () => this.gear(sel, () => this.load(sel.id)));
    this.on("#ld-back", "click", () => this.mainMenu());
    this.on("#ld-delete", "click", (_e, el) => {
      if (el.dataset.armed) {
        deleteProfile(sel.id);
        this.load();
        return;
      }
      el.dataset.armed = "1";
      el.textContent = `Really delete ${sel.name.split(" ")[0]}?`;
    });
    this.nav?.focusFirst(`.slot[data-id="${sel.id}"]`);
  }

  // ------------------------------------------------------------ create

  create(cls: ClassId = "barbarian", name = randomName()): void {
    let current: ClassId = cls;
    let currentName = name;
    const locked = [
      { name: "Bard", text: "Inspiration on the beat" },
      { name: "Paladin", text: "Smites and self-heals" },
      { name: "Rogue", text: "Sneak attacks & smoke" },
    ];
    const render = () => {
      const c = CLASSES[current];
      const lore = CLASS_LORE[current];
      this.character({ cls: current, armor: c.defaultArmor, sets: [...c.defaultSets] }, 0, "right");
      const detail = this.root.querySelector<HTMLElement>(".class-detail");
      if (!detail) return;
      const r = lore.ratings;
      detail.innerHTML = `
        <h3>${c.name} <small>${esc(c.tagline)}</small></h3>
        <p class="desc">${esc(lore.description)}</p>
        <div class="cols">
          <div>
            <h4>Base stats <small>(starter armor: ${c.defaultArmor === "none" ? "none" : c.defaultArmor})</small></h4>
            ${baseStatsHtml(current, c.defaultArmor)}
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
      for (const b of this.root.querySelectorAll<HTMLElement>(".class-card[data-cls]"))
        b.classList.toggle("selected", b.dataset.cls === current);
    };
    this.mount(
      "create panel-left",
      `<section class="panel wide">
        <header><span class="step">Step 1 of 2</span><h2>Create Your Fighter</h2></header>
        <div class="class-row">
          ${CLASS_IDS.map(
            (id) =>
              `<button class="class-card" data-cls="${id}"><span class="cls ${id}">${CLASSES[id].name[0]}</span><b>${CLASSES[id].name}</b><small>${esc(CLASS_LORE[id].resource.name)}</small></button>`,
          ).join("")}
          ${locked
            .map(
              (l) =>
                `<button class="class-card locked" disabled><span class="cls">?</span><b>${l.name}</b><small>${l.text} · M5</small></button>`,
            )
            .join("")}
        </div>
        <div class="class-detail"></div>
        <label class="name-row">Name
          <span><input id="cr-name" type="text" maxlength="32" value="${esc(currentName)}" spellcheck="false" />
          <button id="cr-dice" title="Random name" aria-label="Random name">🎲</button></span>
        </label>
        <div class="actions">
          <button id="cr-back">Back</button>
          <button id="cr-next" class="primary">Next: Gear Up →</button>
        </div>
      </section>`,
      { onBack: () => this.mainMenu() },
    );
    const pick = (_e: Event, el: HTMLElement) => {
      const id = el.dataset.cls as ClassId | undefined;
      if (id && id !== current) {
        current = id;
        render();
      }
    };
    this.on(".class-card[data-cls]", "click", pick);
    this.on(".class-card[data-cls]", "focus", pick);
    this.on(".class-card[data-cls]", "mouseenter", pick);
    const input = this.root.querySelector<HTMLInputElement>("#cr-name");
    input?.addEventListener("input", () => {
      currentName = input.value;
    });
    this.on("#cr-dice", "click", () => {
      currentName = randomName();
      if (input) input.value = currentName;
    });
    this.on("#cr-back", "click", () => this.mainMenu());
    this.on("#cr-next", "click", () => {
      const nm = currentName.trim().replace(/\s+/g, " ").slice(0, 32);
      if (!nm) {
        input?.classList.add("invalid");
        input?.focus();
        return;
      }
      const p = newProfile(current, nm);
      saveProfile(p);
      this.gear(p, () => this.create(current, nm), true);
    });
    render();
    this.nav?.focusFirst(`.class-card[data-cls="${current}"]`);
  }

  // ------------------------------------------------------------ gear

  gear(profile: CharacterProfile, back: () => void, isNew = false): void {
    const p: CharacterProfile = { ...profile, sets: profile.sets.map((s) => [s[0], s[1]] as const) };
    let slot: Slot = { kind: "hand", set: 0, hand: 1 };
    let setIndex = 0;
    let detailFor: { kind: "item"; id: ItemId } | { kind: "armor"; id: ArmorChoice } | null = null;

    const equip = (id: ItemId | null) => {
      const s = slot.kind === "hand" ? slot : { kind: "hand" as const, set: setIndex, hand: 1 as const };
      const set = [...(p.sets[s.set] ?? [null, null])] as [ItemId | null, ItemId | null];
      const item = id ? ITEMS[id] : null;
      const other: 0 | 1 = s.hand === 0 ? 1 : 0;
      if (item?.twoHanded) {
        set[0] = id;
        set[1] = id;
      } else {
        set[s.hand] = id;
        const o = set[other];
        if (o && ITEMS[o].twoHanded) set[other] = null; // a 1H item displaces a two-hander
      }
      p.sets[s.set] = set;
      slot = s;
    };

    const label = (id: ItemId | null) =>
      id ? `<i>${ITEM_ICON[id]}</i><span>${esc(ITEMS[id].name)}</span>` : `<i>✋</i><span>Empty hand</span>`;

    const render = (focusKey?: string) => {
      const key = focusKey ?? (document.activeElement as HTMLElement | null)?.dataset.key;
      const set = p.sets[setIndex] ?? [null, null];
      const isSel = (s: Slot) =>
        slot.kind === s.kind &&
        (s.kind === "armor" || (slot.kind === "hand" && slot.hand === s.hand && slot.set === s.set));
      const handSlot = (hand: 0 | 1) => {
        const id = set[hand];
        const two = id && ITEMS[id].twoHanded;
        return `<button class="gslot ${isSel({ kind: "hand", set: setIndex, hand }) ? "selected" : ""} ${two ? "two" : ""}" data-key="slot-${hand}" data-hand="${hand}">
          <em>${hand === 0 ? "Left hand" : "Right hand"} · ${prompt(this.deps.input.device, hand === 0 ? "left" : "right")}</em>${label(id)}</button>`;
      };
      const armorSel = slot.kind === "armor";
      const invItems = ITEM_IDS.map((id) => {
        const prof = itemProficient(p.cls, ITEMS[id]);
        const worn = set[0] === id || set[1] === id;
        return `<button class="inv ${worn ? "worn" : ""}" data-key="item-${id}" data-item="${id}">
          <i>${ITEM_ICON[id]}</i><span>${esc(ITEMS[id].name)}<small>${ITEMS[id].twoHanded ? "Two-handed" : "One-handed"} · ${
            ITEMS[id].category === "contraption"
              ? "classless"
              : prof
                ? "proficient"
                : "<em class=bad>not proficient</em>"
          }</small></span></button>`;
      }).join("");
      const invArmor = ARMOR_CHOICES.map(
        (a) => `<button class="inv ${p.armor === a ? "worn" : ""}" data-key="armor-${a}" data-armor="${a}">
          <i>${ARMOR_ICON[a]}</i><span>${esc(ARMOR_NAMES[a])}<small>${a === "none" ? "No armor" : `${a} armor`}${
            CLASSES[p.cls].proficientArmor.includes(a) ? "" : " · <em class=bad>not proficient</em>"
          }</small></span></button>`,
      ).join("");
      const detail =
        detailFor?.kind === "item"
          ? itemCardHtml(detailFor.id, p.cls)
          : detailFor?.kind === "armor"
            ? armorCardHtml(detailFor.id, p.cls)
            : `<div class="itemcard muted"><h3>Pick a slot, then an item</h3><p class="flavor">Any item fits in either hand. Two-handers fill both. You get four quick-swap sets (${prompt(this.deps.input.device, "swap")} in combat).</p></div>`;

      this.mount(
        "gear",
        `<section class="panel inv-panel">
          <header>${isNew ? `<span class="step">Step 2 of 2</span>` : ""}<h2>Inventory</h2><p>${esc(p.name)} · ${CLASSES[p.cls].name}</p></header>
          <h4>${armorSel ? "Armor — choose one" : "Hand items"}</h4>
          <div class="inv-list">${armorSel ? invArmor : `${invItems}<button class="inv" data-key="item-none" data-item=""><i>✋</i><span>Empty hand<small>Unequip this slot</small></span></button>`}</div>
          <div class="detail">${detail}</div>
        </section>
        <section class="panel equip-panel">
          <header><h2>Equipment</h2></header>
          <button class="gslot armor ${armorSel ? "selected" : ""}" data-key="slot-armor" data-slot="armor"><em>Armor</em><i>${ARMOR_ICON[p.armor]}</i><span>${esc(ARMOR_NAMES[p.armor])}</span></button>
          <div class="set-tabs">${p.sets
            .map(
              (
                s,
                i,
              ) => `<button class="set-tab ${i === setIndex ? "selected" : ""}" data-key="set-${i}" data-set="${i}">
                <b>${i + 1}</b><span>${s[0] ? ITEM_ICON[s[0]] : "✋"}${s[1] && !(s[0] && ITEMS[s[0]].twoHanded) ? ITEM_ICON[s[1]] : s[0] && ITEMS[s[0]].twoHanded ? "" : "✋"}</span></button>`,
            )
            .join("")}</div>
          <div class="hands">${handSlot(0)}${handSlot(1)}</div>
          <h4>Stats with this armor</h4>
          <div class="stats">${baseStatsHtml(p.cls, p.armor)}</div>
          <div class="actions">
            <button data-key="back" id="gr-back">Back</button>
            <button data-key="save" id="gr-save" class="primary">${isNew ? "Save & Choose Mode →" : "Save"}</button>
          </div>
        </section>`,
        { onBack: () => back() },
      );
      this.character(loadoutOf(p), setIndex, "center");

      this.on(".gslot[data-hand]", "click", (_e, el) => {
        slot = { kind: "hand", set: setIndex, hand: Number(el.dataset.hand) as 0 | 1 };
        render(`item-${set[slot.hand] ?? "none"}`);
      });
      this.on(".gslot[data-slot=armor]", "click", () => {
        slot = { kind: "armor" };
        render(`armor-${p.armor}`);
      });
      this.on(".set-tab", "click", (_e, el) => {
        setIndex = Number(el.dataset.set);
        if (slot.kind === "hand") slot = { ...slot, set: setIndex };
        render(`set-${setIndex}`);
      });
      this.on(".inv[data-item]", "click", (_e, el) => {
        const id = (el.dataset.item || null) as ItemId | null;
        equip(id);
        render(el.dataset.key);
      });
      this.on(".inv[data-armor]", "click", (_e, el) => {
        p.armor = el.dataset.armor as ArmorChoice;
        render(el.dataset.key);
      });
      const hover = (_e: Event, el: HTMLElement) => {
        const next = el.dataset.item
          ? ({ kind: "item", id: el.dataset.item as ItemId } as const)
          : el.dataset.armor
            ? ({ kind: "armor", id: el.dataset.armor as ArmorChoice } as const)
            : null;
        if (!next || (detailFor && detailFor.kind === next.kind && detailFor.id === next.id)) return;
        detailFor = next;
        const d = this.root.querySelector<HTMLElement>(".detail");
        if (d) d.innerHTML = next.kind === "item" ? itemCardHtml(next.id, p.cls) : armorCardHtml(next.id, p.cls);
      };
      this.on(".inv", "focus", hover);
      this.on(".inv", "mouseenter", hover);
      this.on("#gr-back", "click", () => back());
      this.on("#gr-save", "click", () => {
        p.lastPlayed = Date.now();
        saveProfile(p);
        if (isNew) this.wizard(p);
        else back();
      });
      const target = key ? this.root.querySelector<HTMLElement>(`[data-key="${key}"]`) : null;
      if (target) target.focus();
      else this.nav?.focusFirst(".gslot.selected");
    };
    render("slot-1");
  }

  // ------------------------------------------------------------ mode wizard

  wizard(profile: CharacterProfile, step: 1 | 2 | 3 = 1, state?: Partial<WizardState>): void {
    profile.lastPlayed = Date.now();
    saveProfile(profile);
    const st: WizardState = {
      mode: "duel",
      opponent: profile.cls === "barbarian" ? "sorcerer" : "barbarian",
      foeArmor: "light",
      ai: "sparring",
      room: randomRoom(),
      ...state,
    };
    const me = loadoutOf(profile);
    const foe = (): FighterLoadout => ({
      cls: st.opponent,
      armor: st.foeArmor,
      sets: [...CLASSES[st.opponent].defaultSets],
    });
    const preview = (mode: ModeId) => {
      if (mode === "duel") this.demo(`duel:${st.opponent}:${st.foeArmor}:${st.ai}`, me, foe(), "sparring", st.ai);
      else if (mode === "training") this.demo(`train:${st.opponent}`, me, foe(), "brawler", "dummy");
      else if (mode === "room" || mode === "quick")
        this.demo(
          "online",
          me,
          { ...foe(), cls: profile.cls === "barbarian" ? "barbarian" : "sorcerer" },
          "brawler",
          "brawler",
        );
    };
    const steps = ["Mode", "Setup", "Ready"];
    const stepper = `<ol class="stepper">${steps.map((s, i) => `<li class="${i + 1 === step ? "on" : i + 1 < step ? "done" : ""}">${i + 1}. ${s}</li>`).join("")}</ol>`;
    const go = (next: 1 | 2 | 3, patch: Partial<WizardState> = {}) => this.wizard(profile, next, { ...st, ...patch });
    const back = () => (step === 1 ? this.mainMenu() : go((step - 1) as 1 | 2));

    if (step === 1) {
      this.mount(
        "wizard",
        `<section class="panel wizard-panel">
          <header>${stepper}<h2>Choose a Game Mode</h2><p>Fighting as <b>${esc(profile.name)}</b> · ${CLASSES[profile.cls].name} · <a href="#" id="wz-gear">change gear</a></p></header>
          <div class="modes">${MODES.map(
            (
              m,
            ) => `<button class="mode ${m.id === st.mode ? "selected" : ""} ${m.locked ? "locked" : ""}" data-mode="${m.id}" ${m.locked ? "aria-disabled=true" : ""}>
              <b>${m.title}</b><small>${m.tag}</small>${m.locked ? `<span class="lock">${m.locked}</span>` : ""}</button>`,
          ).join("")}</div>
          <div class="mode-detail"></div>
          <div class="actions"><button id="wz-back">Back</button><button id="wz-next" class="primary">Next →</button></div>
        </section>`,
        { onBack: back },
      );
      let focused: ModeId = st.mode;
      const show = (id: ModeId) => {
        focused = id;
        const m = MODES.find((x) => x.id === id);
        const d = this.root.querySelector<HTMLElement>(".mode-detail");
        if (m && d)
          d.innerHTML = `<h3>${m.title}</h3><p>${esc(m.text)}</p><ul>${m.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>${
            m.locked ? `<p class="msg">Not playable yet — the horde is still doing its warm-up stretches.</p>` : ""
          }`;
        for (const b of this.root.querySelectorAll<HTMLElement>(".mode"))
          b.classList.toggle("selected", b.dataset.mode === id);
        const next = this.root.querySelector<HTMLButtonElement>("#wz-next");
        if (next) next.disabled = !!m?.locked;
        preview(id);
      };
      const choose = (id: ModeId) => {
        if (id === "horde") return;
        go(id === "quick" ? 3 : 2, { mode: id });
      };
      this.on(".mode", "focus", (_e, el) => show(el.dataset.mode as ModeId));
      this.on(".mode", "mouseenter", (_e, el) => show(el.dataset.mode as ModeId));
      this.on(".mode", "click", (_e, el) => choose(el.dataset.mode as ModeId));
      this.on("#wz-next", "click", () => choose(focused));
      this.on("#wz-back", "click", back);
      this.on("#wz-gear", "click", (e) => {
        e.preventDefault();
        this.gear(profile, () => this.wizard(profile, 1, st));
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
              `<button class="chip ${a === st.foeArmor ? "selected" : ""}" data-armor="${a}">${ARMOR_ICON[a]} ${a}</button>`,
          ).join("")}</div>
          <h4>Difficulty</h4><div class="diff-row">${AI_LEVELS.map(
            (l) =>
              `<button class="diff ${l.id === st.ai ? "selected" : ""}" data-ai="${l.id}"><b>${l.name}</b><small>${l.text}</small></button>`,
          ).join("")}</div>`;
        }
      } else if (st.mode === "room") {
        body = `<h4>Room code</h4><p class="small">Both players type the same code. Share it however you like — shouting works.</p>
          <div class="room-row"><input id="wz-room" type="text" maxlength="24" value="${esc(st.room)}" spellcheck="false" /><button id="wz-reroll" title="New code">🎲</button></div>`;
      }
      this.mount(
        "wizard",
        `<section class="panel wizard-panel">
          <header>${stepper}<h2>${MODES.find((m) => m.id === st.mode)?.title ?? ""} — Setup</h2></header>
          <div class="setup">${body}</div>
          <div class="actions"><button id="wz-back">Back</button><button id="wz-next" class="primary">Next →</button></div>
        </section>`,
        { onBack: back },
      );
      const sync = () => {
        for (const b of this.root.querySelectorAll<HTMLElement>(".opp"))
          b.classList.toggle("selected", b.dataset.opp === st.opponent);
        for (const b of this.root.querySelectorAll<HTMLElement>(".chip"))
          b.classList.toggle("selected", b.dataset.armor === st.foeArmor);
        for (const b of this.root.querySelectorAll<HTMLElement>(".diff"))
          b.classList.toggle("selected", b.dataset.ai === st.ai);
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
      this.on(".diff", "click", (_e, el) => {
        st.ai = el.dataset.ai as AiMode;
        sync();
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

    // Step 3: summary.
    preview(st.mode);
    const set1 = profile.sets[0] ?? [null, null];
    const item = (id: ItemId | null) => (id ? `${ITEM_ICON[id]} ${esc(ITEMS[id].name)}` : "✋ Empty hand");
    const vs =
      st.mode === "duel"
        ? `vs ${CLASSES[st.opponent].name} (${st.foeArmor} armor) · ${AI_LEVELS.find((l) => l.id === st.ai)?.name}`
        : st.mode === "training"
          ? `vs a ${CLASSES[st.opponent].name} training dummy`
          : st.mode === "room"
            ? `Room code <code>${esc(st.room)}</code> — waiting for whoever else types it`
            : "Matchmaker: first available opponent";
    const d = this.deps.input.device;
    this.mount(
      "wizard",
      `<section class="panel wizard-panel">
        <header>${stepper}<h2>Ready?</h2></header>
        <div class="summary">
          <div class="who"><span class="cls ${profile.cls}">${CLASSES[profile.cls].name[0]}</span><div><b>${esc(profile.name)}</b><small>${CLASSES[profile.cls].name} · ${esc(
            profile.armor === "none" ? "no armor" : `${profile.armor} armor`,
          )}</small></div></div>
          <p class="vs">${vs}</p>
          <table><tr><th>${prompt(d, "left")}</th><td>${item(set1[0])}</td></tr><tr><th>${prompt(d, "right")}</th><td>${item(
            set1[1],
          )}</td></tr></table>
          <p class="small">Block early to parry (${prompt(d, "block")}), dodge with ${prompt(d, "dodge")}, lock on with ${prompt(
            d,
            "lock",
          )}, swap sets with ${prompt(d, "swap")}.</p>
        </div>
        <div class="actions"><button id="wz-back">Back</button><button id="wz-go" class="primary big-go">Begin!</button></div>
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
              : { mode: "quick" };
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
}

function randomRoom(): string {
  const words = ["moist", "brave", "soggy", "loud", "tiny", "grumpy", "sneaky", "spicy"];
  const nouns = ["goblin", "lute", "teapot", "badger", "anvil", "turnip", "wizard", "mimic"];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = nouns[Math.floor(Math.random() * nouns.length)];
  return `${w}-${n}-${Math.floor(Math.random() * 90 + 10)}`;
}
