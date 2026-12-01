import { BTN } from "@edgewrath/sim";

/**
 * Single action-based input layer (PRD §3.2). Keyboard/mouse, gamepad and a
 * virtual (injected) device all map onto the same actions.
 */
export type ButtonAction = "left" | "right" | "block" | "ability" | "dodge" | "lock" | "taunt" | "pause";
export type Device = "kbm" | "xbox" | "playstation";

export interface ActionSnapshot {
  moveX: number;
  moveY: number;
  /** Camera look delta this frame (radians, already scaled). */
  lookX: number;
  lookY: number;
  buttons: number;
  swap: number;
  pausePressed: boolean;
}

export interface VirtualInput {
  moveX?: number;
  moveY?: number;
  lookX?: number;
  lookY?: number;
  left?: boolean;
  right?: boolean;
  block?: boolean;
  ability?: boolean;
  dodge?: boolean;
  lock?: boolean;
  taunt?: boolean;
  swap?: number;
}

const BUTTON_BITS: Record<Exclude<ButtonAction, "pause">, number> = {
  left: BTN.LEFT,
  right: BTN.RIGHT,
  block: BTN.BLOCK,
  ability: BTN.ABILITY,
  dodge: BTN.DODGE,
  lock: BTN.LOCK,
  taunt: BTN.TAUNT,
};

const KEY_BINDINGS: Record<string, Exclude<ButtonAction, "pause">> = {
  KeyQ: "block",
  KeyE: "ability",
  Space: "dodge",
  Tab: "lock",
  KeyT: "taunt",
};

// Gamepad "standard" mapping indices.
const PAD = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  L3: 10,
  R3: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
};
const DEADZONE = 0.18;

function dz(v: number): number {
  if (Math.abs(v) < DEADZONE) return 0;
  return (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE);
}

export class InputManager {
  device: Device = "kbm";
  mouseSensitivity = 0.0028;
  padLookSpeed = 3.2;
  invertY = false;

  private keys = new Set<string>();
  private mouseButtons = new Set<number>();
  private mouseDX = 0;
  private mouseDY = 0;
  /** Bits pressed since the last sample, so sub-tick taps are never lost. */
  private latched = 0;
  /** Last 1–4 key pressed since the previous tick (quick taps must not be lost). */
  private latchedSwap = 0;
  private prevHeld = 0;
  private pausePending = false;
  private virtual: VirtualInput = {};
  private padPrev: boolean[] = [];
  private listeners = new Set<(d: Device) => void>();
  enabled = true;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.mouseButtons.clear();
    });
    // Pointer events, not mouse events: Babylon calls preventDefault on the canvas's pointerdown, and a
    // cancelled pointerdown suppresses the compatibility mousedown, so mouse attacks and pointer lock never fired.
    canvas.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointerup", this.syncButtons);
    window.addEventListener("pointermove", this.syncButtons);
    window.addEventListener("mousemove", this.onMouseMove);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  onDeviceChange(fn: (d: Device) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private setDevice(d: Device): void {
    if (d === this.device) return;
    this.device = d;
    for (const fn of this.listeners) fn(d);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    // Typing in a form (sign-in, reports): leave the keys to the field.
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.code === "Tab" || e.code === "Space") e.preventDefault();
    if (e.code === "Escape") this.pausePending = true;
    this.keys.add(e.code);
    // Latch the press now: a tap shorter than one frame (slow renderers) would otherwise never be sampled.
    const bound = KEY_BINDINGS[e.code];
    if (bound && this.enabled && !e.repeat) this.latched |= BUTTON_BITS[bound];
    const digit = /^Digit([1-4])$/.exec(e.code);
    if (digit && !e.repeat) this.latchedSwap = Number(digit[1]);
    this.setDevice("kbm");
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  /** Mirror the held mouse buttons from a pointer event's `buttons` mask (also catches chorded presses). */
  private syncButtons = (e: PointerEvent): void => {
    if (e.pointerType !== "mouse") return;
    if (e.type === "pointermove" && document.pointerLockElement !== this.canvas && this.mouseButtons.size === 0) return;
    this.mouseButtons.clear();
    if (e.buttons & 1) this.mouseButtons.add(0);
    if (e.buttons & 2) this.mouseButtons.add(2);
    if (e.buttons & 4) this.mouseButtons.add(1);
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== "mouse") return;
    if (e.button === 1) e.preventDefault();
    this.syncButtons(e);
    this.mouseButtons.add(e.button);
    // Latch the click now, so a click shorter than one frame still reaches the next sim tick.
    const bit = e.button === 0 ? BTN.LEFT : e.button === 2 ? BTN.RIGHT : e.button === 1 ? BTN.LOCK : 0;
    if (bit && this.enabled) this.latched |= bit;
    this.setDevice("kbm");
    if (this.enabled && document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.()?.catch?.(() => {});
    }
  };

  private lastMouse: { x: number; y: number } | null = null;

  private onMouseMove = (e: MouseEvent): void => {
    const last = this.lastMouse;
    this.lastMouse = { x: e.clientX, y: e.clientY };
    if (document.pointerLockElement !== this.canvas) return;
    // Some headless browsers grant pointer lock but report no movement; fall back to the cursor delta. Real
    // browsers pin the cursor under lock, so the fallback adds nothing there.
    let dx = e.movementX;
    let dy = e.movementY;
    if (dx === 0 && dy === 0 && last) {
      dx = e.clientX - last.x;
      dy = e.clientY - last.y;
    }
    this.mouseDX += dx;
    this.mouseDY += dy;
    if (Math.abs(dx) + Math.abs(dy) > 2) this.setDevice("kbm");
  };

  /** Tests and bots drive the game through here. Merged (OR) with real devices. */
  setVirtual(v: VirtualInput): void {
    // Latch presses so a virtual input shorter than one frame still reaches the sim (slow renderers).
    for (const [name, bit] of Object.entries(BUTTON_BITS)) if (v[name as keyof VirtualInput]) this.latched |= bit;
    if (v.swap) this.latchedSwap = v.swap;
    this.virtual = { ...v };
  }

  clearVirtual(): void {
    this.virtual = {};
  }

  private pollPad(): {
    held: number;
    moveX: number;
    moveY: number;
    lookX: number;
    lookY: number;
    swap: number;
    pause: boolean;
  } {
    const out = { held: 0, moveX: 0, moveY: 0, lookX: 0, lookY: 0, swap: 0, pause: false };
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad?.connected) continue;
      const b = (i: number) => pad.buttons[i]?.pressed === true || (pad.buttons[i]?.value ?? 0) > 0.35;
      const lx = dz(pad.axes[0] ?? 0);
      const ly = dz(pad.axes[1] ?? 0);
      const rx = dz(pad.axes[2] ?? 0);
      const ry = dz(pad.axes[3] ?? 0);
      const anyButton = pad.buttons.some((x) => x.pressed);
      if (anyButton || Math.abs(lx) + Math.abs(ly) + Math.abs(rx) + Math.abs(ry) > 0.3) {
        const id = pad.id.toLowerCase();
        const ps =
          id.includes("054c") || id.includes("dualsense") || id.includes("dualshock") || id.includes("playstation");
        this.setDevice(ps ? "playstation" : "xbox");
      }
      out.moveX += lx;
      out.moveY += -ly;
      out.lookX += rx;
      out.lookY += ry;
      if (b(PAD.LT)) out.held |= BTN.LEFT;
      if (b(PAD.RT)) out.held |= BTN.RIGHT;
      if (b(PAD.LB)) out.held |= BTN.BLOCK;
      if (b(PAD.RB)) out.held |= BTN.ABILITY;
      if (b(PAD.B)) out.held |= BTN.DODGE;
      if (b(PAD.R3)) out.held |= BTN.LOCK;
      if (b(PAD.Y)) out.held |= BTN.TAUNT;
      if (b(PAD.UP)) out.swap = 1;
      if (b(PAD.RIGHT)) out.swap = 2;
      if (b(PAD.DOWN)) out.swap = 3;
      if (b(PAD.LEFT)) out.swap = 4;
      const start = b(PAD.START);
      if (start && !this.padPrev[PAD.START]) out.pause = true;
      this.padPrev[PAD.START] = start;
    }
    return out;
  }

  /** Raw menu-navigation helper: returns newly pressed pad buttons this frame. */
  padEdges(): Set<string> {
    const edges = new Set<string>();
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad) continue;
      const names: [string, number][] = [
        ["up", PAD.UP],
        ["down", PAD.DOWN],
        ["left", PAD.LEFT],
        ["right", PAD.RIGHT],
        ["a", PAD.A],
        ["b", PAD.B],
        ["start", PAD.START],
      ];
      for (const [name, idx] of names) {
        const key = 100 + idx;
        const now = pad.buttons[idx]?.pressed === true;
        if (now && !this.padPrev[key]) edges.add(name);
        this.padPrev[key] = now;
      }
      const ly = pad.axes[1] ?? 0;
      const stickUp = ly < -0.6;
      const stickDown = ly > 0.6;
      if (stickUp && !this.padPrev[200]) edges.add("up");
      if (stickDown && !this.padPrev[201]) edges.add("down");
      this.padPrev[200] = stickUp;
      this.padPrev[201] = stickDown;
      if (edges.size) this.setDevice(pad.id.toLowerCase().includes("054c") ? "playstation" : "xbox");
    }
    return edges;
  }

  /** Called every render frame; keeps edge latches fresh. */
  frame(dt: number): ActionSnapshot {
    const pad = this.pollPad();
    const v = this.virtual;
    let held = pad.held;
    let moveX = pad.moveX + (v.moveX ?? 0);
    let moveY = pad.moveY + (v.moveY ?? 0);
    let swap = pad.swap || v.swap || 0;

    if (this.enabled) {
      if (this.keys.has("KeyA")) moveX -= 1;
      if (this.keys.has("KeyD")) moveX += 1;
      if (this.keys.has("KeyW")) moveY += 1;
      if (this.keys.has("KeyS")) moveY -= 1;
      for (const [code, action] of Object.entries(KEY_BINDINGS)) if (this.keys.has(code)) held |= BUTTON_BITS[action];
      if (this.mouseButtons.has(0)) held |= BTN.LEFT;
      if (this.mouseButtons.has(2)) held |= BTN.RIGHT;
      if (this.mouseButtons.has(1)) held |= BTN.LOCK;
      for (let i = 1; i <= 4; i++) if (this.keys.has(`Digit${i}`)) swap = i;
    }
    for (const [name, bit] of Object.entries(BUTTON_BITS)) if (v[name as keyof VirtualInput]) held |= bit;

    this.latched |= held & ~this.prevHeld;
    this.prevHeld = held;

    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    const lookX = this.mouseDX * this.mouseSensitivity + pad.lookX * this.padLookSpeed * dt + (v.lookX ?? 0);
    const lookY =
      (this.mouseDY * this.mouseSensitivity + pad.lookY * this.padLookSpeed * 0.6 * dt + (v.lookY ?? 0)) *
      (this.invertY ? -1 : 1);
    this.mouseDX = 0;
    this.mouseDY = 0;

    const pausePressed = this.pausePending || pad.pause;
    this.pausePending = false;
    return { moveX, moveY, lookX, lookY, buttons: held, swap, pausePressed };
  }

  /** Buttons for one sim tick: currently held plus anything pressed since the last tick. */
  /** Swap digit for one sim tick: held digit, or one tapped since the last tick. */
  consumeTickSwap(held: number): number {
    const s = held || this.latchedSwap;
    this.latchedSwap = 0;
    return s;
  }

  consumeTickButtons(held: number): number {
    const b = held | this.latched;
    this.latched = 0;
    return b;
  }
}
