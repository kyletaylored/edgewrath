import { BUILD, buildLabel, environment } from "../build.js";
import { api } from "../profile/api.js";
import type { Account } from "../profile/roster.js";
import { logLines } from "./log.js";
import { esc, note, openModal } from "./modal.js";

/** Public repo that takes reports (issues, plus the .github/ISSUE_TEMPLATE/bug_report.yml form). */
export const REPO = "kyletaylored/edgewrath";

export interface BugContext {
  /** Issue-form "Mode" option: Menus, Training, Duel vs AI, Online duel, Horde. */
  mode: string;
  /** Free-form game context: class, loadout, screen. No personal data. */
  details: string[];
  device: string;
}

type Kind = "bug" | "feature" | "question";
const KINDS: { id: Kind; label: string; placeholder: string }[] = [
  {
    id: "bug",
    label: "Bug",
    placeholder: "What happened, and what did you expect? Steps to make it happen again help most.",
  },
  { id: "feature", label: "Feature", placeholder: "What would you like, and what would it let you do?" },
  { id: "question", label: "Question", placeholder: "What would you like to know?" },
];

/** Browser, screen, input and build: everything about the setup, nothing about the player. */
export function setupLines(ctx: BugContext): string[] {
  return [
    `Browser: ${navigator.userAgent}`,
    `Screen: ${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`,
    `Input: ${ctx.device}`,
    `Environment: ${environment()} (${location.host})`,
    `Build: ${BUILD.time}`,
  ];
}

/**
 * A prefilled GitHub issue-form URL, for when the game can't reach its API (offline, or reports not set up).
 * Form fields are filled by their ids (see bug_report.yml).
 */
export function bugReportUrl(ctx: BugContext, title = "", kind: Kind = "bug"): string {
  const prefix = { bug: "[Bug]", feature: "[Feature]", question: "[Question]" }[kind];
  const q = new URLSearchParams({
    template: "bug_report.yml",
    title: `${prefix} ${title}`,
    version: buildLabel(),
    mode: ctx.mode,
    environment: [...setupLines(ctx), ...ctx.details].join("\n"),
  });
  return `https://github.com/${REPO}/issues/new?${q.toString()}`;
}

export interface ReportDeps {
  account: Account;
  context: () => BugContext;
  /** PNG of the current view (3D scene plus visible UI), or null when there's nothing to capture. */
  capture: () => Promise<Blob | null>;
}

/** The Report a problem dialog. Sends through the API (which files the GitHub issue), or falls back to the form. */
export async function openReport(deps: ReportDeps, kind: Kind = "bug"): Promise<void> {
  const ctx = deps.context();
  let shot = await deps.capture().catch(() => null);
  const log = logLines();
  const cfg = deps.account.config;
  const canSend = cfg.online && cfg.reports;

  // Attachments only travel through the API; the GitHub form can't take them.
  const attachHtml = `
    <p class="section-title">Attach</p>
    <label class="check"><input id="rp-shot" type="checkbox" ${shot ? "checked" : "disabled"} /> Screenshot</label>
    <div id="rp-shot-box" class="row" ${shot ? "" : "hidden"}><img id="rp-shot-img" class="shot" alt="Report screenshot" /><button id="rp-retake" type="button" class="btn">Retake screenshot</button></div>
    <label class="check"><input id="rp-log" type="checkbox" ${log.length ? "checked" : "disabled"} /> Log</label>
    <p class="help">The last ${log.length === 1 ? "line" : `${log.length} lines`} of the game's messages. Web addresses are shown without their query strings.</p>`;
  const m = openModal({ title: "Report a problem", icon: "bug" });
  m.body.innerHTML = `
    <div class="row"><span class="dim">Type</span><div class="segmented grow" role="group" aria-label="Report type">${KINDS.map(
      (k) => `<button type="button" data-kind="${k.id}" aria-pressed="${k.id === kind}">${k.label}</button>`,
    ).join("")}</div></div>
    <label class="field">Title<input id="rp-title" type="text" maxlength="120" placeholder="A short title for the problem" /></label>
    <label class="field">Description<textarea id="rp-desc" maxlength="8000"></textarea></label>
    ${canSend ? attachHtml : ""}
    <p class="help" style="margin-left:0">${
      canSend
        ? "Reports become public issues on GitHub, attachments included. Your version, mode and setup (browser, screen, input) are added for you."
        : "The game can't send reports from here, so this opens the report form on GitHub instead (a GitHub account is needed, and no attachments)."
    }</p>
    <p id="rp-note" class="modal-note" hidden></p>`;
  m.foot.innerHTML = `<button type="button" class="btn" id="rp-close">Close</button><button type="button" class="btn primary" id="rp-send">${canSend ? "Send" : "Open on GitHub"}</button>`;

  const $ = <T extends HTMLElement>(sel: string) => m.el.querySelector<T>(sel) as T;
  const title = $<HTMLInputElement>("#rp-title");
  const desc = $<HTMLTextAreaElement>("#rp-desc");
  const shotImg = m.el.querySelector<HTMLImageElement>("#rp-shot-img");
  const status = $<HTMLElement>("#rp-note");
  let shotUrl = "";
  const showShot = () => {
    if (shotUrl) URL.revokeObjectURL(shotUrl);
    shotUrl = shot ? URL.createObjectURL(shot) : "";
    if (shotImg) shotImg.src = shotUrl;
  };
  showShot();
  const setKind = (k: Kind) => {
    kind = k;
    for (const b of m.el.querySelectorAll<HTMLButtonElement>("[data-kind]"))
      b.setAttribute("aria-pressed", String(b.dataset.kind === k));
    desc.placeholder = KINDS.find((x) => x.id === k)?.placeholder ?? "";
    // A screenshot helps bugs most; features and questions start without one.
    const box = m.el.querySelector<HTMLInputElement>("#rp-shot");
    if (shot && box) box.checked = k === "bug";
  };
  setKind(kind);
  for (const b of m.el.querySelectorAll<HTMLButtonElement>("[data-kind]"))
    b.addEventListener("click", () => setKind(b.dataset.kind as Kind));
  m.el.querySelector("#rp-retake")?.addEventListener("click", async () => {
    // Hide the dialog for a frame so the capture shows the game, not the panel's blur.
    m.el.parentElement?.style.setProperty("visibility", "hidden");
    shot = (await deps.capture().catch(() => null)) ?? shot;
    m.el.parentElement?.style.removeProperty("visibility");
    showShot();
  });
  $("#rp-close").addEventListener("click", () => m.close());
  title.focus();

  const send = $<HTMLButtonElement>("#rp-send");
  send.addEventListener("click", async () => {
    if (title.value.trim().length < 3) {
      note(status, "Give the report a short title.", "bad");
      return title.focus();
    }
    if (!canSend) {
      window.open(bugReportUrl(ctx, title.value.trim(), kind), "_blank", "noopener");
      return m.close();
    }
    send.disabled = true;
    note(status, "Sending…");
    try {
      if (!deps.account.me) await deps.account.playAsGuest();
      const form = new FormData();
      form.append("kind", kind);
      form.append("title", title.value.trim());
      form.append("description", desc.value.trim());
      form.append(
        "context",
        JSON.stringify({ version: buildLabel(), mode: ctx.mode, details: ctx.details, setup: setupLines(ctx) }),
      );
      if (shot && m.el.querySelector<HTMLInputElement>("#rp-shot")?.checked)
        form.append("screenshot", shot, "screenshot.png");
      if (log.length && m.el.querySelector<HTMLInputElement>("#rp-log")?.checked)
        form.append("log", new Blob([`${log.join("\n")}\n`], { type: "text/plain" }), "log.txt");
      const issue = await api.report(form);
      m.body.innerHTML = `<p class="modal-note ok">Thanks. It's filed as issue #${issue.number}.</p><p><a href="${esc(issue.url)}" target="_blank" rel="noopener">View it on GitHub</a></p>`;
      m.foot.innerHTML = `<button type="button" class="btn primary" id="rp-done">Close</button>`;
      m.foot.querySelector("#rp-done")?.addEventListener("click", () => m.close());
    } catch (e) {
      note(status, (e as Error).message, "bad");
      send.disabled = false;
    }
  });
}
