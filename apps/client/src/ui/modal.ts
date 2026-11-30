import { type IconName, icon } from "./icons.js";
import "./modal.css";

/**
 * A titled modal panel (report, about, sign-in, account, admin) above the menus and HUD. Escape, the close button
 * and a click on the backdrop close it. One at a time: opening another replaces it.
 */
export interface Modal {
  el: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close: () => void;
}

let open: Modal | null = null;

export function openModal(opts: { title: string; icon?: IconName; wide?: boolean; onClose?: () => void }): Modal {
  open?.close();
  if (document.pointerLockElement) document.exitPointerLock();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<section class="modal${opts.wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <header>${opts.icon ? icon(opts.icon) : ""}<h2 id="modal-title"></h2><button type="button" class="modal-x" aria-label="Close">${icon("close")}</button></header>
    <div class="modal-body"></div>
    <footer class="modal-foot"></footer>
  </section>`;
  document.body.appendChild(backdrop);
  const el = backdrop.querySelector<HTMLElement>(".modal") as HTMLElement;
  // Text, never markup.
  (el.querySelector("#modal-title") as HTMLElement).textContent = opts.title;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      modal.close();
    }
  };
  const modal: Modal = {
    el,
    body: el.querySelector<HTMLElement>(".modal-body") as HTMLElement,
    foot: el.querySelector<HTMLElement>(".modal-foot") as HTMLElement,
    close: () => {
      if (open !== modal) return;
      open = null;
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      opts.onClose?.();
    },
  };
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) modal.close();
  });
  el.querySelector(".modal-x")?.addEventListener("click", () => modal.close());
  document.addEventListener("keydown", onKey, true);
  open = modal;
  return modal;
}

export function isModalOpen(): boolean {
  return open !== null;
}

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** A small status line inside a modal body. */
export function note(el: HTMLElement, text: string, kind: "ok" | "bad" | "" = ""): void {
  el.textContent = text;
  el.className = `modal-note ${kind}`;
  el.hidden = !text;
}
