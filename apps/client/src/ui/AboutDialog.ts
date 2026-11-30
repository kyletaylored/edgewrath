import credits from "../../../../CREDITS.md?raw";
import { BUILD, environment, versionLabel } from "../build.js";
import { type BugContext, REPO, setupLines } from "./BugReport.js";
import { icon } from "./icons.js";
import { esc, note, openModal } from "./modal.js";

/** Inline markdown: code, bold, links and bare URLs, on escaped text. */
function inline(text: string): string {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
}

/** Just enough markdown for CREDITS.md: headings, pipe tables and paragraphs. */
export function renderMarkdown(md: string): string {
  const out: string[] = [];
  const lines = md.split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flush();
      out.push(`<h4>${inline(h[2] ?? "")}</h4>`);
      continue;
    }
    if (line.startsWith("|")) {
      flush();
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("|")) {
        const cells = (lines[i] ?? "")
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
        i++;
      }
      i--;
      const [head, ...body] = rows;
      out.push(
        `<table><thead><tr>${(head ?? []).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`,
      );
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.join("");
}

/** CREDITS.md split into its "## " sections, each a collapsible block; the intro goes first. */
function creditSections(): string {
  const [intro = "", ...sections] = credits.replace(/^# .*\n/, "").split(/^## /m);
  return `<div class="md">${renderMarkdown(intro)}</div>${sections
    .map((s) => {
      const [title = "", ...rest] = s.split("\n");
      return `<details><summary>${esc(title.trim())}</summary><div class="md">${renderMarkdown(rest.join("\n"))}</div></details>`;
    })
    .join("")}`;
}

export function diagnostics(ctx: BugContext): string {
  return [
    `EdgeWrath ${versionLabel()}`,
    `Commit: ${BUILD.sha || "unknown"}`,
    `Built: ${BUILD.time}`,
    `Mode: ${ctx.mode}`,
    ...ctx.details,
    ...setupLines(ctx),
  ].join("\n");
}

export function openAbout(opts: { context: () => BugContext; report: () => void }): void {
  const built = BUILD.time.slice(0, 10);
  const env = environment();
  const m = openModal({ title: "About EdgeWrath", icon: "help", wide: true });
  m.body.innerHTML = `
    <p><b>Version ${esc(versionLabel())}</b>${BUILD.sha ? ` · commit <span class="mono">${esc(BUILD.sha)}</span>` : ""} · built ${esc(built)}${env === "production" ? "" : ` · <span class="badge">${env}</span>`}</p>
    <p class="dim">A browser 1v1 fighting game with dice crits, built with Babylon.js on Cloudflare.</p>
    <div class="row" style="flex-wrap:wrap;gap:8px">
      <button type="button" class="btn" id="ab-report">${icon("bug")} Report a problem</button>
      <button type="button" class="btn" id="ab-docs">${icon("info")} Field guide</button>
      <button type="button" class="btn" id="ab-source">${icon("external")} Source on GitHub</button>
      <button type="button" class="btn" id="ab-copy">${icon("copy")} Copy diagnostic information</button>
    </div>
    <p id="ab-note" class="modal-note" hidden></p>
    <details open><summary>Credits</summary>${creditSections()}</details>`;
  m.foot.innerHTML = `<button type="button" class="btn" id="ab-close">Close</button>`;
  const on = (id: string, fn: () => void) => m.el.querySelector(id)?.addEventListener("click", fn);
  on("#ab-close", () => m.close());
  on("#ab-report", () => opts.report());
  on("#ab-docs", () => window.open("/docs/", "_blank", "noopener"));
  on("#ab-source", () => window.open(`https://github.com/${REPO}`, "_blank", "noopener"));
  on("#ab-copy", async () => {
    const status = m.el.querySelector<HTMLElement>("#ab-note") as HTMLElement;
    try {
      await navigator.clipboard.writeText(diagnostics(opts.context()));
      note(status, "Copied. Paste it into a report or a message to the devs.", "ok");
    } catch {
      note(status, "Your browser blocked the clipboard.", "bad");
    }
  });
}
