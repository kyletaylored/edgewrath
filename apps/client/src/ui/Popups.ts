import { CRIT_LINES, FUMBLE_LINES, PARRY_LINES } from "@edgewrath/content";

const D20_SVG = `<svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="50,3 93,27 93,73 50,97 7,73 7,27" /><path d="M50 3 L27 62 L73 62 Z M7 27 L27 62 L7 73 M93 27 L73 62 L93 73 M27 62 L50 97 L73 62" fill="none"/></svg>`;

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)] as T;
}

/** Floating d20 rolls, damage numbers and quips, positioned in screen space. */
export class Popups {
  constructor(private root: HTMLElement) {}

  private spawn(x: number, y: number, cls: string, html: string, life = 1100): void {
    const div = document.createElement("div");
    div.className = `popup ${cls}`;
    div.style.left = `${x}px`;
    div.style.top = `${y}px`;
    div.innerHTML = html;
    this.root.appendChild(div);
    window.setTimeout(() => div.remove(), life);
  }

  /** The d20 shown on every hit. Nat 20 = crit (server-decided), Nat 1 = cosmetic fumble. */
  roll(x: number, y: number, roll: number, damage: number, blocked: boolean): void {
    const crit = roll === 20;
    const fumble = roll === 1;
    const cls = crit ? "d20 crit" : fumble ? "d20 fumble" : blocked ? "d20 blocked" : "d20";
    const line = crit
      ? `<div class="quip">${pick(CRIT_LINES)}</div>`
      : fumble
        ? `<div class="quip">${pick(FUMBLE_LINES)}</div>`
        : "";
    const dmg = damage > 0 ? `<div class="dmg">-${Math.round(damage * 10) / 10}</div>` : "";
    const jitter = (Math.random() - 0.5) * 40;
    this.spawn(x + jitter, y, cls, `<div class="die">${D20_SVG}<b>${roll}</b></div>${dmg}${line}`, crit ? 1600 : 1100);
  }

  text(x: number, y: number, text: string, cls = ""): void {
    this.spawn(x, y, `quip-pop ${cls}`, text, 1000);
  }

  parry(x: number, y: number): void {
    this.text(x, y, pick(PARRY_LINES), "parry");
  }

  clear(): void {
    this.root.innerHTML = "";
  }
}
