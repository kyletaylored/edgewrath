import {
  BLESSINGS,
  CLASSES,
  ENEMIES,
  INSPIRATION,
  ITEMS,
  type ItemId,
  MATCH,
  PALADIN,
  RAGE,
  ROGUE,
  SORCERY,
  TICK_DT,
} from "@edgewrath/content";
import { type Fighter, type HordeState, handItem, heldContraption, type MatchState } from "@edgewrath/sim";
import type { Device } from "../input/InputManager.js";
import { prompt } from "../input/prompts.js";
import { ITEM_ICON } from "./flow/common.js";
import { type IconName, icon } from "./icons.js";

/** One icon per blessing, shared by the picker and the active-blessing badges. */
export const BLESSING_ICON: Record<string, IconName> = {
  beeBolts: "bug",
  bigHead: "brain",
  caffeinated: "coffee",
  glassCannon: "bomb",
  vampireLite: "droplet",
  bouncyCastle: "castle",
  spicy: "flame",
  snackBreak: "cookie",
};
const CONTROLS_SEEN_KEY = "edgewrath.controlsSeen";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
}

/** Set innerHTML only when it changed (the HUD updates every frame). */
function html(e: HTMLElement, v: string): void {
  if (e.dataset.v === v) return;
  e.dataset.v = v;
  e.innerHTML = v;
}

/** A meter: label and value on a row above a slim track, never text printed inside the bar. */
class Bar {
  readonly root: HTMLDivElement;
  private track: HTMLDivElement;
  private fill: HTMLDivElement;
  private ghost: HTMLDivElement;
  private name: HTMLSpanElement;
  private value: HTMLSpanElement;
  private last = -1;
  private ghostV = 0;
  private segMax = 0;

  constructor(parent: HTMLElement, cls: string, label = "") {
    this.root = el("div", `meter ${cls}`, parent);
    const head = el("div", "meter-head", this.root);
    this.name = el("span", "meter-name", head);
    this.value = el("span", "meter-value", head);
    this.track = el("div", "track", this.root);
    this.ghost = el("div", "ghost", this.track);
    this.fill = el("div", "fill", this.track);
    this.name.textContent = label;
  }

  setName(text: string): void {
    if (this.name.textContent !== text) this.name.textContent = text;
  }

  /** Tick marks every `step` units, like hit-point boxes on a character sheet. */
  segments(max: number, step = 20): void {
    if (max === this.segMax || max <= 0) return;
    this.segMax = max;
    this.track.style.setProperty("--seg", `${(100 * step) / max}%`);
  }

  set(v: number, max: number, text?: string, dt = 0.016): void {
    const p = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
    if (Math.abs(p - this.last) > 0.001) {
      this.fill.style.width = `${p * 100}%`;
      this.last = p;
    }
    this.ghostV = p > this.ghostV ? p : Math.max(p, this.ghostV - dt * 0.4);
    this.ghost.style.width = `${this.ghostV * 100}%`;
    if (text !== undefined && this.value.textContent !== text) this.value.textContent = text;
  }
}

const ITEM_ID = new Map<unknown, ItemId>((Object.keys(ITEMS) as ItemId[]).map((k) => [ITEMS[k], k]));

const ABILITY_HINT: Record<string, string> = {
  barbarian: "Rage (when the bar is full)",
  sorcerer: "Cycle metamagic: Quicken, Twin, Empower",
  bard: "Tap: Mockery (2) · hold: Anthem (3). Hit on the beat for Inspiration",
  paladin: "Tap: arm Smite · hold: Lay on Hands (once a round)",
  rogue: "Smoke bomb. Sneak attack after a dodge, a parry or from behind",
};

export class Hud {
  private root: HTMLElement;
  private hp: Bar;
  private hpBox: HTMLDivElement;
  private hpNum: HTMLElement;
  private stamina: Bar;
  private poise: Bar;
  private resource: Bar;
  private resourceRow: HTMLDivElement;
  private pips: HTMLDivElement;
  private foeName: HTMLDivElement;
  private plateLayer: HTMLDivElement;
  private foePlate: { name: string; staff: boolean } | null = null;
  private plateEls = new Map<number, HTMLDivElement>();
  private foeHp: Bar;
  private foeResource: Bar;
  private timer: HTMLDivElement;
  private wins: [HTMLDivElement, HTMLDivElement];
  private announcer: HTMLDivElement;
  private hands: [HTMLDivElement, HTMLDivElement];
  private ammo: HTMLDivElement;
  private controls: HTMLDivElement;
  private status: HTMLDivElement;
  private reticle: HTMLDivElement;
  private crosshair: HTMLDivElement;
  private foeBox: HTMLDivElement;
  private hordeMode = false;
  private blessingBox: HTMLDivElement;
  private blessingKey = "";
  private blessed: HTMLDivElement;
  private onPick: (n: number) => void = () => {};
  private device: Device = "kbm";
  private controlsKey = "";
  private controlsChip: HTMLDivElement;
  private controlsOpen = false;
  private controlsUntil = 0;
  private announceText = "";
  private announceUntil = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = "";
    const top = el("div", "hud-top", root);
    const left = el("div", "wins", top);
    this.timer = el("div", "timer", top);
    const right = el("div", "wins", top);
    this.wins = [left, right];

    const foe = el("div", "hud-foe", root);
    this.foeBox = foe;
    this.foeName = el("div", "name", foe);
    this.foeHp = new Bar(foe, "hp bare");
    this.foeResource = new Bar(foe, "res");
    this.foeResource.root.hidden = true;

    this.announcer = el("div", "announcer", root);

    const me = el("div", "hud-me hud-plate", root);
    this.hpBox = el("div", "hp-box", me);
    this.hpNum = el("b", "", this.hpBox);
    el("small", "", this.hpBox).textContent = "HP";
    this.status = el("div", "status", me);
    const vitals = el("div", "vitals", me);
    this.hp = new Bar(vitals, "hp bare");
    this.stamina = new Bar(vitals, "stamina", "Stamina");
    this.poise = new Bar(vitals, "poise bare");
    this.resourceRow = el("div", "res-row", me);
    this.resource = new Bar(this.resourceRow, "res");
    this.pips = el("div", "pips", this.resourceRow);

    const handsRow = el("div", "hud-hands", root);
    this.hands = [el("div", "hand hud-plate", handsRow), el("div", "hand hud-plate", handsRow)];
    this.ammo = el("div", "ammo hud-plate", handsRow);

    this.controls = el("div", "hud-controls", root);
    this.controls.hidden = true;
    this.controlsChip = el("div", "controls-chip", root);
    // H toggles the full controls list; it opens by itself for a few seconds on a player's first match.
    window.addEventListener("keydown", (e) => {
      if (e.code !== "KeyH" || e.repeat || this.root.hidden) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      this.controlsOpen = !this.controlsOpen;
      this.controlsUntil = 0;
      this.syncControls();
    });
    this.plateLayer = el("div", "nameplates", root);
    this.reticle = el("div", "reticle", root);
    this.crosshair = el("div", "crosshair", root);
    this.crosshair.hidden = true;
    this.blessingBox = el("div", "blessing-pick", root);
    this.blessingBox.hidden = true;
    this.blessed = el("div", "blessed", me);
    this.reticle.hidden = true;
  }

  setVisible(v: boolean): void {
    this.root.hidden = !v;
    if (v && !localStorage.getItem(CONTROLS_SEEN_KEY)) {
      localStorage.setItem(CONTROLS_SEEN_KEY, "1");
      this.controlsUntil = performance.now() + 8000;
    }
    this.syncControls();
  }

  private syncControls(): void {
    const open = this.controlsOpen || performance.now() < this.controlsUntil;
    this.controls.hidden = !open;
    const k = this.device === "kbm" ? "<kbd>H</kbd>" : "";
    html(this.controlsChip, open ? `${k}Hide controls` : `${k}Controls`);
    this.controlsChip.hidden = this.device !== "kbm" && !open;
  }

  setDevice(d: Device): void {
    this.device = d;
    this.controlsKey = "";
  }

  announce(text: string, seconds = 1.6): void {
    this.announceText = text;
    this.announceUntil = performance.now() + seconds * 1000;
    this.announcer.textContent = text;
    this.announcer.classList.remove("pop");
    void this.announcer.offsetWidth;
    this.announcer.classList.add("pop");
  }

  /** Horde mode: wave counter, enemies left, blessing choices (null = back to duel HUD). */
  setHorde(h: HordeState | null, enemiesLeft: number, onPick: (n: number) => void): void {
    this.hordeMode = !!h;
    this.onPick = onPick;
    if (!h) {
      this.blessingBox.hidden = true;
      this.blessingKey = "";
      html(this.blessed, "");
      return;
    }
    const wave = `Wave ${h.wave}`;
    if (this.timer.textContent !== wave) this.timer.textContent = wave;
    this.timer.classList.toggle("countdown", h.phase !== "fighting");
    html(
      this.wins[0],
      h.phase === "fighting" ? `${icon("skull")}${enemiesLeft}` : h.phase === "intro" ? `${Math.ceil(h.timer)}` : "",
    );
    html(this.wins[1], h.chosen.length ? `${icon("star")}${h.chosen.length}` : "");
    // Active blessings: one badge each (repeat picks show a count), on the player's plate.
    const counts = new Map<string, number>();
    for (const b of h.chosen) counts.set(b, (counts.get(b) ?? 0) + 1);
    html(
      this.blessed,
      [...counts]
        .map(([b, n]) => {
          const d = BLESSINGS[b as keyof typeof BLESSINGS];
          return `<span class="bless" title="${d.text}">${icon(BLESSING_ICON[b] ?? "star")}${d.name}${n > 1 ? ` <i>×${n}</i>` : ""}</span>`;
        })
        .join(""),
    );

    if (h.phase === "blessing") {
      const key = `${h.wave}:${h.choices.join(",")}`;
      if (key !== this.blessingKey) {
        this.blessingKey = key;
        this.blessingBox.innerHTML = `<p class="bkicker">Wave ${h.wave} cleared</p><h3>Choose a blessing</h3><div class="cards">${h.choices
          .map(
            (b, i) =>
              `<button class="bcard" data-n="${i + 1}"><span class="bicon">${icon(BLESSING_ICON[b] ?? "star")}</span><kbd>${i + 1}</kbd><b>${BLESSINGS[b].name}</b><span class="btext">${BLESSINGS[b].text}</span></button>`,
          )
          .join("")}</div><p class="btimer"></p>`;
        for (const btn of this.blessingBox.querySelectorAll<HTMLButtonElement>(".bcard")) {
          btn.addEventListener("click", () => this.onPick(Number(btn.dataset.n)));
        }
      }
      const t = this.blessingBox.querySelector(".btimer");
      if (t) t.textContent = `Press 1–3 or the D-pad · auto-pick in ${Math.ceil(h.timer)} s`;
      this.blessingBox.hidden = false;
    } else {
      this.blessingBox.hidden = true;
    }
  }

  /** Screen-center crosshair for free aim (hidden while locked on, when the lock reticle takes over). */
  setCrosshair(visible: boolean): void {
    if (this.crosshair.hidden === !visible) return;
    this.crosshair.hidden = !visible;
  }

  /**
   * Names over fighters' heads (online opponents). Devs and admins in purple. Screen positions come from Session,
   * which projects a point above each head; null hides a plate (behind the camera).
   */
  setNameplates(plates: { id: number; x: number; y: number; name: string; staff: boolean; sub: string }[]): void {
    const seen = new Set<number>();
    for (const p of plates) {
      seen.add(p.id);
      let node = this.plateEls.get(p.id);
      if (!node) {
        node = el("div", "nameplate", this.plateLayer);
        this.plateEls.set(p.id, node);
      }
      const key = `${p.name}|${p.staff}|${p.sub}`;
      if (node.dataset.key !== key) {
        node.dataset.key = key;
        node.classList.toggle("staff", p.staff);
        node.replaceChildren();
        el("b", "", node).textContent = p.name;
        if (p.sub) el("small", "", node).textContent = p.sub;
      }
      node.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
    }
    for (const [id, node] of this.plateEls) {
      if (seen.has(id)) continue;
      node.remove();
      this.plateEls.delete(id);
    }
  }

  /** The opponent's username for the panel at the top (online duels), or null for offline and horde. */
  setFoePlate(plate: { name: string; staff: boolean } | null): void {
    this.foePlate = plate;
  }

  setReticle(pos: { x: number; y: number } | null): void {
    if (!pos) {
      this.reticle.hidden = true;
      return;
    }
    this.reticle.hidden = false;
    this.reticle.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  }

  update(
    dt: number,
    me: Fighter,
    foe: Fighter | undefined,
    match: MatchState,
    showFoeResource: boolean,
    tick = 0,
  ): void {
    this.hp.segments(me.maxHp);
    this.hp.set(me.hp, me.maxHp, undefined, dt);
    const hpText = `${Math.ceil(me.hp)}`;
    if (this.hpNum.textContent !== hpText) this.hpNum.textContent = hpText;
    this.hpBox.classList.toggle("low", me.hp <= me.maxHp * 0.25);
    this.stamina.set(me.stamina, me.maxStamina, `${Math.floor(me.stamina)}`, dt);
    this.poise.set(me.poise, me.maxPoise, undefined, dt);

    const ab = prompt(this.device, "ability");
    const res = this.resource;
    if (me.loadout.cls === "barbarian") {
      const active = me.rageActive > 0;
      const ready = me.rage >= RAGE.max && !active;
      res.root.className = `meter res rage ${ready ? "ready" : ""}`;
      res.setName("Rage");
      res.set(me.rage, RAGE.max, active ? "Raging" : ready ? `Ready · ${ab}` : `${Math.floor(me.rage)}`, dt);
      this.pips.textContent = "";
    } else if (me.loadout.cls === "bard") {
      res.root.className = "meter res bard";
      res.setName(me.anthem > 0 ? "Anthem" : "Inspiration");
      res.set(
        me.insp,
        INSPIRATION.max,
        me.anthem > 0 ? `${me.anthem.toFixed(1)} s` : `${me.insp} / ${INSPIRATION.max}`,
        dt,
      );
      // Beat pulse: lights up within ±100 ms of each 120 BPM beat (same clock as the sim).
      const beat = 60 / INSPIRATION.bpm;
      const t = (tick * TICK_DT) % beat;
      const on = Math.min(t, beat - t) <= INSPIRATION.window;
      html(this.pips, `<span class="beat ${on ? "on" : ""}"></span>Beat`);
    } else if (me.loadout.cls === "paladin") {
      const max = PALADIN.smiteCharges + 3;
      res.root.className = `meter res paladin ${me.smiteArmed ? "ready" : ""}`;
      res.setName("Smite");
      res.set(
        me.smite,
        Math.max(PALADIN.smiteCharges, Math.min(max, me.smite + (me.smiteArmed ? 1 : 0))),
        me.smiteArmed ? `Armed · ${me.smite} left` : `${me.smite} charges`,
        dt,
      );
      this.pips.textContent = me.layUsed ? "Lay on Hands used" : "";
    } else if (me.loadout.cls === "rogue") {
      const cd = me.smokeCd;
      res.root.className = `meter res rogue ${me.sneakT > 0 ? "ready" : ""}`;
      res.setName("Smoke bomb");
      res.set(ROGUE.smokeCooldown - cd, ROGUE.smokeCooldown, cd > 0 ? `${cd.toFixed(1)} s` : `Ready · ${ab}`, dt);
      this.pips.textContent = me.sneakT > 0 ? "Sneak attack ready" : "";
    } else {
      res.root.className = "meter res";
      res.setName("Sorcery");
      res.set(me.sp, SORCERY.max, `${me.sp} / ${SORCERY.max}`, dt);
      const meta = me.metamagic === "none" ? "none" : me.metamagic.charAt(0).toUpperCase() + me.metamagic.slice(1);
      this.pips.textContent = me.metamagic !== "none" ? `${meta} armed (${SORCERY.cost[me.metamagic]} SP)` : "";
    }

    const flags: string[] = [];
    if (me.stagger > 0) flags.push(`<span class="flag bad">Staggered</span>`);
    if (me.block >= 0)
      flags.push(
        me.block < 0.25 ? `<span class="flag parry">Parry window</span>` : `<span class="flag">Blocking</span>`,
      );
    if (me.dodge) flags.push(`<span class="flag">Dodge</span>`);
    if (me.lockTarget >= 0) flags.push(`<span class="flag">Locked on</span>`);
    html(this.status, flags.join(""));

    for (const h of [0, 1] as const) {
      const item = handItem(me, h);
      const slot = this.hands[h];
      const btn = prompt(this.device, h === 0 ? "left" : "right");
      const name = item ? item.name : "Empty hand";
      const key = `${btn}|${name}|${me.setIndex}`;
      if (slot.dataset.key !== key) {
        slot.dataset.key = key;
        const id = item ? ITEM_ID.get(item) : undefined;
        slot.innerHTML = `<kbd>${btn}</kbd>${id ? ITEM_ICON[id] : icon("hand")}<span>${name}</span>`;
        slot.title = item ? `${item.name}: tap or hold` : "Empty hand";
      }
      slot.classList.toggle("busy", me.action?.hand === h);
    }
    // Ammo follows the Contraption in the current set (each gun has its own magazine).
    const gun = heldContraption(me);
    const ammo = gun ? me.ammo[gun.id] : undefined;
    if (gun && ammo) {
      this.ammo.hidden = false;
      const id = ITEM_ID.get(gun);
      const reload = ammo.reload > 0 ? `<small>Reloading ${ammo.reload.toFixed(1)} s</small>` : "";
      html(
        this.ammo,
        `${id ? ITEM_ICON[id] : icon("pistol")}${ammo.mag} / ${gun.ammo?.magazine} · ${ammo.reserve}${reload}`,
      );
    } else {
      this.ammo.hidden = true;
    }

    this.foeBox.hidden = !foe;
    if (foe) {
      const what = foe.loadout.enemy ? ENEMIES[foe.loadout.enemy].name : CLASSES[foe.loadout.cls].name;
      const staggered = foe.stagger > 0 ? "<small>Staggered</small>" : "";
      // Online opponents: their username, with their class underneath. Otherwise the class (or enemy) alone.
      const p = this.foePlate;
      const nm = p
        ? `<span class="user${p.staff ? " staff" : ""}">${escapeHtml(p.name)}</span>${staggered}<span class="cls">${what}</span>`
        : `${what}${staggered}`;
      html(this.foeName, nm);
      this.foeHp.segments(foe.maxHp);
      this.foeHp.set(foe.hp, foe.maxHp, undefined, dt);
      this.foeResource.root.hidden = !showFoeResource;
      if (showFoeResource) {
        const fr = this.foeResource;
        const c = foe.loadout.cls;
        fr.root.className = `meter res ${c === "barbarian" ? "rage" : c === "sorcerer" ? "" : c}`;
        if (c === "barbarian") {
          fr.setName("Rage");
          fr.set(foe.rage, RAGE.max, `${Math.floor(foe.rage)}`, dt);
        } else if (c === "bard") {
          fr.setName("Inspiration");
          fr.set(foe.insp, INSPIRATION.max, `${foe.insp}`, dt);
        } else if (c === "paladin") {
          fr.setName("Smite");
          fr.set(foe.smite, PALADIN.smiteCharges, `${foe.smite}`, dt);
        } else if (c === "rogue") {
          fr.setName("Smoke bomb");
          fr.set(
            ROGUE.smokeCooldown - foe.smokeCd,
            ROGUE.smokeCooldown,
            foe.smokeCd > 0 ? `${foe.smokeCd.toFixed(0)} s` : "Ready",
            dt,
          );
        } else {
          fr.setName("Sorcery");
          fr.set(foe.sp, SORCERY.max, `${foe.sp}`, dt);
        }
      }
    }

    if (!this.hordeMode) {
      const t = Math.ceil(
        match.phase === "fighting" ? match.timer : match.phase === "countdown" ? MATCH.roundTime : match.timer,
      );
      const tt = match.phase === "countdown" ? `${Math.ceil(match.timer)}` : `${t}`;
      if (this.timer.textContent !== tt) this.timer.textContent = tt;
      this.timer.classList.toggle("countdown", match.phase === "countdown");
      for (const i of [0, 1] as const) {
        const n = match.wins[i] ?? 0;
        html(
          this.wins[i],
          Array.from({ length: MATCH.roundsToWin }, (_, k) => `<i class="${k < n ? "on" : ""}"></i>`).join(""),
        );
      }
    }

    if (this.announceText && performance.now() > this.announceUntil) {
      this.announceText = "";
      this.announcer.textContent = "";
    }

    if (this.controlsUntil && performance.now() > this.controlsUntil) {
      this.controlsUntil = 0;
      this.syncControls();
    }
    const ck = this.device + me.loadout.cls;
    if (ck !== this.controlsKey) {
      this.syncControls();
      this.controlsKey = ck;
      const d = this.device;
      const rows: [string, string][] = [
        [prompt(d, "move"), "Move"],
        [prompt(d, "camera"), "Camera"],
        [`${prompt(d, "left")} / ${prompt(d, "right")}`, "Left / right hand (tap, hold)"],
        [prompt(d, "block"), "Block (early = parry)"],
        [prompt(d, "dodge"), "Dodge"],
        [prompt(d, "ability"), ABILITY_HINT[me.loadout.cls] ?? "Class ability"],
        [prompt(d, "lock"), "Lock-on"],
        [prompt(d, "swap"), "Swap item set"],
        [prompt(d, "taunt"), "Taunt"],
        [prompt(d, "pause"), "Pause"],
        ["M", "Mute"],
      ];
      this.controls.innerHTML = rows.map(([k, v]) => `<div><kbd>${k}</kbd>${v}</div>`).join("");
    }
  }
}
