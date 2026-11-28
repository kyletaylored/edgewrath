import {
  BLESSINGS,
  CLASSES,
  ENEMIES,
  INSPIRATION,
  ITEMS,
  MATCH,
  PALADIN,
  RAGE,
  ROGUE,
  SORCERY,
  TICK_DT,
} from "@edgewrath/content";
import { type Fighter, type HordeState, handItem, hasContraption, type MatchState } from "@edgewrath/sim";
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
  private foeBox: HTMLDivElement;
  private hordeMode = false;
  private blessingBox: HTMLDivElement;
  private blessingKey = "";
  private blessed: HTMLDivElement;
  private onPick: (n: number) => void = () => {};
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
    this.foeBox = foe;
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
    this.blessingBox = el("div", "blessing-pick", root);
    this.blessingBox.hidden = true;
    this.blessed = el("div", "blessed", root);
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

  /** Horde mode: wave counter, enemies left, blessing choices (null = back to duel HUD). */
  setHorde(h: HordeState | null, enemiesLeft: number, onPick: (n: number) => void): void {
    this.hordeMode = !!h;
    this.onPick = onPick;
    if (!h) {
      this.blessingBox.hidden = true;
      this.blessed.textContent = "";
      return;
    }
    const wave = `Wave ${h.wave}`;
    if (this.timer.textContent !== wave) this.timer.textContent = wave;
    this.timer.classList.toggle("countdown", h.phase !== "fighting");
    const left = h.phase === "fighting" ? `☠ ${enemiesLeft}` : h.phase === "intro" ? `${Math.ceil(h.timer)}…` : "";
    if (this.wins[0].textContent !== left) this.wins[0].textContent = left;
    const right = h.chosen.length ? `✦ ${h.chosen.length}` : "";
    if (this.wins[1].textContent !== right) this.wins[1].textContent = right;
    const chips = h.chosen.map((b) => BLESSINGS[b].name).join(" · ");
    if (this.blessed.textContent !== chips) this.blessed.textContent = chips;

    if (h.phase === "blessing") {
      const key = `${h.wave}:${h.choices.join(",")}`;
      if (key !== this.blessingKey) {
        this.blessingKey = key;
        this.blessingBox.innerHTML = `<h3>Wave ${h.wave} cleared — choose a blessing</h3><div class="cards">${h.choices
          .map(
            (b, i) =>
              `<button class="bcard" data-n="${i + 1}"><kbd>${i + 1}</kbd><b>${BLESSINGS[b].name}</b><span>${BLESSINGS[b].text}</span></button>`,
          )
          .join("")}</div><p class="btimer"></p>`;
        for (const btn of this.blessingBox.querySelectorAll<HTMLButtonElement>(".bcard")) {
          btn.addEventListener("click", () => this.onPick(Number(btn.dataset.n)));
        }
      }
      const t = this.blessingBox.querySelector(".btimer");
      if (t) t.textContent = `Press 1–3 (or D-pad) · auto-pick in ${Math.ceil(h.timer)} s`;
      this.blessingBox.hidden = false;
    } else {
      this.blessingBox.hidden = true;
    }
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
    } else if (me.loadout.cls === "bard") {
      const ab = prompt(this.device, "ability");
      this.resource.set(
        me.insp,
        INSPIRATION.max,
        me.anthem > 0 ? `ANTHEM ${me.anthem.toFixed(1)}s` : `INSPIRATION ${me.insp}/${INSPIRATION.max}`,
        dt,
      );
      this.resource.root.classList.toggle("sorcery", true);
      // Beat pulse: lights up within ±100 ms of each 120 BPM beat (same clock as the sim).
      const beat = 60 / INSPIRATION.bpm;
      const t = (tick * TICK_DT) % beat;
      const on = Math.min(t, beat - t) <= INSPIRATION.window;
      this.pips.innerHTML = `<span class="beat ${on ? "on" : ""}">♪</span> Hit on the beat · Mockery [${ab}] (2) · hold [${ab}] Anthem (3)`;
    } else if (me.loadout.cls === "paladin") {
      const ab = prompt(this.device, "ability");
      const max = PALADIN.smiteCharges + 3;
      this.resource.set(
        me.smite,
        Math.max(PALADIN.smiteCharges, Math.min(max, me.smite + (me.smiteArmed ? 1 : 0))),
        me.smiteArmed ? "SMITE ARMED" : `SMITE ${me.smite}`,
        dt,
      );
      this.resource.root.classList.toggle("rage", true);
      this.pips.textContent = `Arm Smite [${ab}] · hold [${ab}] Lay on Hands${me.layUsed ? " (used)" : ""}`;
    } else if (me.loadout.cls === "rogue") {
      const ab = prompt(this.device, "ability");
      const cd = me.smokeCd;
      this.resource.set(
        ROGUE.smokeCooldown - cd,
        ROGUE.smokeCooldown,
        cd > 0 ? `SMOKE ${cd.toFixed(1)}s` : `SMOKE READY [${ab}]`,
        dt,
      );
      this.resource.root.classList.toggle("sorcery", true);
      this.pips.textContent =
        me.sneakT > 0 ? "SNEAK ATTACK READY" : "Sneak attack: after a dodge/parry, or from behind";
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

    this.foeBox.hidden = !foe;
    if (foe) {
      const nm = `${foe.loadout.enemy ? ENEMIES[foe.loadout.enemy].name : CLASSES[foe.loadout.cls].name}${foe.stagger > 0 ? " — STAGGERED" : ""}`;
      if (this.foeName.textContent !== nm) this.foeName.textContent = nm;
      this.foeHp.set(foe.hp, foe.maxHp, `${Math.ceil(foe.hp)}`, dt);
      this.foeResource.root.hidden = !showFoeResource;
      if (showFoeResource) {
        if (foe.loadout.cls === "barbarian") this.foeResource.set(foe.rage, RAGE.max, "RAGE", dt);
        else if (foe.loadout.cls === "bard") this.foeResource.set(foe.insp, INSPIRATION.max, "INSPIRATION", dt);
        else if (foe.loadout.cls === "paladin") this.foeResource.set(foe.smite, PALADIN.smiteCharges, "SMITE", dt);
        else if (foe.loadout.cls === "rogue")
          this.foeResource.set(ROGUE.smokeCooldown - foe.smokeCd, ROGUE.smokeCooldown, "SMOKE", dt);
        else this.foeResource.set(foe.sp, SORCERY.max, "SP", dt);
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
        const html = `${"●".repeat(n)}${"○".repeat(Math.max(0, MATCH.roundsToWin - n))}`;
        if (this.wins[i].textContent !== html) this.wins[i].textContent = html;
      }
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
