import { audio } from "../audio/Audio.js";
import { icon } from "./icons.js";

/**
 * Corner speaker button (click or M to mute) with a volume slider that opens on hover or focus,
 * plus menu feedback sounds delegated from every button in the page.
 */
export function mountSoundControl(): void {
  const el = document.createElement("div");
  el.id = "sound";
  el.innerHTML = `<input type="range" min="0" max="100" step="1" aria-label="Volume" /><button type="button" class="mute" aria-label="Mute"></button>`;
  document.body.appendChild(el);
  const range = el.querySelector("input") as HTMLInputElement;
  const btn = el.querySelector("button") as HTMLButtonElement;

  const render = () => {
    const off = audio.muted || audio.volume === 0;
    btn.innerHTML = icon(off ? "volumeOff" : "volumeOn");
    btn.title = off ? "Sound off (M)" : "Sound on (M)";
    btn.setAttribute("aria-pressed", String(off));
    range.value = String(Math.round((audio.muted ? 0 : audio.volume) * 100));
    el.style.setProperty("--fill", `${range.value}%`);
  };
  render();
  audio.onChange(render);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (audio.volume === 0) audio.setVolume(0.7);
    else audio.setMuted(!audio.muted);
    audio.play("uiClick");
  });
  range.addEventListener("input", () => audio.setVolume(Number(range.value) / 100));
  range.addEventListener("change", () => audio.play("uiClick"));

  window.addEventListener("keydown", (e) => {
    if (e.code !== "KeyM" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    audio.setMuted(!audio.muted);
  });

  // Menu feedback: a soft tick on hover/focus, a click on press; primary and back buttons get their own.
  let hovered: Element | null = null;
  const feedbackTarget = (e: Event) => {
    const b = (e.target as Element | null)?.closest?.("button, .slot, .class-card");
    if (!b || b.closest("#sound") || (b as HTMLButtonElement).disabled) return null;
    return b as HTMLElement;
  };
  document.addEventListener("pointerover", (e) => {
    const b = feedbackTarget(e);
    if (b && b !== hovered) audio.play("uiHover");
    hovered = b;
  });
  document.addEventListener("focusin", (e) => {
    const b = feedbackTarget(e);
    if (b && b !== hovered) audio.play("uiHover");
    hovered = b;
  });
  document.addEventListener(
    "click",
    (e) => {
      const b = feedbackTarget(e);
      if (!b) return;
      const id = b.id;
      if (id === "cr-dice" || id === "wz-reroll") audio.play("dice");
      else if (/-back$/.test(id)) audio.play("uiBack");
      else if (b.classList.contains("primary")) audio.play("uiConfirm");
      else audio.play("uiClick");
    },
    true,
  );
}
