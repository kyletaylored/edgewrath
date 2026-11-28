import { expect, type Page, test } from "@playwright/test";

/**
 * M2: two browsers fight through a MatchRoom with 150 ms simulated RTT and 2% loss.
 * Needs a running realtime Worker:
 *   EDGEWRATH_NET_URL=https://edgewrath-realtime-dev.<account>.workers.dev pnpm test:e2e net
 *   (or http://localhost:8787 with `pnpm dev:realtime` after `pnpm build`)
 */
const base = process.env.EDGEWRATH_NET_URL;
test.skip(!base, "set EDGEWRATH_NET_URL to run the networked test");

type W = {
  __edgewrath: {
    input: { setVirtual(v: Record<string, unknown>): void; clearVirtual(): void };
    frame(): {
      match: { phase: string };
      fighters: { hp: number; maxHp: number; stats: { hitsLanded: number } }[];
    } | null;
    session: {
      active: { debugStats: { rtt: number; serverP95: number; snapshotsPerSec: number; corrections: number } };
    };
  };
};

const press = (p: Page, v: Record<string, unknown>, ms: number) =>
  p.evaluate(
    async ([v, ms]) => {
      const h = (window as unknown as W).__edgewrath;
      h.input.setVirtual(v as Record<string, unknown>);
      await new Promise((r) => setTimeout(r, ms as number));
      h.input.clearVirtual();
      await new Promise((r) => setTimeout(r, 60));
    },
    [v, ms] as const,
  );

test("two browsers fight through a MatchRoom at 150 ms RTT / 2% loss", async ({ browser }) => {
  const room = `pw${Date.now().toString(36)}`;
  const errors: string[] = [];
  const open = async (cls: string) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(`${base}/?autostart=online&room=${room}&cls=${cls}&lag=150&loss=2`);
    return page;
  };
  const a = await open("barbarian");
  const b = await open("sorcerer");
  for (const p of [a, b]) {
    await p.waitForFunction(() => (window as unknown as W).__edgewrath.frame()?.match.phase === "fighting", null, {
      timeout: 30_000,
    });
  }

  await press(a, { lock: true }, 100);
  await press(a, { moveY: 1 }, 2200);
  for (let i = 0; i < 8; i++) {
    await press(a, { right: true, moveY: 0.3 }, 60);
    await a.waitForTimeout(650);
  }
  await a.waitForTimeout(500);

  const read = (p: Page) =>
    p.evaluate(() => {
      const h = (window as unknown as W).__edgewrath;
      return { hp: h.frame()?.fighters.map((f) => f.hp) ?? [], debug: h.session.active.debugStats };
    });
  const va = await read(a);
  const vb = await read(b);
  console.log(JSON.stringify({ va, vb }));

  // Hits landed and both clients agree on the authoritative HP.
  expect(va.hp[1]).toBeLessThan(85);
  expect(vb.hp[1]).toBe(va.hp[1]);
  expect(va.debug.rtt).toBeGreaterThan(140);
  expect(va.debug.snapshotsPerSec).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});
