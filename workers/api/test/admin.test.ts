import { env, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const BASE = "https://edgewrath.test";
const e = env as unknown as Record<string, unknown>;

interface Mail {
  to: string;
  subject: string;
  text: string;
}
let mail: Mail[] = [];
let realEmail: unknown;
beforeEach(() => {
  mail = [];
  realEmail = e.EMAIL;
  e.EMAIL = {
    send: async (m: Mail) => {
      mail.push(m);
      return { messageId: "t" };
    },
  };
});
afterEach(() => {
  e.EMAIL = realEmail;
});

const req = (method: string, path: string, data: unknown, cookie = "") =>
  SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
const post = (path: string, data: unknown, cookie = "") => req("POST", path, data, cookie);
const get = (path: string, cookie: string) => SELF.fetch(`${BASE}${path}`, { headers: { Cookie: cookie } });
const cookieOf = (res: Response) => (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
const tokenIn = (m: Mail | undefined, key: string) => m?.text.match(new RegExp(`#${key}=([\\w-]+)`))?.[1] ?? "";

async function user(name: string, role = "player") {
  const res = await post("/api/auth/register", { username: name, password: `${name}-password` });
  const me = (await res.json()) as { account: { id: string } };
  if (role !== "player")
    await env.DB.prepare("UPDATE accounts SET role = ? WHERE id = ?").bind(role, me.account.id).run();
  return { cookie: cookieOf(res), id: me.account.id };
}

interface Page {
  accounts: {
    id: string;
    name: string;
    role: string;
    suspended: boolean;
    characters: number;
    lastSeenAt: number | null;
  }[];
  total: number;
}

describe("admin account list", () => {
  it("pages, sorts and filters accounts, and leaves guests out unless asked", async () => {
    const admin = await user("ListAdmin", "admin");
    for (const n of ["Alpha_one", "Bravo_two", "Charlie_3", "Echo_five"]) await user(n);
    await user("Delta_dev", "dev");
    await post("/api/auth/guest", {});

    const page = async (qs: string) => (await (await get(`/api/admin/accounts?${qs}`, admin.cookie)).json()) as Page;
    const byName = await page("sort=name&dir=asc&pageSize=100");
    const names = byName.accounts.map((a) => a.name);
    expect(names).toEqual([...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));
    expect(byName.accounts.every((a) => !a.name.startsWith("Guest "))).toBe(true);

    expect((await page("role=dev")).accounts.map((a) => a.name)).toContain("Delta_dev");
    expect((await page("signIn=guest")).accounts.every((a) => a.name.startsWith("Guest "))).toBe(true);
    const small = await page("pageSize=5&page=1");
    expect(small.accounts).toHaveLength(5);
    expect(small.total).toBeGreaterThan(5);
    expect((await page("q=bravo")).accounts.map((a) => a.name)).toEqual(["Bravo_two"]);
    // Signing in refreshes "last seen".
    expect((await page("q=listadmin")).accounts[0]?.lastSeenAt).toBeGreaterThan(0);
  });
});

describe("admin actions", () => {
  it("suspends (signed out, can't sign in) and restores", async () => {
    const admin = await user("SusAdmin", "admin");
    const target = await user("Naughty");
    expect((await post(`/api/admin/accounts/${target.id}/suspend`, { suspended: true }, admin.cookie)).status).toBe(
      200,
    );
    expect((await get("/api/me", target.cookie)).status).toBe(401);
    expect((await post("/api/auth/login", { username: "naughty", password: "Naughty-password" })).status).toBe(403);
    expect((await post(`/api/admin/accounts/${target.id}/suspend`, { suspended: false }, admin.cookie)).status).toBe(
      200,
    );
    expect((await post("/api/auth/login", { username: "naughty", password: "Naughty-password" })).status).toBe(200);
    // Not yourself.
    expect((await post(`/api/admin/accounts/${admin.id}/suspend`, { suspended: true }, admin.cookie)).status).toBe(409);
  });

  it("renames, signs out everywhere, sends a reset link, and deletes with the username typed", async () => {
    const admin = await user("ActAdmin", "admin");
    const target = await user("Victim");
    expect(
      (await req("PUT", `/api/admin/accounts/${target.id}/username`, { username: "Renamed_V" }, admin.cookie)).status,
    ).toBe(200);
    expect((await post(`/api/admin/accounts/${target.id}/sign-out`, {}, admin.cookie)).status).toBe(200);
    expect((await get("/api/me", target.cookie)).status).toBe(401);

    // Reset link needs a confirmed email.
    expect((await post(`/api/admin/accounts/${target.id}/reset-link`, {}, admin.cookie)).status).toBe(409);
    await env.DB.prepare("UPDATE accounts SET email = 'victim@example.com' WHERE id = ?").bind(target.id).run();
    expect((await post(`/api/admin/accounts/${target.id}/reset-link`, {}, admin.cookie)).status).toBe(200);
    expect(mail[0]?.to).toBe("victim@example.com");
    expect(tokenIn(mail[0], "reset")).not.toBe("");

    expect((await req("DELETE", `/api/admin/accounts/${target.id}`, { confirm: "wrong" }, admin.cookie)).status).toBe(
      400,
    );
    expect(
      (await req("DELETE", `/api/admin/accounts/${target.id}`, { confirm: "renamed_v" }, admin.cookie)).status,
    ).toBe(200);
    expect(await env.DB.prepare("SELECT 1 FROM accounts WHERE id = ?").bind(target.id).first()).toBeNull();
    expect(await env.DB.prepare("SELECT 1 FROM wallet WHERE account_id = ?").bind(target.id).first()).toBeNull();
  });

  it("is admins only", async () => {
    const dev = await user("JustADev", "dev");
    expect((await get("/api/admin/accounts", dev.cookie)).status).toBe(403);
    expect((await post("/api/admin/invites", { email: "x@example.com" }, dev.cookie)).status).toBe(403);
  });
});

describe("invites", () => {
  it("emails a link that signs a new account up with the role and a confirmed email", async () => {
    const admin = await user("InvAdmin", "admin");
    const res = await post("/api/admin/invites", { email: "New.Dev@Example.com", role: "dev" }, admin.cookie);
    expect(res.status).toBe(201);
    expect(mail[0]?.to).toBe("new.dev@example.com");
    expect(mail[0]?.subject).toBe("InvAdmin invited you to EdgeWrath");
    const token = tokenIn(mail[0], "invite");

    const info = await post("/api/auth/invite", { token });
    expect(await info.json()).toEqual({ email: "new.dev@example.com", role: "dev", invitedBy: "InvAdmin" });

    const signup = await post("/api/auth/register", {
      username: "Invited_Dev",
      password: "invited-pass",
      invite: token,
    });
    expect(signup.status).toBe(201);
    const me = (await signup.json()) as { account: { role: string; email: string } };
    expect(me.account).toMatchObject({ role: "dev", email: "new.dev@example.com" });

    // Used up.
    expect((await post("/api/auth/invite", { token })).status).toBe(404);
    const list = (await (await get("/api/admin/invites", admin.cookie)).json()) as {
      invites: { email: string; status: string; acceptedBy: string }[];
    };
    expect(list.invites.find((i) => i.email === "new.dev@example.com")).toMatchObject({
      status: "accepted",
      acceptedBy: "Invited_Dev",
    });
  });

  it("resends with a fresh link, revokes, and refuses addresses that already have an account", async () => {
    const admin = await user("InvAdmin2", "admin");
    await post("/api/admin/invites", { email: "twice@example.com" }, admin.cookie);
    const first = tokenIn(mail[0], "invite");
    const { invites } = (await (await get("/api/admin/invites", admin.cookie)).json()) as {
      invites: { id: string; email: string }[];
    };
    const id = invites.find((i) => i.email === "twice@example.com")?.id as string;
    expect((await post(`/api/admin/invites/${id}/resend`, {}, admin.cookie)).status).toBe(200);
    const second = tokenIn(mail[1], "invite");
    expect(second).not.toBe(first);
    expect((await post("/api/auth/invite", { token: first })).status).toBe(404);
    expect((await post(`/api/admin/invites/${id}/revoke`, {}, admin.cookie)).status).toBe(200);
    expect((await post("/api/auth/invite", { token: second })).status).toBe(404);

    await env.DB.prepare("UPDATE accounts SET email = 'has@example.com' WHERE username = 'invadmin2'").run();
    expect((await post("/api/admin/invites", { email: "has@example.com" }, admin.cookie)).status).toBe(409);
  });

  it("can be accepted onto an existing account, raising but never lowering its role", async () => {
    const admin = await user("InvAdmin3", "admin");
    const existing = await user("Already_Here");
    await post("/api/admin/invites", { email: "here@example.com", role: "dev" }, admin.cookie);
    const res = await post("/api/account/accept-invite", { token: tokenIn(mail[0], "invite") }, existing.cookie);
    expect(((await res.json()) as { account: { role: string } }).account.role).toBe("dev");

    await post("/api/admin/invites", { email: "boss@example.com", role: "player" }, admin.cookie);
    const res2 = await post("/api/account/accept-invite", { token: tokenIn(mail[1], "invite") }, admin.cookie);
    expect(((await res2.json()) as { account: { role: string } }).account.role).toBe("admin");
  });
});
