/**
 * edgewrath-api: Discord auth, characters, loadouts, shop and stash on D1 (PRD §4.5–4.6).
 * Reached same-origin through edgewrath-realtime's /api/* service binding so the session cookie
 * is shared with the game's WebSockets.
 *
 * Rule (PRD §4.5): no endpoint here accepts a fight outcome from the client.
 * Only the realtime Durable Objects write rewards.
 */
import { MYTHIC, RANKED_SKILL_BUDGET, respecGold, SELL_BACK, skillPoints, xpToNext } from "@edgewrath/content";
import {
  type AccountRow,
  accountFromRequest,
  BLACKSMITH,
  buy,
  type CharacterRow,
  craftMythic,
  createCharacter,
  createGuestAccount,
  createSession,
  GameError,
  GUEST_SESSION_TTL_MS,
  getCharacter,
  hashToken,
  listStash,
  loadoutGearScore,
  parseLoadout,
  parseSkills,
  ratingOf,
  readCookie,
  resolveLoadout,
  respec,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  type StashRow,
  saveSkills,
  sell,
  shopToday,
  upsertAccount,
  validateLoadout,
  validateNewCharacter,
  walletOf,
} from "@edgewrath/db";
import { logError, tagSpan } from "./telemetry.js";

export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
}

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

const devLoginAllowed = (env: Env) => ["dev", "local", "test"].includes(env.ENVIRONMENT);

function sessionCookie(token: string, req: Request, ttl = SESSION_TTL_MS): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttl / 1000)}${secure}`;
}

function clearCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function characterJson(c: CharacterRow, stash: StashRow[]) {
  return {
    id: c.id,
    slot: c.slot,
    name: c.name,
    cls: c.class,
    trait: c.trait,
    appearance: JSON.parse(c.appearance) as { tint: number; school?: string },
    level: c.level,
    xp: c.xp,
    xpToNext: xpToNext(c.level),
    wins: c.wins,
    losses: c.losses,
    loadout: parseLoadout(c.loadout),
    resolved: resolveLoadout(c, stash),
    skills: parseSkills(c.skills),
    skillPoints: skillPoints(c.level),
    rankedBudget: RANKED_SKILL_BUDGET,
    respecCost: respecGold(c.level),
    gearScore: Math.round(loadoutGearScore(resolveLoadout(c, stash)) * 100) / 100,
  };
}

function stashJson(s: StashRow) {
  return {
    id: s.id,
    kind: s.kind,
    base: s.base,
    tier: s.tier,
    material: s.material ?? null,
    sellPrice: Math.floor(s.price_paid * SELL_BACK),
  };
}

async function me(env: Env, account: AccountRow) {
  const [wallet, stash, chars, rating] = await Promise.all([
    walletOf(env.DB, account.id),
    listStash(env.DB, account.id),
    env.DB.prepare("SELECT * FROM characters WHERE account_id = ? ORDER BY slot").bind(account.id).all<CharacterRow>(),
    ratingOf(env.DB, account.id),
  ]);
  return {
    account: { id: account.id, name: account.display_name, avatar: account.avatar, kind: account.kind ?? "discord" },
    wallet,
    characters: chars.results.map((c) => characterJson(c, stash)),
    stash: stash.map(stashJson),
    rating,
  };
}

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    throw new GameError(400, "Expected a JSON body.");
  }
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = req.method;
  // Low-cardinality route for APM resource names: id-like segments (digits, or long tokens) become `:id`.
  tagSpan({ "http.route": path.replace(/\/(?=[^/]*\d|[^/]{21,})[^/]+/g, "/:id") });

  // CSRF: state-changing requests must come from our own origin.
  if (method !== "GET" && method !== "HEAD") {
    const origin = req.headers.get("Origin");
    if (origin && new URL(origin).host !== url.host) throw new GameError(403, "Cross-origin request refused.");
  }

  if (path === "/api/health") return json({ ok: true, service: "edgewrath-api", env: env.ENVIRONMENT });
  if (path === "/api/config") {
    return json({ discord: !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET), devLogin: devLoginAllowed(env) });
  }

  // ---------------------------------------------------------- auth
  if (path === "/api/auth/dev" && method === "POST") {
    if (!devLoginAllowed(env)) throw new GameError(404, "Not found.");
    const b = await body(req);
    const name =
      typeof b.name === "string"
        ? b.name
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, "")
            .slice(0, 24)
        : "";
    if (!name) throw new GameError(400, "devUser name required.");
    const account = await upsertAccount(env.DB, { devName: name, displayName: `${name} (dev)` });
    const token = await createSession(env.DB, account.id);
    return json(await me(env, account), 200, { "Set-Cookie": sessionCookie(token, req) });
  }

  // Guest mode: an account with no sign-in. Reuses the current session if there is one.
  if (path === "/api/auth/guest" && method === "POST") {
    const existing = await accountFromRequest(env.DB, req);
    if (existing) return json(await me(env, existing));
    const account = await createGuestAccount(env.DB);
    const token = await createSession(env.DB, account.id, Date.now(), GUEST_SESSION_TTL_MS);
    return json(await me(env, account), 201, { "Set-Cookie": sessionCookie(token, req, GUEST_SESSION_TTL_MS) });
  }

  if (path === "/api/auth/discord" && method === "GET") {
    if (!env.DISCORD_CLIENT_ID) throw new GameError(503, "Discord login is not configured yet.");
    const state = crypto.randomUUID();
    const redirect = `${url.origin}/api/auth/discord/callback`;
    const auth = new URL("https://discord.com/oauth2/authorize");
    auth.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("redirect_uri", redirect);
    auth.searchParams.set("scope", "identify");
    auth.searchParams.set("state", state);
    auth.searchParams.set("prompt", "none");
    return new Response(null, {
      status: 302,
      headers: {
        Location: auth.toString(),
        "Set-Cookie": `ew_oauth_state=${state}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=600${url.protocol === "https:" ? "; Secure" : ""}`,
      },
    });
  }

  if (path === "/api/auth/discord/callback" && method === "GET") {
    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET)
      throw new GameError(503, "Discord login is not configured.");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const expected = readCookie(req.headers.get("Cookie"), "ew_oauth_state");
    if (!code || !state || state !== expected) return Response.redirect(`${url.origin}/?login=failed`, 302);
    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: `${url.origin}/api/auth/discord/callback`,
      }),
    });
    if (!tokenRes.ok) return Response.redirect(`${url.origin}/?login=failed`, 302);
    const tok = (await tokenRes.json()) as { access_token: string };
    const userRes = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    if (!userRes.ok) return Response.redirect(`${url.origin}/?login=failed`, 302);
    const user = (await userRes.json()) as { id: string; username: string; global_name?: string; avatar?: string };
    const account = await upsertAccount(env.DB, {
      discordId: user.id,
      displayName: user.global_name || user.username,
      avatar: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : null,
    });
    const token = await createSession(env.DB, account.id);
    const headers = new Headers({ Location: `${url.origin}/?login=ok` });
    headers.append("Set-Cookie", sessionCookie(token, req));
    headers.append("Set-Cookie", clearCookie("ew_oauth_state"));
    return new Response(null, { status: 302, headers });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const token = readCookie(req.headers.get("Cookie"), SESSION_COOKIE);
    if (token)
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
        .bind(await hashToken(token))
        .run();
    return json({ ok: true }, 200, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
  }

  if (path === "/api/shop" && method === "GET") return json(shopToday());

  // Anonymous-friendly session probe: 200 with { me: null } instead of a 401 for guests.
  if (path === "/api/session" && method === "GET") {
    const acct = await accountFromRequest(env.DB, req);
    return json({ me: acct ? await me(env, acct) : null });
  }

  // ---------------------------------------------------------- authenticated
  const account = await accountFromRequest(env.DB, req);
  if (!account) throw new GameError(401, "Not signed in.");

  if (path === "/api/me" && method === "GET") return json(await me(env, account));

  if (path === "/api/characters" && method === "POST") {
    const c = await createCharacter(env.DB, account.id, validateNewCharacter(await body(req)));
    return json({ character: characterJson(c, await listStash(env.DB, account.id)), me: await me(env, account) }, 201);
  }

  const charMatch = path.match(/^\/api\/characters\/([\w-]+)(\/loadout|\/skills|\/respec)?$/);
  if (charMatch) {
    const id = charMatch[1] as string;
    if (charMatch[2] === "/skills" && method === "PUT") {
      const skills = await saveSkills(env.DB, account.id, id, await body(req));
      return json({
        skills,
        character: characterJson(await getCharacter(env.DB, account.id, id), await listStash(env.DB, account.id)),
      });
    }
    if (charMatch[2] === "/respec" && method === "POST") {
      const cost = await respec(env.DB, account.id, id);
      return json({ cost, me: await me(env, account) });
    }
    if (charMatch[2] === "/loadout" && method === "PUT") {
      await getCharacter(env.DB, account.id, id);
      const stash = await listStash(env.DB, account.id);
      const loadout = validateLoadout(await body(req), stash);
      await env.DB.prepare("UPDATE characters SET loadout = ? WHERE id = ? AND account_id = ?")
        .bind(JSON.stringify(loadout), id, account.id)
        .run();
      return json({ character: characterJson(await getCharacter(env.DB, account.id, id), stash) });
    }
    if (!charMatch[2] && method === "DELETE") {
      const r = await env.DB.prepare("DELETE FROM characters WHERE id = ? AND account_id = ?")
        .bind(id, account.id)
        .run();
      if (r.meta.changes !== 1) throw new GameError(404, "Character not found.");
      return json(await me(env, account));
    }
  }

  if (path === "/api/shop/buy" && method === "POST") {
    const b = await body(req);
    if (typeof b.sku !== "string") throw new GameError(400, "sku required.");
    const item = await buy(env.DB, account.id, b.sku);
    return json({ item: stashJson(item), wallet: await walletOf(env.DB, account.id) });
  }

  if (path === "/api/blacksmith" && method === "GET") {
    return json({
      ...BLACKSMITH,
      recipes: Object.entries(MYTHIC).map(([id, m]) => ({ id, name: m.name, cost: m.cost, bonus: m.setBonusText })),
      wallet: await walletOf(env.DB, account.id),
    });
  }
  if (path === "/api/blacksmith/craft" && method === "POST") {
    const b = await body(req);
    const item = await craftMythic(env.DB, account.id, String(b.recipe ?? ""), String(b.weight ?? ""));
    return json({ item: stashJson(item), wallet: await walletOf(env.DB, account.id) }, 201);
  }

  const sellMatch = path.match(/^\/api\/stash\/([\w-]+)\/sell$/);
  if (sellMatch && method === "POST") {
    const gold = await sell(env.DB, account.id, sellMatch[1] as string);
    return json({ gold, wallet: await walletOf(env.DB, account.id) });
  }

  throw new GameError(404, "Not found.");
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return await route(req, env);
    } catch (e) {
      if (e instanceof GameError) return json({ error: e.message }, e.status);
      logError("api_unhandled", e, { method: req.method, path: new URL(req.url).pathname });
      return json({ error: "Internal error." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
