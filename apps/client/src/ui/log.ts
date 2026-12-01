/**
 * The game's own message log: the last 500 console lines (and uncaught errors), kept in memory so a report can
 * attach them. Installed first thing in main.ts. Nothing leaves the browser unless the player ticks "Log" in a report.
 */
const MAX_LINES = 500;
const buffer: string[] = [];
let installed = false;

function format(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) return `${a.name}: ${a.message}${a.stack ? `\n${a.stack}` : ""}`;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

function push(level: string, text: string): void {
  // Socket URLs carry the guest id in the query: drop query strings from anything that looks like a URL.
  const clean = text.replace(/(\b(?:wss?|https?):\/\/[^\s?"']+)\?[^\s"']*/g, "$1");
  buffer.push(`${new Date().toISOString().slice(11, 23)} ${level.padEnd(5)} ${clean}`);
  if (buffer.length > MAX_LINES) buffer.splice(0, buffer.length - MAX_LINES);
}

export function installLogCapture(): void {
  if (installed) return;
  installed = true;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      push(level, format(args));
      original(...args);
    };
  }
  window.addEventListener("error", (e) => push("error", `${e.message} (${e.filename}:${e.lineno})`));
  window.addEventListener("unhandledrejection", (e) => push("error", `Unhandled rejection: ${format([e.reason])}`));
}

export function logLines(): string[] {
  return [...buffer];
}
