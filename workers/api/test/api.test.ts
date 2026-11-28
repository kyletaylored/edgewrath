import { env, SELF } from "cloudflare:test";
import { CORE_STOCK, STARTING_GOLD } from "@edgewrath/content";
import { glickoUpdate, recordHordeRun, recordMatch } from "@edgewrath/db";
import { describe, expect, it } from "vitest";

const BASE = "https://edgewrath.test";

async function login(name: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/auth/dev`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get("Set-Cookie") ?? "";
  return cookie.split(";")[0] ?? "";
}

function api(cookie: string, path: string, init: RequestInit = {}) {
  return SELF.fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(init.headers ?? {}) },
  });
}

async function newCharacter(cookie: string, cls = "barbarian", armor = "light") {
  const res = await api(cookie, "/api/characters", {
    method: "POST",
    body: JSON.stringify({ name: `Test ${cls}`, cls, trait: "gymRat", armor, appearance: { tint: 2 } }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as {
    character: { id: string; resolved: { armor: string; trait: string; sets: (string | null)[][] }; loadout: unknown };
    me: { stash: { id: string; kind: string; base: string; tier: number; sellPrice: number }[] };
  };
}

describe("auth", () => {
  it("rejects anonymous requests and accepts a dev login", async () => {
    expect((await SELF.fetch(`${BASE}/api/me`)).status).toBe(401);
    expect(await (await SELF.fetch(`${BASE}/api/session`)).json()).toEqual({ me: null });
    const cookie = await login("alice");
    const me = (await (await api(cookie, "/api/me")).json()) as { wallet: { gold: number }; account: { name: string } };
    expect(me.account.name).toBe("alice (dev)");
    expect(me.wallet.gold).toBe(STARTING_GOLD);
  });

  it("refuses cross-origin writes", async () => {
    const cookie = await login("mallory");
    const res = await api(cookie, "/api/shop/buy", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
      body: JSON.stringify({ sku: "item:sword:0" }),
    });
    expect(res.status).toBe(403);
  });
});

describe("skills, respec and ranked", () => {
  it("adds casual skills within level points, needs a respec to remove, ranked gets 20 free points", async () => {
    const cookie = await login("sam");
    const { character } = await newCharacter(cookie);
    const put = (b: unknown) =>
      api(cookie, `/api/characters/${character.id}/skills`, { method: "PUT", body: JSON.stringify(b) });
    expect((await put({ casual: ["barbarian.0.0"] })).status).toBe(200); // level 1 → 1 point
    expect((await put({ casual: ["barbarian.0.0", "barbarian.0.1"] })).status).toBe(400); // over budget / locked
    expect((await put({ casual: [] })).status).toBe(409); // removal needs respec
    // Ranked: only level-1-unlocked nodes, up to 20 → one per branch at level 1.
    const r = await put({ ranked: ["barbarian.0.0", "barbarian.1.0", "barbarian.2.0"] });
    expect(r.status).toBe(200);
    const accountId = (
      await env.DB.prepare("SELECT account_id FROM characters WHERE id = ?")
        .bind(character.id)
        .first<{ account_id: string }>()
    )?.account_id as string;
    // Level the character to 20, then ranked can spend the full 20.
    await env.DB.prepare("UPDATE characters SET level = 20 WHERE id = ?").bind(character.id).run();
    const full = [
      ...Array.from({ length: 8 }, (_, i) => `barbarian.0.${i}`),
      ...Array.from({ length: 8 }, (_, i) => `barbarian.1.${i}`),
      ...Array.from({ length: 4 }, (_, i) => `barbarian.2.${i}`),
    ];
    expect((await put({ ranked: full })).status).toBe(200);
    expect((await put({ ranked: [...full, "barbarian.2.4"] })).status).toBe(400); // 21 points
    // Respec costs 50 × level = 1000 gold.
    expect((await api(cookie, `/api/characters/${character.id}/respec`, { method: "POST", body: "{}" })).status).toBe(
      402,
    );
    await env.DB.prepare("UPDATE wallet SET gold = 1000 WHERE account_id = ?").bind(accountId).run();
    const rs = (await (
      await api(cookie, `/api/characters/${character.id}/respec`, { method: "POST", body: "{}" })
    ).json()) as {
      cost: number;
      me: { wallet: { gold: number }; characters: { skills: { casual: string[]; ranked: string[] } }[] };
    };
    expect(rs.cost).toBe(1000);
    expect(rs.me.wallet.gold).toBe(0);
    expect(rs.me.characters[0]?.skills.casual).toEqual([]);
    expect(rs.me.characters[0]?.skills.ranked).toHaveLength(20);
  });

  it("updates Glicko-2 ratings and per-class records after a ranked match", async () => {
    const ca = await login("rankA");
    const cb = await login("rankB");
    const a = (await newCharacter(ca, "paladin")).character;
    const b = (await newCharacter(cb, "rogue")).character;
    const acc = async (id: string) =>
      (await env.DB.prepare("SELECT account_id FROM characters WHERE id = ?").bind(id).first<{ account_id: string }>())
        ?.account_id as string;
    const [aa, ab] = [await acc(a.id), await acc(b.id)];
    const res = { parries: 0, flawlessRounds: 0 };
    const paid = await recordMatch(env.DB, {
      id: "m_ranked_1",
      room: "r",
      mode: "ranked",
      reason: "ko",
      winnerSlot: 0,
      players: [
        { accountId: aa, characterId: a.id, result: { won: true, ...res }, forfeited: false },
        { accountId: ab, characterId: b.id, result: { won: false, ...res }, forfeited: false },
      ],
      stats: {},
    });
    const expected = glickoUpdate({ rating: 1500, rd: 350, vol: 0.06 }, { rating: 1500, rd: 350, vol: 0.06 }, 1);
    expect(paid[0]?.rating).toBe(Math.round(expected.rating));
    expect(paid[1]?.rating).toBeLessThan(1500);
    const meA = (await (await api(ca, "/api/me")).json()) as {
      rating: { rating: number; classStats: Record<string, { w: number }> };
    };
    expect(meA.rating.rating).toBeGreaterThan(1500);
    expect(meA.rating.classStats.paladin?.w).toBe(1);
    // Replay is a no-op.
    expect(
      await recordMatch(env.DB, {
        id: "m_ranked_1",
        room: "r",
        mode: "ranked",
        reason: "ko",
        winnerSlot: 0,
        players: [null, null],
        stats: {},
      }),
    ).toEqual([null, null]);
  });
});

describe("guest accounts", () => {
  it("creates a no-auth guest with the full economy, and reuses the session", async () => {
    const res = await SELF.fetch(`${BASE}/api/auth/guest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(201);
    const cookieHeader = res.headers.get("Set-Cookie") ?? "";
    expect(cookieHeader).toMatch(/Max-Age=31536000/);
    const cookie = cookieHeader.split(";")[0] ?? "";
    const me = (await res.json()) as { account: { name: string; kind: string }; wallet: { gold: number } };
    expect(me.account.kind).toBe("guest");
    expect(me.account.name).toMatch(/^Guest /);
    expect(me.wallet.gold).toBe(STARTING_GOLD);
    const again = await api(cookie, "/api/auth/guest", { method: "POST", body: "{}" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { account: { name: string } }).account.name).toBe(me.account.name);
    const buy = await api(cookie, "/api/shop/buy", { method: "POST", body: JSON.stringify({ sku: "item:sword:0" }) });
    expect(buy.status).toBe(200);
  });
});

describe("characters", () => {
  it("creates a character with the starter kit and caps at 5 slots", async () => {
    const cookie = await login("bob");
    const { character, me } = await newCharacter(cookie);
    expect(character.resolved.armor).toBe("light");
    expect(character.resolved.trait).toBe("gymRat");
    expect(character.resolved.sets[0]).toEqual(["sword", "axe"]);
    expect(me.stash).toHaveLength(3);
    expect(me.stash.every((s) => s.tier === 0 && s.sellPrice === 0)).toBe(true);
    for (let i = 0; i < 4; i++) await newCharacter(cookie, "sorcerer");
    const sixth = await api(cookie, "/api/characters", {
      method: "POST",
      body: JSON.stringify({ name: "Six", cls: "barbarian", trait: "lucky", armor: "none" }),
    });
    expect(sixth.status).toBe(409);
  });

  it("saves loadouts only from owned items and enforces two-handers", async () => {
    const cookie = await login("carol");
    const { character, me } = await newCharacter(cookie);
    const axe = me.stash.find((s) => s.base === "axe")?.id;
    const ok = await api(cookie, `/api/characters/${character.id}/loadout`, {
      method: "PUT",
      body: JSON.stringify({
        armor: null,
        sets: [
          [axe, axe],
          [null, null],
          [null, null],
          [null, null],
        ],
      }),
    });
    expect(ok.status).toBe(200);
    const stolen = await api(cookie, `/api/characters/${character.id}/loadout`, {
      method: "PUT",
      body: JSON.stringify({
        armor: null,
        sets: [
          ["itm_not_mine", null],
          [null, null],
          [null, null],
          [null, null],
        ],
      }),
    });
    expect(stolen.status).toBe(400);

    // Buy a greataxe and try to hold it in one hand.
    await env.DB.prepare(
      "UPDATE wallet SET gold = 1000 WHERE account_id = (SELECT account_id FROM characters WHERE id = ?)",
    )
      .bind(character.id)
      .run();
    const bought = (await (
      await api(cookie, "/api/shop/buy", { method: "POST", body: JSON.stringify({ sku: "item:greataxe:1" }) })
    ).json()) as {
      item: { id: string };
    };
    const bad = await api(cookie, `/api/characters/${character.id}/loadout`, {
      method: "PUT",
      body: JSON.stringify({
        armor: null,
        sets: [
          [axe, bought.item.id],
          [null, null],
          [null, null],
          [null, null],
        ],
      }),
    });
    expect(bad.status).toBe(400);
    const good = (await (
      await api(cookie, `/api/characters/${character.id}/loadout`, {
        method: "PUT",
        body: JSON.stringify({
          armor: null,
          sets: [
            [bought.item.id, bought.item.id],
            [null, null],
            [null, null],
            [null, null],
          ],
        }),
      })
    ).json()) as { character: { resolved: { tiers: Record<string, number>; sets: (string | null)[][] } } };
    expect(good.character.resolved.sets[0]).toEqual(["greataxe", "greataxe"]);
    expect(good.character.resolved.tiers.greataxe).toBe(1);
  });
});

describe("shop", () => {
  it("lists core stock plus a 4-item daily rotation", async () => {
    const shop = (await (await SELF.fetch(`${BASE}/api/shop`)).json()) as { core: unknown[]; rotation: unknown[] };
    expect(shop.core).toHaveLength(CORE_STOCK.length);
    expect(shop.rotation).toHaveLength(4);
  });

  it("buys, rejects when broke, and sells back for 50%", async () => {
    const cookie = await login("dave");
    const buy = async (sku: string) => api(cookie, "/api/shop/buy", { method: "POST", body: JSON.stringify({ sku }) });
    const r1 = await buy("item:sword:0"); // 40
    expect(r1.status).toBe(200);
    const { item, wallet } = (await r1.json()) as { item: { id: string; sellPrice: number }; wallet: { gold: number } };
    expect(wallet.gold).toBe(60);
    expect(item.sellPrice).toBe(20);
    expect((await buy("item:sword:1")).status).toBe(402); // 100 > 60
    expect((await buy("item:sword:3")).status).toBe(404); // not in core stock (maybe rotation, but unaffordable anyway)
    const sold = (await (await api(cookie, `/api/stash/${item.id}/sell`, { method: "POST" })).json()) as {
      gold: number;
      wallet: { gold: number };
    };
    expect(sold.gold).toBe(20);
    expect(sold.wallet.gold).toBe(80);
    expect((await api(cookie, `/api/stash/${item.id}/sell`, { method: "POST" })).status).toBe(404);
  });

  it("never double-spends gold under concurrent purchases", async () => {
    const cookie = await login("erin");
    // 100 gold, Steel sword costs 100: exactly one of 10 concurrent buys may succeed.
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        api(cookie, "/api/shop/buy", { method: "POST", body: JSON.stringify({ sku: "item:sword:1" }) }),
      ),
    );
    const ok = results.filter((r) => r.status === 200).length;
    expect(ok).toBe(1);
    expect(results.filter((r) => r.status === 402).length).toBe(9);
    const me = (await (await api(cookie, "/api/me")).json()) as { wallet: { gold: number }; stash: unknown[] };
    expect(me.wallet.gold).toBe(0);
    expect(me.stash).toHaveLength(1);
  });

  it("never double-credits under concurrent sells", async () => {
    const cookie = await login("frank");
    const r = (await (
      await api(cookie, "/api/shop/buy", { method: "POST", body: JSON.stringify({ sku: "item:axe:0" }) })
    ).json()) as {
      item: { id: string };
    };
    const sells = await Promise.all(
      Array.from({ length: 8 }, () => api(cookie, `/api/stash/${r.item.id}/sell`, { method: "POST" })),
    );
    expect(sells.filter((s) => s.status === 200).length).toBe(1);
    const me = (await (await api(cookie, "/api/me")).json()) as { wallet: { gold: number } };
    expect(me.wallet.gold).toBe(100 - 40 + 20);
  });
});

describe("rewards (written by Durable Objects, not by any endpoint)", () => {
  it("pays PvP rewards once per match and levels up", async () => {
    const cookie = await login("gina");
    const { character } = await newCharacter(cookie);
    const accountId = (
      await env.DB.prepare("SELECT account_id FROM characters WHERE id = ?")
        .bind(character.id)
        .first<{ account_id: string }>()
    )?.account_id as string;
    const record = {
      id: "m_test_1",
      room: "r",
      mode: "casual" as const,
      reason: "ko" as const,
      winnerSlot: 0,
      players: [
        {
          accountId,
          characterId: character.id,
          result: { won: true, parries: 7, flawlessRounds: 1 },
          forfeited: false,
        },
        null,
      ],
      stats: {},
    };
    const paid = await recordMatch(env.DB, record);
    // 50 + min(10, 7*2) + 10 = 70 gold, 100 XP → level 2
    expect(paid[0]).toEqual({ gold: 70, xp: 100, level: 2 });
    await recordMatch(env.DB, record); // replay: idempotent
    const me = (await (await api(cookie, "/api/me")).json()) as {
      wallet: { gold: number };
      characters: { level: number; xp: number; wins: number }[];
    };
    expect(me.wallet.gold).toBe(STARTING_GOLD + 70);
    expect(me.characters[0]?.level).toBe(2);
    expect(me.characters[0]?.wins).toBe(1);
  });

  it("pays horde runs once, with materials, and the blacksmith crafts Dragonscale", async () => {
    const cookie = await login("ivy");
    const { character } = await newCharacter(cookie);
    const accountId = (
      await env.DB.prepare("SELECT account_id FROM characters WHERE id = ?")
        .bind(character.id)
        .first<{ account_id: string }>()
    )?.account_id as string;
    const run = { id: "h_test_1", accountId, characterId: character.id, wave: 20, drops: { dragonscale: 5, ruby: 1 } };
    const paid = await recordHordeRun(env.DB, run);
    expect(paid).toMatchObject({ gold: 200, xp: 400, wave: 20 });
    expect(await recordHordeRun(env.DB, run)).toBeNull(); // replay: idempotent
    await recordHordeRun(env.DB, { ...run, id: "h_test_2" }); // a second dragon kill → 10 scales
    // Too poor: 100 + 200 + 200 gold < 2000.
    const poor = await api(cookie, "/api/blacksmith/craft", {
      method: "POST",
      body: JSON.stringify({ recipe: "dragonscale", weight: "light" }),
    });
    expect(poor.status).toBe(402);
    await env.DB.prepare("UPDATE wallet SET gold = 2500 WHERE account_id = ?").bind(accountId).run();
    const crafts = await Promise.all(
      [1, 2, 3].map(() =>
        api(cookie, "/api/blacksmith/craft", {
          method: "POST",
          body: JSON.stringify({ recipe: "dragonscale", weight: "light" }),
        }),
      ),
    );
    expect(crafts.filter((r) => r.status === 201).length).toBe(1);
    const me = (await (await api(cookie, "/api/me")).json()) as {
      wallet: { gold: number; materials: Record<string, number> };
      stash: { id: string; material: string | null; kind: string }[];
    };
    expect(me.wallet.gold).toBe(500);
    expect(me.wallet.materials).toMatchObject({ dragonscale: 0, ruby: 2 });
    const scale = me.stash.find((s) => s.material === "dragonscale");
    expect(scale?.kind).toBe("armor");
    // Equip it: the resolved loadout carries the mythic material.
    const put = (await (
      await api(cookie, `/api/characters/${character.id}/loadout`, {
        method: "PUT",
        body: JSON.stringify({
          armor: scale?.id,
          sets: [
            [null, null],
            [null, null],
            [null, null],
            [null, null],
          ],
        }),
      })
    ).json()) as { character: { resolved: { armorMythic?: string; armorTier: number } } };
    expect(put.character.resolved.armorMythic).toBe("dragonscale");
  });

  it("exposes no endpoint for reporting fight results", async () => {
    const cookie = await login("hank");
    for (const p of ["/api/matches", "/api/rewards", "/api/match/result", "/api/horde/result"]) {
      const res = await api(cookie, p, { method: "POST", body: "{}" });
      expect(res.status).toBe(404);
    }
  });
});
