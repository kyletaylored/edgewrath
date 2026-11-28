import { BUILD, buildLabel, environment } from "../build.js";
import { icon } from "./icons.js";

/** Public repo that takes bug reports (the .github/ISSUE_TEMPLATE/bug_report.yml form). */
export const REPO = "kyletaylored/edgewrath";

export interface BugContext {
  /** Issue-form "Mode" option: Menus, Training, Duel vs AI, Online duel, Horde. */
  mode: string;
  /** Free-form game context: class, loadout, screen. No personal data. */
  details: string[];
  device: string;
}

/**
 * A prefilled GitHub issue-form URL. Form fields are filled by their ids (see bug_report.yml); everything here is
 * build and setup info, never anything about the player.
 */
export function bugReportUrl(ctx: BugContext): string {
  const ua = navigator.userAgent;
  const setup = [
    `Browser: ${ua}`,
    `Screen: ${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`,
    `Input: ${ctx.device}`,
    `Environment: ${environment()} (${location.host})`,
    `Build: ${BUILD.time}`,
    ...ctx.details,
  ].join("\n");
  const q = new URLSearchParams({
    template: "bug_report.yml",
    title: "[Bug] ",
    version: buildLabel(),
    mode: ctx.mode,
    environment: setup,
  });
  return `https://github.com/${REPO}/issues/new?${q.toString()}`;
}

/** Corner bug button beside the speaker. Opens the prefilled GitHub form in a new tab. */
export function mountBugButton(context: () => BugContext): void {
  const btn = document.createElement("button");
  btn.id = "bug";
  btn.type = "button";
  btn.title = "Report a bug on GitHub";
  btn.setAttribute("aria-label", "Report a bug");
  btn.innerHTML = icon("bug");
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (document.pointerLockElement) document.exitPointerLock();
    window.open(bugReportUrl(context()), "_blank", "noopener");
  });
  // Sits in the speaker control's row, so the volume slider opening on hover pushes it along instead of covering it.
  const row = document.getElementById("sound");
  if (row) row.prepend(btn);
  else document.body.appendChild(btn);
}
