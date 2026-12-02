import { env, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const BASE = "https://edgewrath.test";
const e = env as unknown as Record<string, unknown>;

interface Sent {
  to: string;
  subject: string;
  text: string;
}
let sent: Sent[] = [];
let realEmail: unknown;
beforeEach(() => {
  sent = [];
  realEmail = e.EMAIL;
  e.EMAIL = {
    send: async (m: Sent) => {
      sent.push(m);
      return { messageId: "test" };
    },
  };
});
afterEach(() => {
  e.EMAIL = realEmail;
});

const post = (path: string, data: unknown, cookie = "") =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(data),
  });
const cookieOf = (res: Response) => (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
const me = async (cookie: string) =>
  (await (await SELF.fetch(`${BASE}/api/me`, { headers: { Cookie: cookie } })).json()) as {
    account: { email: string | null; pendingEmail: string | null; name: string };
  };
const linkIn = (m: Sent | undefined) => m?.text.match(/https:\/\/\S+/)?.[0] ?? "";

async function register(username: string, password = "first-password") {
  return cookieOf(await post("/api/auth/register", { username, password }));
}

describe("email", () => {
  it("reports email as on when the binding and sender are set", async () => {
    const cfg = (await (await SELF.fetch(`${BASE}/api/config`)).json()) as { email: boolean };
    expect(cfg.email).toBe(true);
  });

  it("adds an email only after its link is followed, then signs in with it", async () => {
    const cookie = await register("mailer");
    expect((await post("/api/account/email", { email: "Mailer@Example.com" }, cookie)).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("mailer@example.com");
    const pending = await me(cookie);
    expect(pending.account).toMatchObject({ email: null, pendingEmail: "mailer@example.com" });

    const link = linkIn(sent[0]);
    expect(link).toMatch(/^https:\/\/edgewrath\.test\/api\/auth\/email\/verify\?token=/);
    const res = await SELF.fetch(link, { redirect: "manual" });
    expect(res.headers.get("Location")).toBe(`${BASE}/?email=verified`);
    expect((await me(cookie)).account).toMatchObject({ email: "mailer@example.com", pendingEmail: null });
    // Single use.
    expect((await SELF.fetch(link, { redirect: "manual" })).headers.get("Location")).toBe(`${BASE}/?email=failed`);

    expect((await post("/api/auth/login", { username: "MAILER@example.com", password: "first-password" })).status).toBe(
      200,
    );
  });

  it("won't take an address another account has, and limits how many links go out", async () => {
    const a = await register("owner1");
    await post("/api/account/email", { email: "taken@example.com" }, a);
    await SELF.fetch(linkIn(sent[0]), { redirect: "manual" });
    const b = await register("owner2");
    expect((await post("/api/account/email", { email: "taken@example.com" }, b)).status).toBe(409);
    expect((await post("/api/account/email", { email: "not-an-email" }, b)).status).toBe(400);
    for (let i = 0; i < 3; i++)
      expect((await post("/api/account/email", { email: `b${i}@example.com` }, b)).status).toBe(200);
    expect((await post("/api/account/email", { email: "b4@example.com" }, b)).status).toBe(429);
  });
});

describe("password reset", () => {
  it("emails a single-use link that sets a new password and signs out other sessions", async () => {
    const cookie = await register("resetter");
    await post("/api/account/email", { email: "resetter@example.com" }, cookie);
    await SELF.fetch(linkIn(sent[0]), { redirect: "manual" });
    sent = [];

    expect((await post("/api/auth/forgot", { login: "resetter" })).status).toBe(200);
    expect(sent).toHaveLength(1);
    const link = linkIn(sent[0]);
    expect(link).toMatch(/^https:\/\/edgewrath\.test\/#reset=/);
    const token = link.split("#reset=")[1];

    const res = await post("/api/auth/reset", { token, password: "brand-new-password" });
    expect(res.status).toBe(200);
    expect((await SELF.fetch(`${BASE}/api/me`, { headers: { Cookie: cookie } })).status).toBe(401);
    expect((await post("/api/auth/login", { username: "resetter", password: "brand-new-password" })).status).toBe(200);
    expect((await post("/api/auth/reset", { token, password: "another-password" })).status).toBe(400);
  });

  it("answers the same for unknown accounts and accounts without an email, and sends nothing", async () => {
    await register("noemail");
    expect((await post("/api/auth/forgot", { login: "noemail" })).status).toBe(200);
    expect((await post("/api/auth/forgot", { login: "nobody@example.com" })).status).toBe(200);
    expect(sent).toHaveLength(0);
  });

  it("reports reset as unavailable without email", async () => {
    e.EMAIL = undefined;
    expect((await post("/api/auth/forgot", { login: "anyone" })).status).toBe(503);
  });
});

describe("username", () => {
  it("is the public name: set without a password, unique, and keeps its capitalisation", async () => {
    const cookie = await register("first_name");
    const put = (username: string, c = cookie) =>
      SELF.fetch(`${BASE}/api/account/username`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: c },
        body: JSON.stringify({ username }),
      });
    expect((await put("Sir_Renamer")).status).toBe(200);
    const after = await me(cookie);
    expect(after.account.name).toBe("Sir_Renamer");
    expect((await post("/api/auth/login", { username: "sir_renamer", password: "first-password" })).status).toBe(200);
    expect((await put("x")).status).toBe(400);
    expect((await put("<script>")).status).toBe(400);
    const other = await register("someone_else");
    expect((await put("SIR_RENAMER", other)).status).toBe(409);
  });

  it("isn't asked of dev logins or guests", async () => {
    const dev = await SELF.fetch(`${BASE}/api/auth/dev`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "fresh_dev" }),
    });
    expect(((await dev.json()) as { account: { needsUsername: boolean } }).account.needsUsername).toBe(false);
    const guest = await post("/api/auth/guest", {});
    expect(((await guest.json()) as { account: { needsUsername: boolean } }).account.needsUsername).toBe(false);
  });

  it("is asked for when an account has none, and a password can be added after", async () => {
    const cookie = await register("will_drop");
    // As if made with Google: no username, no password.
    await env.DB.prepare(
      "UPDATE accounts SET username = NULL, password_hash = NULL, kind = 'google', google_sub = 'g-1' WHERE username = 'will_drop'",
    ).run();
    const before = (await (await SELF.fetch(`${BASE}/api/me`, { headers: { Cookie: cookie } })).json()) as {
      account: { needsUsername: boolean };
    };
    expect(before.account.needsUsername).toBe(true);
    const set = await SELF.fetch(`${BASE}/api/account/username`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ username: "Picked_Later" }),
    });
    expect(((await set.json()) as { account: { needsUsername: boolean } }).account.needsUsername).toBe(false);
    // The password needs only the password now.
    expect((await post("/api/account/password", { password: "a-new-password" }, cookie)).status).toBe(200);
    expect((await post("/api/auth/login", { username: "picked_later", password: "a-new-password" })).status).toBe(200);
  });
});
