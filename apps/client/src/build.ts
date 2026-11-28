// Build stamp injected by Vite (`define.__BUILD__` in vite.config.ts).
declare const __BUILD__: { version: string; ahead: number; sha: string; dirty: boolean; time: string } | undefined;

export const BUILD =
  typeof __BUILD__ !== "undefined"
    ? __BUILD__
    : { version: "0.0.0", ahead: 0, sha: "", dirty: false, time: new Date(0).toISOString() };

/** Production custom domains (workers/realtime/wrangler.jsonc). */
const PRODUCTION_HOSTS = ["edgewrath.dashtag.gripe", "edgewrath.kyletaylor.dev"];

/** Which deployment this page is served from, by host. */
export function environment(host = location.host): "production" | "dev" | "local" {
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return "local";
  return PRODUCTION_HOSTS.includes(host) ? "production" : "dev";
}

/** "v0.6.0+3", plus "-dirty" for uncommitted builds: commits past the release tag show as +N. */
export function versionLabel(b = BUILD): string {
  return `v${b.version}${b.ahead ? `+${b.ahead}` : ""}${b.dirty ? "-dirty" : ""}`;
}

/** e.g. "v0.7.0 · 3575196 · 28 Nov 2026, 16:52 UTC · dev" */
export function buildLabel(b = BUILD, host?: string): string {
  const t = new Date(b.time);
  const date = t.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  const env = environment(host);
  return [versionLabel(b), b.sha, `${date} UTC`, env === "production" ? "" : env].filter(Boolean).join(" · ");
}

export function mountBuildStamp(): void {
  const el = document.createElement("div");
  el.id = "build";
  el.textContent = buildLabel();
  el.title = `Built ${BUILD.time}`;
  document.body.appendChild(el);
  console.info(`EdgeWrath ${buildLabel()}`);
}
