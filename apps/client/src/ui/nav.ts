import type { InputManager } from "../input/InputManager.js";
import { isModalOpen } from "./modal.js";

/**
 * Spatial focus navigation for menus: arrow keys / D-pad / left stick move focus to the
 * nearest focusable element in that direction, A / Enter activates, B / Escape goes back.
 * Every screen uses this so menus work with mouse, keyboard and gamepad alike.
 */
export interface NavOptions {
  onBack?: () => void;
  /** Called for left/right on a focused element with data-nav-adjust (e.g. a select or slider). */
  onAdjust?: (el: HTMLElement, dir: -1 | 1) => boolean;
}

const FOCUSABLE = "button:not([disabled]), input, select, [data-nav]";

export class FocusNav {
  private raf = 0;
  private active = false;

  constructor(
    private input: InputManager,
    private root: HTMLElement,
    private opts: NavOptions = {},
  ) {}

  start(): void {
    this.stop();
    this.active = true;
    window.addEventListener("keydown", this.onKey, true);
    const tick = () => {
      if (!this.active) return;
      const edges = isModalOpen() ? new Set<string>() : this.input.padEdges();
      if (edges.has("up")) this.move(0, -1);
      if (edges.has("down")) this.move(0, 1);
      if (edges.has("left")) this.horizontal(-1);
      if (edges.has("right")) this.horizontal(1);
      if (edges.has("a")) this.activate();
      if (edges.has("b")) this.opts.onBack?.();
      if (edges.has("start")) this.activate();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    this.active = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey, true);
  }

  focusFirst(selector?: string): void {
    const el = (selector ? this.root.querySelector<HTMLElement>(selector) : null) ?? this.items()[0];
    el?.focus();
  }

  private items(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.offsetParent !== null);
  }

  private onKey = (e: KeyboardEvent): void => {
    // A modal (report, about, account) owns the keyboard while it's open.
    if (isModalOpen()) return;
    const t = e.target as HTMLElement | null;
    const typing = t instanceof HTMLInputElement && t.type === "text";
    switch (e.key) {
      case "ArrowUp":
        e.preventDefault();
        this.move(0, -1);
        break;
      case "ArrowDown":
        e.preventDefault();
        this.move(0, 1);
        break;
      case "ArrowLeft":
        if (typing) return;
        e.preventDefault();
        this.horizontal(-1);
        break;
      case "ArrowRight":
        if (typing) return;
        e.preventDefault();
        this.horizontal(1);
        break;
      case "Escape":
        if (this.opts.onBack) {
          e.preventDefault();
          e.stopPropagation();
          this.opts.onBack();
        }
        break;
      case "Enter":
        if (t instanceof HTMLElement && t.matches("[data-nav]")) {
          e.preventDefault();
          t.click();
        }
        break;
    }
  };

  private horizontal(dir: -1 | 1): void {
    const el = document.activeElement as HTMLElement | null;
    if (el && this.root.contains(el) && el.hasAttribute("data-nav-adjust") && this.opts.onAdjust?.(el, dir)) return;
    if (el instanceof HTMLSelectElement) {
      const n = el.options.length;
      el.selectedIndex = (el.selectedIndex + dir + n) % n;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    this.move(dir, 0);
  }

  private activate(): void {
    const el = document.activeElement as HTMLElement | null;
    if (el && this.root.contains(el)) el.click();
    else this.focusFirst();
  }

  /** Move to the closest element whose center lies in the given direction. */
  private move(dx: number, dy: number): void {
    const items = this.items();
    const cur = document.activeElement as HTMLElement | null;
    if (!cur || !items.includes(cur)) {
      items[0]?.focus();
      return;
    }
    const r = cur.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let best: HTMLElement | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const ex = b.left + b.width / 2;
      const ey = b.top + b.height / 2;
      const along = (ex - cx) * dx + (ey - cy) * dy;
      if (along <= 4) continue;
      const across = Math.abs((ex - cx) * dy) + Math.abs((ey - cy) * dx);
      const score = along + across * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    best?.focus();
    best?.scrollIntoView({ block: "nearest" });
  }
}
