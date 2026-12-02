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
  acceptInvite,
  accountById,
  accountFromRequest,
  addPassword,
  adminRename,
  BLACKSMITH,
  buy,
  type CharacterRow,
  changePassword,
  confirmEmail,
  craftMythic,
  createCharacter,
  createGuestAccount,
  createInvite,
  createSession,
  deleteAccount,
  finishPasswordReset,
  GameError,
  GUEST_SESSION_TTL_MS,
  getCharacter,
  hashToken,
  inviteByToken,
  listAccountsPage,
  listInvites,
  listStash,
  loadoutGearScore,
  loginPassword,
  needsUsername,
  parseLoadout,
  parseSkills,
  pendingEmail,
  randomToken,
  ratingOf,
  readCookie,
  registerPassword,
  removeEmail,
  resendInvite,
  resetPassword,
  resolveLoadout,
  respec,
  revokeInvite,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  type StashRow,
  saveSkills,
  sell,
  setRole,
  setSuspended,
  setUsername,
  shopToday,
  signInWithGoogle,
  signOutEverywhere,
  startAdminPasswordReset,
  startEmailVerify,
  startPasswordReset,
  upsertAccount,
  validateLoadout,
  validateNewCharacter,
  walletOf,
} from "@edgewrath/db";
import { emailEnabled, sendInviteEmail, sendResetEmail, sendVerifyEmail } from "./mail.js";
import { fileReport } from "./reports.js";
import { logError, tagSpan } from "./telemetry.js";

export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Fine-grained GitHub token for in-game reports (Issues + Contents read/write on the repo). */
  GITHUB_REPORTS_TOKEN?: string;
  REPORTS_REPO?: string;
  /** Cloudflare Email Sending binding, and the sender on an onboarded domain. */
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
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
    account: {
      id: account.id,
      name: account.display_name,
      avatar: account.avatar,
      kind: account.kind ?? "discord",
      role: account.role ?? "player",
      username: account.username ?? null,
      hasPassword: !!account.password_hash,
      google: !!account.google_sub,
      email: account.email ?? null,
      pendingEmail: await pendingEmail(env.DB, account.id),
      needsUsername: needsUsername(account),
      createdAt: account.created_at,
    },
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
    return json({
      discord: !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
      google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      password: true,
      reports: !!env.GITHUB_REPORTS_TOKEN,
      email: emailEnabled(env),
      devLogin: devLoginAllowed(env),
    });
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
    if (account.suspended_at) return Response.redirect(`${url.origin}/?login=failed&reason=suspended`, 302);
    const token = await createSession(env.DB, account.id);
    const headers = new Headers({ Location: `${url.origin}/?login=ok` });
    headers.append("Set-Cookie", sessionCookie(token, req));
    headers.append("Set-Cookie", clearCookie("ew_oauth_state"));
    return new Response(null, { status: 302, headers });
  }

  // Username + password. Signing up as a guest keeps the guest's progress; signing in replaces the session.
  if ((path === "/api/auth/register" || path === "/api/auth/login") && method === "POST") {
    const b = await body(req);
    const current = await accountFromRequest(env.DB, req);
    const account =
      path === "/api/auth/register"
        ? await registerPassword(env.DB, { username: b.username, password: b.password }, current)
        : await loginPassword(env.DB, { username: b.username, password: b.password });
    // From an invite link: the invite's role and email go onto the account just made or signed in to.
    const final = b.invite ? await acceptInvite(env.DB, b.invite, account) : account;
    return signedIn(req, env, final, path === "/api/auth/register" ? 201 : 200);
  }

  // What an invite link is for, before the invitee signs up (POST so the token stays out of URLs and logs).
  if (path === "/api/auth/invite" && method === "POST") {
    const inv = await inviteByToken(env.DB, (await body(req)).token);
    if (!inv) throw new GameError(404, "That invite has expired, was revoked or was already used. Ask for a new one.");
    return json({ email: inv.email, role: inv.role, invitedBy: inv.by_name });
  }

  if (path === "/api/auth/google" && method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
      throw new GameError(503, "Google sign-in is not configured.");
    const state = randomToken();
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    auth.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("scope", "openid email profile");
    auth.searchParams.set("state", state);
    auth.searchParams.set("prompt", "select_account");
    // Always Secure: browsers also accept Secure cookies on http://localhost, so local dev still works.
    const headers = new Headers({ Location: auth.toString() });
    headers.append(
      "Set-Cookie",
      `ew_google_state=${state}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    );
    // Continuing an invite with Google: carry its token through the round trip.
    const invite = url.searchParams.get("invite");
    if (invite && /^[\w-]{20,100}$/.test(invite))
      headers.append("Set-Cookie", `ew_invite=${invite}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
    return new Response(null, { status: 302, headers });
  }

  if (path === "/api/auth/google/callback" && method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
      throw new GameError(503, "Google sign-in is not configured.");
    const fail = (reason: string) => {
      const headers = new Headers({ Location: `${url.origin}/?login=failed&reason=${reason}` });
      headers.append("Set-Cookie", clearCookie("ew_google_state"));
      return new Response(null, { status: 302, headers });
    };
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state || state !== readCookie(req.headers.get("Cookie"), "ew_google_state")) return fail("state");
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
      }),
    });
    if (!tokenRes.ok) return fail("token");
    // The ID token came straight from Google's token endpoint over TLS, so its claims can be read without
    // re-checking the signature (OpenID Connect Core 3.1.3.7); audience and issuer are still checked.
    const { id_token } = (await tokenRes.json()) as { id_token?: string };
    const claims = decodeJwtPayload(id_token);
    if (
      !claims?.sub ||
      claims.aud !== env.GOOGLE_CLIENT_ID ||
      !["https://accounts.google.com", "accounts.google.com"].includes(String(claims.iss))
    )
      return fail("token");
    const current = await accountFromRequest(env.DB, req);
    let account: AccountRow;
    try {
      account = await signInWithGoogle(
        env.DB,
        {
          sub: String(claims.sub),
          email: typeof claims.email === "string" ? claims.email : undefined,
          emailVerified: claims.email_verified === true,
          name:
            typeof claims.given_name === "string"
              ? claims.given_name
              : typeof claims.name === "string"
                ? claims.name
                : undefined,
        },
        current,
      );
    } catch (e) {
      if (e instanceof GameError && e.status === 409) return fail("google-linked");
      if (e instanceof GameError && e.status === 403) return fail("suspended");
      throw e;
    }
    let invited = "";
    const inviteToken = readCookie(req.headers.get("Cookie"), "ew_invite");
    if (inviteToken) {
      try {
        account = await acceptInvite(env.DB, inviteToken, account);
        invited = "&invite=accepted";
      } catch {
        invited = "&invite=failed";
      }
    }
    const headers = new Headers({ Location: `${url.origin}/?login=ok${invited}` });
    headers.append("Set-Cookie", clearCookie("ew_google_state"));
    if (inviteToken)
      headers.append("Set-Cookie", "ew_invite=; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    if (account.id !== current?.id)
      headers.append("Set-Cookie", sessionCookie(await createSession(env.DB, account.id), req));
    return new Response(null, { status: 302, headers });
  }

  // Email verification link (from the "add email" mail). GET because it's a link; the token is single-use.
  if (path === "/api/auth/email/verify" && method === "GET") {
    const ok = await confirmEmail(env.DB, url.searchParams.get("token"));
    return Response.redirect(`${url.origin}/?email=${ok ? "verified" : "failed"}`, 302);
  }

  // Forgot password: always the same answer, so it can't be used to find accounts or addresses.
  if (path === "/api/auth/forgot" && method === "POST") {
    if (!emailEnabled(env)) throw new GameError(503, "Password reset by email isn't set up yet. Ask an admin.");
    const reset = await startPasswordReset(env.DB, (await body(req)).login);
    if (reset) {
      // The token goes in the fragment so it never reaches a server log or the RUM view URL.
      await sendResetEmail(env, reset.email, `${url.origin}/#reset=${reset.token}`).catch((e) =>
        logError("reset_email_failed", e, { account: reset.account.id }),
      );
    }
    return json({ ok: true });
  }

  if (path === "/api/auth/reset" && method === "POST") {
    const b = await body(req);
    return signedIn(req, env, await finishPasswordReset(env.DB, b.token, b.password));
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

  // Add a username + password to an account without one, or change the password.
  if (path === "/api/account/password" && method === "POST") {
    const b = await body(req);
    if (account.password_hash) await changePassword(env.DB, account, b.current, b.password);
    else await addPassword(env.DB, account, { username: b.username, password: b.password });
    return json(await me(env, (await accountById(env.DB, account.id)) as AccountRow));
  }

  if (path === "/api/account/email" && method === "POST") {
    if (!emailEnabled(env)) throw new GameError(503, "Email isn't set up on this server yet.");
    const { email, token } = await startEmailVerify(env.DB, account, (await body(req)).email);
    try {
      await sendVerifyEmail(env, email, `${url.origin}/api/auth/email/verify?token=${token}`);
    } catch (e) {
      logError("verify_email_failed", e, { account: account.id });
      throw new GameError(502, "We couldn't send the email. Try again in a minute.");
    }
    return json(await me(env, account));
  }

  if (path === "/api/account/email/remove" && method === "POST") {
    await removeEmail(env.DB, account);
    return json(await me(env, (await accountById(env.DB, account.id)) as AccountRow));
  }

  if (path === "/api/account/accept-invite" && method === "POST") {
    return json(await me(env, await acceptInvite(env.DB, (await body(req)).token, account)));
  }

  if (path === "/api/account/username" && method === "PUT") {
    return json(await me(env, await setUsername(env.DB, account, (await body(req)).username)));
  }

  if (path === "/api/reports" && method === "POST") {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new GameError(400, "Expected a form upload.");
    }
    return json(await fileReport(env, account, form), 201);
  }

  // ---------------------------------------------------------- admin
  if (path.startsWith("/api/admin/")) {
    if (account.role !== "admin") throw new GameError(403, "Admins only.");
    const sp = url.searchParams;
    if (path === "/api/admin/accounts" && method === "GET")
      return json(
        await listAccountsPage(env.DB, {
          q: sp.get("q") ?? "",
          role: sp.get("role") ?? "",
          signIn: sp.get("signIn") ?? "",
          status: (sp.get("status") ?? "") as "active" | "suspended" | "",
          sort: sp.get("sort") ?? "joined",
          dir: sp.get("dir") ?? "desc",
          page: Number(sp.get("page") ?? 1),
          pageSize: Number(sp.get("pageSize") ?? 25),
        }),
      );
    const act = path.match(/^\/api\/admin\/accounts\/([\w-]+)(?:\/([a-z-]+))?$/);
    if (act) {
      const id = act[1] as string;
      const what = act[2] ?? "";
      if (what === "username" && method === "PUT") {
        await adminRename(env.DB, id, (await body(req)).username);
        return json({ ok: true });
      }
      if (what === "sign-out" && method === "POST") {
        await signOutEverywhere(env.DB, id);
        return json({ ok: true });
      }
      if (what === "suspend" && method === "POST") {
        await setSuspended(env.DB, account, id, (await body(req)).suspended !== false);
        return json({ ok: true });
      }
      if (what === "reset-link" && method === "POST") {
        if (!emailEnabled(env)) throw new GameError(503, "Email isn't set up on this server yet.");
        const target = await accountById(env.DB, id);
        if (!target) throw new GameError(404, "No such account.");
        const { email, token } = await startAdminPasswordReset(env.DB, target);
        await sendResetEmail(env, email, `${url.origin}/#reset=${token}`);
        return json({ sentTo: email });
      }
      if (what === "" && method === "DELETE") {
        await deleteAccount(env.DB, account, id, (await body(req)).confirm);
        return json({ ok: true });
      }
    }
    if (path === "/api/admin/invites" && method === "GET") return json({ invites: await listInvites(env.DB) });
    const sendInvite = async (inv: { email: string; role: string; token: string }) => {
      if (!emailEnabled(env)) throw new GameError(503, "Email isn't set up on this server yet.");
      try {
        await sendInviteEmail(env, inv.email, `${url.origin}/#invite=${inv.token}`, account.display_name, inv.role);
      } catch (e) {
        logError("invite_email_failed", e, { account: account.id });
        throw new GameError(502, "We couldn't send the invite email. Try again in a minute.");
      }
    };
    if (path === "/api/admin/invites" && method === "POST") {
      if (!emailEnabled(env)) throw new GameError(503, "Email isn't set up on this server yet.");
      const b = await body(req);
      const inv = await createInvite(env.DB, account, { email: b.email, role: b.role });
      await sendInvite(inv);
      return json({ invites: await listInvites(env.DB) }, 201);
    }
    const invAct = path.match(/^\/api\/admin\/invites\/([\w-]+)\/(resend|revoke)$/);
    if (invAct && method === "POST") {
      if (invAct[2] === "resend") await sendInvite(await resendInvite(env.DB, account, invAct[1] as string));
      else await revokeInvite(env.DB, invAct[1] as string);
      return json({ invites: await listInvites(env.DB) });
    }
    const roleMatch = path.match(/^\/api\/admin\/accounts\/([\w-]+)\/role$/);
    if (roleMatch && method === "PUT") {
      await setRole(env.DB, account, roleMatch[1] as string, (await body(req)).role);
      return json({ ok: true });
    }
    const resetMatch = path.match(/^\/api\/admin\/accounts\/([\w-]+)\/reset-password$/);
    if (resetMatch && method === "POST")
      return json({ password: await resetPassword(env.DB, resetMatch[1] as string) });
  }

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

/** New session for an account (replacing the request's own), returned with the account. */
async function signedIn(req: Request, env: Env, account: AccountRow, status = 200): Promise<Response> {
  const old = readCookie(req.headers.get("Cookie"), SESSION_COOKIE);
  if (old)
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
      .bind(await hashToken(old))
      .run();
  const token = await createSession(env.DB, account.id);
  return json(await me(env, account), status, { "Set-Cookie": sessionCookie(token, req) });
}

function decodeJwtPayload(jwt: string | undefined): Record<string, unknown> | null {
  const part = jwt?.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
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
