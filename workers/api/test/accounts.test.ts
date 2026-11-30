import { env, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

const BASE = "https://edgewrath.test";

function post(path: string, data: unknown, cookie = "") {
  return SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(data),
  });
}
const cookieOf = (res: Response) => (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
const get = (path: string, cookie: string) => SELF.fetch(`${BASE}${path}`, { headers: { Cookie: cookie } });

interface MeJson {
  account: { id: string; name: string; kind: string; role: string; username: string | null; hasPassword: boolean };
  wallet: { gold: number };
}

describe("username and password", () => {
  it("signs a guest up in place, keeping its account and progress", async () => {
    const guestRes = await post("/api/auth/guest", {});
    const guestCookie = cookieOf(guestRes);
    const guest = (await guestRes.json()) as MeJson;
    await env.DB.prepare("UPDATE wallet SET gold = 777 WHERE account_id = ?").bind(guest.account.id).run();

    const res = await post("/api/auth/register", { username: "Rook_1", password: "correct horse" }, guestCookie);
    expect(res.status).toBe(201);
    const me = (await res.json()) as MeJson;
    expect(me.account.id).toBe(guest.account.id);
    expect(me.account).toMatchObject({
      kind: "password",
      name: "Rook_1",
      username: "rook_1",
      role: "player",
      hasPassword: true,
    });
    expect(me.wallet.gold).toBe(777);
    // The guest cookie's session is gone; the new one works.
    expect((await get("/api/me", guestCookie)).status).toBe(401);
    expect((await get("/api/me", cookieOf(res))).status).toBe(200);
  });

  it("rejects taken usernames (any case), short passwords and bad names", async () => {
    expect((await post("/api/auth/register", { username: "Taken", password: "password1" })).status).toBe(201);
    expect((await post("/api/auth/register", { username: "taken", password: "password1" })).status).toBe(409);
    expect((await post("/api/auth/register", { username: "shorty", password: "1234" })).status).toBe(400);
    expect((await post("/api/auth/register", { username: "no spaces", password: "password1" })).status).toBe(400);
  });

  it("logs in case-insensitively and locks the username after repeated failures", async () => {
    await post("/api/auth/register", { username: "Locky", password: "right-password" });
    const ok = await post("/api/auth/login", { username: "LOCKY", password: "right-password" });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as MeJson).account.name).toBe("Locky");

    expect((await post("/api/auth/login", { username: "nobody", password: "whatever1" })).status).toBe(401);
    for (let i = 0; i < 8; i++)
      expect((await post("/api/auth/login", { username: "locky", password: "wrong-password" })).status).toBe(401);
    expect((await post("/api/auth/login", { username: "locky", password: "right-password" })).status).toBe(429);
  });

  it("changes a password with the current one", async () => {
    const res = await post("/api/auth/register", { username: "changer", password: "first-pass" });
    const cookie = cookieOf(res);
    expect((await post("/api/account/password", { current: "nope", password: "second-pass" }, cookie)).status).toBe(
      403,
    );
    expect(
      (await post("/api/account/password", { current: "first-pass", password: "second-pass" }, cookie)).status,
    ).toBe(200);
    expect((await post("/api/auth/login", { username: "changer", password: "second-pass" })).status).toBe(200);
  });

  it("reports Google as not configured without credentials", async () => {
    const cfg = (await (await SELF.fetch(`${BASE}/api/config`)).json()) as Record<string, boolean>;
    expect(cfg).toMatchObject({ password: true, google: false, reports: false });
    expect((await SELF.fetch(`${BASE}/api/auth/google`, { redirect: "manual" })).status).toBe(503);
  });
});

async function makeAdmin(name: string): Promise<{ cookie: string; id: string }> {
  const res = await post("/api/auth/register", { username: name, password: "admin-pass" });
  const me = (await res.json()) as MeJson;
  await env.DB.prepare("UPDATE accounts SET role = 'admin' WHERE id = ?").bind(me.account.id).run();
  return { cookie: cookieOf(res), id: me.account.id };
}

describe("roles and the admin page", () => {
  it("only lets admins list accounts and change roles, and keeps one admin", async () => {
    const admin = await makeAdmin("boss");
    const playerRes = await post("/api/auth/register", { username: "pleb", password: "pleb-pass" });
    const player = (await playerRes.json()) as MeJson;
    const playerCookie = cookieOf(playerRes);

    expect((await get("/api/admin/accounts", playerCookie)).status).toBe(403);
    const list = (await (await get("/api/admin/accounts?q=pleb", admin.cookie)).json()) as {
      accounts: { id: string; role: string }[];
    };
    expect(list.accounts.map((a) => a.id)).toContain(player.account.id);

    const put = (id: string, role: string, cookie = admin.cookie) =>
      SELF.fetch(`${BASE}/api/admin/accounts/${id}/role`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ role }),
      });
    expect((await put(player.account.id, "dev")).status).toBe(200);
    expect(((await (await get("/api/me", playerCookie)).json()) as MeJson).account.role).toBe("dev");
    expect((await put(player.account.id, "superuser")).status).toBe(400);
    expect((await put(admin.id, "player")).status).toBe(409); // last admin
  });

  it("resets a password to a one-time temporary one and signs the account out", async () => {
    const admin = await makeAdmin("boss2");
    const res = await post("/api/auth/register", { username: "forgetful", password: "lost-it-123" });
    const cookie = cookieOf(res);
    const id = ((await res.json()) as MeJson).account.id;
    const reset = await post(`/api/admin/accounts/${id}/reset-password`, {}, admin.cookie);
    const { password } = (await reset.json()) as { password: string };
    expect(password.length).toBeGreaterThanOrEqual(12);
    expect((await get("/api/me", cookie)).status).toBe(401);
    expect((await post("/api/auth/login", { username: "forgetful", password })).status).toBe(200);
  });
});

describe("reports", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    (env as unknown as Record<string, unknown>).GITHUB_REPORTS_TOKEN = undefined;
  });

  function form(fields: Record<string, string | Blob>): FormData {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    return f;
  }
  const send = (f: FormData, cookie: string) =>
    SELF.fetch(`${BASE}/api/reports`, { method: "POST", headers: { Cookie: cookie }, body: f });

  it("needs the GitHub token", async () => {
    const cookie = cookieOf(await post("/api/auth/guest", {}));
    expect((await send(form({ kind: "bug", title: "Broken" }), cookie)).status).toBe(503);
  });

  it("files an issue labelled with the reporter's role, with the screenshot and log on the attachments branch", async () => {
    (env as unknown as Record<string, unknown>).GITHUB_REPORTS_TOKEN = "test-token";
    const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://api.github.com/")) return realFetch(input, init);
      const path = url.replace("https://api.github.com/repos/kyletaylored/edgewrath", "");
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path,
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      });
      if (path === "/git/ref/heads/report-attachments") return new Response("{}", { status: 404 });
      if (path === "/issues")
        return Response.json(
          { number: 42, html_url: "https://github.com/kyletaylored/edgewrath/issues/42" },
          { status: 201 },
        );
      return Response.json({ sha: "abc123" }, { status: 201 });
    });

    const admin = await makeAdmin("reporter");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const res = await send(
      form({
        kind: "bug",
        title: "Axe points backwards",
        description: "In the right hand.",
        context: JSON.stringify({
          version: "v0.9.0",
          mode: "Training",
          details: ["Class: barbarian"],
          setup: ["Browser: test"],
        }),
        screenshot: new File([png], "view.png", { type: "image/png" }),
        log: new File(["line 1\nline 2\n"], "log.txt", { type: "text/plain" }),
      }),
      admin.cookie,
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ number: 42 });

    const paths = calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toContain("POST /git/refs"); // orphan branch made on first use
    expect(paths.some((p) => /^PUT \/contents\/reports\/rpt_[\w-]+\/screenshot\.png$/.test(p))).toBe(true);
    expect(paths.some((p) => /^PUT \/contents\/reports\/rpt_[\w-]+\/log\.txt$/.test(p))).toBe(true);
    const issue = calls.find((c) => c.path === "/issues")?.body as { title: string; body: string; labels: string[] };
    expect(issue.title).toBe("[Bug] Axe points backwards");
    expect(issue.labels).toEqual(["bug", "from: admin", "needs-triage"]);
    expect(issue.body).toContain("Admin: reporter");
    expect(issue.body).toMatch(
      /!\[Screenshot of the 3D view\]\(https:\/\/raw\.githubusercontent\.com\/kyletaylored\/edgewrath\/report-attachments\/reports\/rpt_/,
    );
    expect(issue.body).toContain("- **Mode:** Training");
    const row = await env.DB.prepare("SELECT role, issue_number FROM reports WHERE account_id = ?")
      .bind(admin.id)
      .first();
    expect(row).toEqual({ role: "admin", issue_number: 42 });
  });

  it("keeps players anonymous in the issue and rejects non-PNG screenshots", async () => {
    (env as unknown as Record<string, unknown>).GITHUB_REPORTS_TOKEN = "test-token";
    let issueBody = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      if (init?.method === "POST" && String(init.body).includes('"labels"')) issueBody = String(init.body);
      return Response.json({ number: 7, html_url: "https://github.com/x/y/issues/7", sha: "s" }, { status: 201 });
    });
    const cookie = cookieOf(await post("/api/auth/register", { username: "quietplayer", password: "player-pass" }));
    const bad = await send(form({ kind: "bug", title: "Bad shot", screenshot: new File(["GIF89a"], "x.gif") }), cookie);
    expect(bad.status).toBe(400);
    expect((await send(form({ kind: "question", title: "How do I parry?" }), cookie)).status).toBe(201);
    expect(issueBody).toContain("from: player");
    expect(issueBody).not.toContain("quietplayer");
  });
});
