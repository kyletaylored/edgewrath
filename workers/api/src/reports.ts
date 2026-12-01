import { type AccountRow, GameError, newId, type Role } from "@edgewrath/db";

/**
 * In-game "Report a problem": files a GitHub issue on the game's public repo with the GitHub REST API. Screenshots
 * and logs are committed to the `report-attachments` branch (an orphan branch made on first use) and embedded in the
 * issue, so they're public like the issue itself. Labels say what kind of report it is and whether it came from a
 * player, a dev or an admin.
 */

export interface ReportsEnv {
  DB: D1Database;
  /** Fine-grained token for the repo: Issues read/write and Contents read/write. Secret. */
  GITHUB_REPORTS_TOKEN?: string;
  /** owner/name, default kyletaylored/edgewrath. */
  REPORTS_REPO?: string;
}

export type ReportKind = "bug" | "feature" | "question";
const KINDS: Record<ReportKind, { label: string; prefix: string }> = {
  bug: { label: "bug", prefix: "[Bug]" },
  feature: { label: "enhancement", prefix: "[Feature]" },
  question: { label: "question", prefix: "[Question]" },
};
const ROLE_LABELS: Record<Role, { name: string; color: string; description: string }> = {
  player: { name: "from: player", color: "c5def5", description: "Sent from the game by a player" },
  dev: { name: "from: dev", color: "5319e7", description: "Sent from the game by a developer" },
  admin: { name: "from: admin", color: "b60205", description: "Sent from the game by an admin" },
};
export const ATTACHMENT_BRANCH = "report-attachments";
const MAX_SCREENSHOT = 3 * 1024 * 1024;
const MAX_LOG = 200 * 1024;
/** Reports per account per hour. Devs and admins get more room for testing. */
const HOURLY_LIMIT: Record<Role, number> = { player: 5, dev: 30, admin: 30 };

export interface ReportInput {
  kind: ReportKind;
  title: string;
  description: string;
  version: string;
  mode: string;
  details: string[];
  setup: string[];
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const lines = (v: unknown, max: number) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string")
        .slice(0, 30)
        .map((x) => x.slice(0, max))
    : [];

export function parseReport(form: FormData): ReportInput {
  const kind = form.get("kind");
  if (kind !== "bug" && kind !== "feature" && kind !== "question")
    throw new GameError(400, "Pick bug, feature or question.");
  const title = str(form.get("title"), 120);
  if (title.length < 3) throw new GameError(400, "Give the report a short title.");
  let ctx: Record<string, unknown> = {};
  try {
    ctx = JSON.parse(String(form.get("context") ?? "{}")) as Record<string, unknown>;
  } catch {
    /* context is optional */
  }
  return {
    kind,
    title,
    description: str(form.get("description"), 8000),
    version: str(ctx.version, 80),
    mode: str(ctx.mode, 40),
    details: lines(ctx.details, 200),
    setup: lines(ctx.setup, 300),
  };
}

/** How the reporter appears in the public issue: role, plus the name for devs and admins only. */
export function reporterLine(account: AccountRow): string {
  const role = account.role ?? "player";
  if (role === "player") return `Player (account \`${account.id.slice(-6)}\`)`;
  return `${role === "admin" ? "Admin" : "Dev"}: ${account.display_name}`;
}

export function issueBody(
  r: ReportInput,
  reporter: string,
  attachments: { screenshot?: string; log?: string; logTail?: string },
): string {
  const parts = [r.description || "_No description._", ""];
  if (attachments.screenshot)
    parts.push("### Screenshot", "", `![Screenshot of the 3D view](${attachments.screenshot})`, "");
  parts.push("### Details", "", `- **From:** ${reporter}`);
  if (r.version) parts.push(`- **Version:** ${r.version}`);
  if (r.mode) parts.push(`- **Mode:** ${r.mode}`);
  for (const d of r.details) parts.push(`- ${d}`);
  if (r.setup.length) parts.push("", "### Setup", "", "```text", ...r.setup, "```");
  if (attachments.log) {
    parts.push("", "### Log", "", `[Full log](${attachments.log})`);
    if (attachments.logTail)
      parts.push(
        "",
        "<details><summary>Last lines</summary>",
        "",
        "```text",
        attachments.logTail,
        "```",
        "",
        "</details>",
      );
  }
  parts.push("", "<sub>Sent from the in-game Report a problem dialog.</sub>");
  return parts.join("\n");
}

class GitHub {
  constructor(
    private token: string,
    readonly repo: string,
  ) {}

  async call(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`https://api.github.com/repos/${this.repo}${path}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "User-Agent": "edgewrath-reports",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  }

  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.call(path, init);
    if (!res.ok)
      throw new Error(`GitHub ${init.method ?? "GET"} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }

  /** The attachments branch, created as an orphan branch with a README the first time. */
  async ensureBranch(): Promise<void> {
    const ref = await this.call(`/git/ref/heads/${ATTACHMENT_BRANCH}`);
    if (ref.ok) return;
    if (ref.status !== 404) throw new Error(`GitHub ref lookup: ${ref.status}`);
    const readme =
      "# Report attachments\n\nScreenshots and logs from the in-game Report a problem dialog, one folder per report.\n";
    const blob = await this.json<{ sha: string }>("/git/blobs", {
      method: "POST",
      body: JSON.stringify({ content: readme, encoding: "utf-8" }),
    });
    const tree = await this.json<{ sha: string }>("/git/trees", {
      method: "POST",
      body: JSON.stringify({ tree: [{ path: "README.md", mode: "100644", type: "blob", sha: blob.sha }] }),
    });
    const commit = await this.json<{ sha: string }>("/git/commits", {
      method: "POST",
      body: JSON.stringify({ message: "Start report attachments", tree: tree.sha, parents: [] }),
    });
    const created = await this.call("/git/refs", {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${ATTACHMENT_BRANCH}`, sha: commit.sha }),
    });
    // 422: another report created it first.
    if (!created.ok && created.status !== 422) throw new Error(`GitHub create branch: ${created.status}`);
  }

  /** Commit one file to the attachments branch; returns its raw URL. */
  async putFile(path: string, base64: string, message: string): Promise<string> {
    await this.json(`/contents/${path}`, {
      method: "PUT",
      body: JSON.stringify({ message, content: base64, branch: ATTACHMENT_BRANCH }),
    });
    return `https://raw.githubusercontent.com/${this.repo}/${ATTACHMENT_BRANCH}/${path}`;
  }

  async ensureLabel(name: string, color: string, description = ""): Promise<void> {
    const res = await this.call("/labels", { method: "POST", body: JSON.stringify({ name, color, description }) });
    if (!res.ok && res.status !== 422) throw new Error(`GitHub label ${name}: ${res.status}`);
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Validate, rate-limit, file the issue and record it. Returns the issue's number and URL. */
export async function fileReport(
  env: ReportsEnv,
  account: AccountRow,
  form: FormData,
  now = Date.now(),
): Promise<{ id: string; number: number; url: string }> {
  if (!env.GITHUB_REPORTS_TOKEN) throw new GameError(503, "Reports aren't set up on this server yet.");
  const input = parseReport(form);
  const role: Role = account.role ?? "player";
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE account_id = ? AND created_at > ?")
    .bind(account.id, now - 3600_000)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= HOURLY_LIMIT[role])
    throw new GameError(429, "That's a lot of reports. Try again in an hour.");

  const shot = form.get("screenshot");
  const log = form.get("log");
  const shotBytes = shot instanceof File && shot.size > 0 ? new Uint8Array(await shot.arrayBuffer()) : null;
  if (shotBytes) {
    if (shotBytes.length > MAX_SCREENSHOT) throw new GameError(413, "The screenshot is too big.");
    const png = shotBytes[0] === 0x89 && shotBytes[1] === 0x50 && shotBytes[2] === 0x4e && shotBytes[3] === 0x47;
    if (!png) throw new GameError(400, "Screenshots must be PNG.");
  }
  const logText =
    log instanceof File ? (await log.text()).slice(-MAX_LOG) : typeof log === "string" ? log.slice(-MAX_LOG) : "";

  const gh = new GitHub(env.GITHUB_REPORTS_TOKEN, env.REPORTS_REPO || "kyletaylored/edgewrath");
  const id = newId("rpt");
  const attachments: { screenshot?: string; log?: string; logTail?: string } = {};
  if (shotBytes || logText) {
    await gh.ensureBranch();
    if (shotBytes)
      attachments.screenshot = await gh.putFile(
        `reports/${id}/screenshot.png`,
        toBase64(shotBytes),
        `Screenshot for ${id}`,
      );
    if (logText) {
      attachments.log = await gh.putFile(
        `reports/${id}/log.txt`,
        toBase64(new TextEncoder().encode(logText)),
        `Log for ${id}`,
      );
      attachments.logTail = logText.trimEnd().split("\n").slice(-40).join("\n");
    }
  }
  const kind = KINDS[input.kind];
  const from = ROLE_LABELS[role];
  await gh.ensureLabel(from.name, from.color, from.description);
  const issue = await gh.json<{ number: number; html_url: string }>("/issues", {
    method: "POST",
    body: JSON.stringify({
      title: `${kind.prefix} ${input.title}`,
      body: issueBody(input, reporterLine(account), attachments),
      labels: [kind.label, from.name, "needs-triage"],
    }),
  });
  await env.DB.prepare(
    "INSERT INTO reports (id, account_id, kind, role, title, issue_number, issue_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, account.id, input.kind, role, input.title, issue.number, issue.html_url, now)
    .run();
  return { id, number: issue.number, url: issue.html_url };
}
