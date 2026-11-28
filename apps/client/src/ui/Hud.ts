import { CLASSES, ITEMS, MATCH, RAGE, SORCERY } from "@edgewrath/content";
import { type Fighter, handItem, hasContraption, type MatchState } from "@edgewrath/sim";
import type { Device } from "../input/InputManager.js";
import { prompt } from "../input/prompts.js";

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

class Bar {
  readonly root: HTMLDivElement;
  private fill: HTMLDivElement;
  private ghost: HTMLDivElement;
  private label: HTMLSpanElement;
  private last = -1;
  private ghostV = 1;

  constructor(parent: HTMLElement, cls: string, label = "") {
    this.root = el("div", `bar ${cls}`, parent);
    this.ghost = el("div", "ghost", this.root);
    this.fill = el("div", "fill", this.root);
    this.label = el("span", "label", this.root);
    this.label.textContent = label;
  }

  set(v: number, max: number, text?: string, dt = 0.016): void {
    const p = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
    if (Math.abs(p - this.last) > 0.001) {
      this.fill.style.width = `${p * 100}%`;
      this.last = p;
    }
    this.ghostV = p > this.ghostV ? p : Math.max(p, this.ghostV - dt * 0.4);
    this.ghost.style.width = `${this.ghostV * 100}%`;
    if (text !== undefined && this.label.textContent !== text) this.label.textContent = text;
  }
}

export class Hud {
  private root: HTMLElement;
  private hp: Bar;
  private stamina: Bar;
  private poise: Bar;
  private resource: Bar;
  private resourceRow: HTMLDivElement;
  private pips: HTMLDivElement;
  private foeName: HTMLDivElement;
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
  private device: Device = "kbm";
  private controlsKey = "";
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
    this.foeName = el("div", "name", foe);
    this.foeHp = new Bar(foe, "hp");
    this.foeResource = new Bar(foe, "res small");
    this.foeResource.root.hidden = true;

    this.announcer = el("div", "announcer", root);

    const me = el("div", "hud-me", root);
    this.status = el("div", "status", me);
    this.hp = new Bar(me, "hp", "HP");
    this.stamina = new Bar(me, "stamina", "STA");
    this.poise = new Bar(me, "poise small", "POISE");
    this.resourceRow = el("div", "res-row", me);
    this.resource = new Bar(this.resourceRow, "res");
    this.pips = el("div", "pips", this.resourceRow);

    const handsRow = el("div", "hud-hands", root);
    this.hands = [el("div", "hand", handsRow), el("div", "hand", handsRow)];
    this.ammo = el("div", "ammo", handsRow);

    this.controls = el("div", "hud-controls", root);
    this.reticle = el("div", "reticle", root);
    this.reticle.hidden = true;
  }

  setVisible(v: boolean): void {
    this.root.hidden = !v;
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

  setReticle(pos: { x: number; y: number } | null): void {
    if (!pos) {
      this.reticle.hidden = true;
      return;
    }
    this.reticle.hidden = false;
    this.reticle.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  }

  update(dt: number, me: Fighter, foe: Fighter | undefined, match: MatchState, showFoeResource: boolean): void {
    this.hp.set(me.hp, me.maxHp, `${Math.ceil(me.hp)} / ${me.maxHp}`, dt);
    this.stamina.set(me.stamina, me.maxStamina, undefined, dt);
    this.poise.set(me.poise, me.maxPoise, undefined, dt);

    if (me.loadout.cls === "barbarian") {
      const active = me.rageActive > 0;
      this.resource.set(
        me.rage,
        RAGE.max,
        active ? "RAGING!" : me.rage >= RAGE.max ? `RAGE READY [${prompt(this.device, "ability")}]` : "RAGE",
        dt,
      );
      this.resource.root.classList.toggle("rage", true);
      this.resource.root.classList.toggle("ready", me.rage >= RAGE.max && !active);
      this.pips.textContent = "";
    } else {
      this.resource.set(me.sp, SORCERY.max, `SORCERY ${me.sp}/${SORCERY.max}`, dt);
      this.resource.root.classList.toggle("sorcery", true);
      const meta = me.metamagic === "none" ? "—" : me.metamagic.toUpperCase();
      this.pips.textContent = `Metamagic [${prompt(this.device, "ability")}]: ${meta}${me.metamagic !== "none" ? ` (${SORCERY.cost[me.metamagic]} SP)` : ""}`;
    }

    const flags: string[] = [];
    if (me.stagger > 0) flags.push("STAGGERED");
    if (me.block >= 0) flags.push(me.block < 0.25 ? "PARRY!" : "BLOCKING");
    if (me.dodge) flags.push("DODGE");
    if (me.lockTarget >= 0) flags.push("LOCKED");
    this.status.textContent = flags.join(" · ");

    for (const h of [0, 1] as const) {
      const item = handItem(me, h);
      const slot = this.hands[h];
      const btn = prompt(this.device, h === 0 ? "left" : "right");
      const name = item ? item.name : "Empty hand";
      const key = `${btn}|${name}|${me.setIndex}`;
      if (slot.dataset.key !== key) {
        slot.dataset.key = key;
        slot.innerHTML = `<kbd>${btn}</kbd><span>${name}</span><small>Set ${me.setIndex + 1} · tap / hold</small>`;
      }
      slot.classList.toggle("busy", me.action?.hand === h);
    }
    if (hasContraption(me)) {
      this.ammo.hidden = false;
      const reload = me.ammo.reload > 0 ? ` · RELOADING ${me.ammo.reload.toFixed(1)}s` : "";
      this.ammo.textContent = `🔫 ${me.ammo.mag}/${ITEMS.pistol.ammo?.magazine} | ${me.ammo.reserve}${reload}`;
    } else {
      this.ammo.hidden = true;
    }

    if (foe) {
      const nm = `${CLASSES[foe.loadout.cls].name}${foe.stagger > 0 ? " — STAGGERED" : ""}`;
      if (this.foeName.textContent !== nm) this.foeName.textContent = nm;
      this.foeHp.set(foe.hp, foe.maxHp, `${Math.ceil(foe.hp)}`, dt);
      this.foeResource.root.hidden = !showFoeResource;
      if (showFoeResource) {
        if (foe.loadout.cls === "barbarian") this.foeResource.set(foe.rage, RAGE.max, "RAGE", dt);
        else this.foeResource.set(foe.sp, SORCERY.max, "SP", dt);
      }
    }

    const t = Math.ceil(
      match.phase === "fighting" ? match.timer : match.phase === "countdown" ? MATCH.roundTime : match.timer,
    );
    const tt = match.phase === "countdown" ? `${Math.ceil(match.timer)}` : `${t}`;
    if (this.timer.textContent !== tt) this.timer.textContent = tt;
    this.timer.classList.toggle("countdown", match.phase === "countdown");
    for (const i of [0, 1] as const) {
      const n = match.wins[i] ?? 0;
      const html = `${"●".repeat(n)}${"○".repeat(Math.max(0, MATCH.roundsToWin - n))}`;
      if (this.wins[i].textContent !== html) this.wins[i].textContent = html;
    }

    if (this.announceText && performance.now() > this.announceUntil) {
      this.announceText = "";
      this.announcer.textContent = "";
    }

    const ck = this.device + me.loadout.cls;
    if (ck !== this.controlsKey) {
      this.controlsKey = ck;
      const d = this.device;
      const rows: [string, string][] = [
        [prompt(d, "move"), "Move"],
        [prompt(d, "camera"), "Camera"],
        [`${prompt(d, "left")} / ${prompt(d, "right")}`, "Left / right hand (tap · hold)"],
        [prompt(d, "block"), "Block (early = parry)"],
        [prompt(d, "dodge"), "Dodge"],
        [prompt(d, "ability"), me.loadout.cls === "barbarian" ? "Rage (when full)" : "Cycle metamagic"],
        [prompt(d, "lock"), "Lock-on"],
        [prompt(d, "swap"), "Swap item set"],
        [prompt(d, "taunt"), "Taunt"],
        [prompt(d, "pause"), "Pause"],
      ];
      this.controls.innerHTML = rows.map(([k, v]) => `<div><kbd>${k}</kbd> ${v}</div>`).join("");
    }
  }
}
