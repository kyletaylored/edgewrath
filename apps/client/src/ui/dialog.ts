import type { InputManager } from "../input/InputManager.js";

/** Small modal used for pause and match results. */
export function showDialog(
  root: HTMLElement,
  input: InputManager,
  title: string,
  body: string,
  buttons: { label: string; action: () => void }[],
): () => void {
  root.hidden = false;
  root.className = "";
  root.innerHTML = `<div class="menu-card dialog"><h2>${title}</h2><div class="body">${body}</div><div class="buttons">${buttons
    .map((b, i) => `<button data-i="${i}" class="${i === 0 ? "primary" : ""}">${b.label}</button>`)
    .join("")}</div></div>`;
  let raf = 0;
  const close = () => {
    cancelAnimationFrame(raf);
    root.hidden = true;
    root.innerHTML = "";
  };
  for (const btn of root.querySelectorAll<HTMLButtonElement>("button")) {
    btn.addEventListener("click", () => {
      close();
      buttons[Number(btn.dataset.i)]?.action();
    });
  }
  root.querySelector<HTMLButtonElement>("button")?.focus();
  const poll = () => {
    const edges = input.padEdges();
    const list = [...root.querySelectorAll<HTMLButtonElement>("button")];
    const idx = list.indexOf(document.activeElement as HTMLButtonElement);
    if (edges.has("left") || edges.has("up")) list[(idx - 1 + list.length) % list.length]?.focus();
    if (edges.has("right") || edges.has("down")) list[(idx + 1) % list.length]?.focus();
    if (edges.has("a")) (document.activeElement as HTMLButtonElement | null)?.click();
    if (edges.has("start") || edges.has("b")) list[0]?.click();
    if (!root.hidden) raf = requestAnimationFrame(poll);
  };
  raf = requestAnimationFrame(poll);
  return close;
}
