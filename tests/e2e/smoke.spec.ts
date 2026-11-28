import { expect, type Page, test } from "@playwright/test";

type Hooks = {
  input: { setVirtual(v: Record<string, unknown>): void; clearVirtual(): void };
  state(): {
    tick: number;
    match: { phase: string };
    fighters: { hp: number; maxHp: number; lockTarget: number; stats: { hitsLanded: number }; setIndex: number }[];
  } | null;
  fps(): number;
  audio: { heard: string[]; musicSteps: number };
};

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function waitForFight(page: Page) {
  await page.waitForFunction(
    () => (window as unknown as { __edgewrath?: Hooks }).__edgewrath?.state()?.match.phase === "fighting",
    null,
    // Generous: CI runners render in software at a few fps.
    { timeout: 45_000 },
  );
}

const press = (page: Page, v: Record<string, unknown>, ms: number) =>
  page.evaluate(
    async ([v, ms]) => {
      const h = (window as unknown as { __edgewrath: Hooks }).__edgewrath;
      h.input.setVirtual(v as Record<string, unknown>);
      await new Promise((r) => setTimeout(r, ms as number));
      h.input.clearVirtual();
      await new Promise((r) => setTimeout(r, 60));
    },
    [v, ms] as const,
  );

test("loads, fights the AI with injected input, and logs no console errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?autostart=offline&seed=7&ai=dummy&training");
  await waitForFight(page);

  // Lock on, walk in, swing.
  await press(page, { lock: true }, 80);
  const locked = await page.evaluate(
    () => (window as unknown as { __edgewrath: Hooks }).__edgewrath.state()?.fighters[0]?.lockTarget,
  );
  expect(locked).toBe(1);
  // Spawns are ~9.6 m apart; locked-on strafe speed is 4 m/s.
  await press(page, { moveY: 1 }, 2300);
  for (let i = 0; i < 6; i++) {
    await press(page, { right: true }, 60);
    await page.waitForTimeout(700);
  }
  // Heavy (hold) attack too.
  await press(page, { left: true }, 450);
  await page.waitForTimeout(1200);

  const s = await page.evaluate(() => (window as unknown as { __edgewrath: Hooks }).__edgewrath.state());
  expect(s).not.toBeNull();
  expect(s?.fighters[0]?.stats.hitsLanded ?? 0).toBeGreaterThan(0);

  // Combat events reach the sound engine.
  const heard = await page.evaluate(() => (window as unknown as { __edgewrath: Hooks }).__edgewrath.audio.heard);
  expect(heard).toContain("fight");
  // Light or heavy: at CI's few fps a short tap can span the hold threshold, so just require swings.
  expect(heard.some((c) => c === "swingLight" || c === "swingHeavy")).toBe(true);
  expect(heard.some((c) => c === "hit" || c === "hitBlocked" || c === "crit")).toBe(true);

  // Item swap. The sim refuses swaps mid-attack or while staggered (a parried lunge), so wait until the fighter is
  // free and retry the press until it takes; CI renders slowly, so any single press can land at a bad moment.
  type F = { action: unknown; stagger: number; setIndex: number };
  const me = () =>
    page.evaluate(
      () =>
        (window as unknown as { __edgewrath: { state(): { fighters: F[] } | null } }).__edgewrath.state()?.fighters[0],
    );
  await expect
    .poll(
      async () => {
        const f = await me();
        if (f && f.setIndex !== 1 && !f.action && f.stagger <= 0) await press(page, { swap: 2 }, 80);
        return (await me())?.setIndex;
      },
      { timeout: 20_000, intervals: [300] },
    )
    .toBe(1);

  // Build stamp: version, commit and build time (shown in menus, hidden in a match).
  await expect(page.locator("#build")).toHaveText(/^v\d+\.\d+\.\d+(\+\d+)?(-dirty)? · [0-9a-f]{7,} · .+ UTC/);
  await expect(page.locator("#build")).toBeHidden();
  await page.screenshot({ path: "test-results/smoke.png" });
  expect(errors).toEqual([]);
});

test("gamepad input drives the fighter and switches button prompts", async ({ page }) => {
  // Fake a standard-mapping Xbox pad holding the left stick forward.
  await page.addInitScript(() => {
    const state = { forward: false };
    (window as unknown as { __pad: typeof state }).__pad = state;
    const mk = () => ({
      id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
      index: 0,
      connected: true,
      mapping: "standard",
      timestamp: performance.now(),
      axes: [0, state.forward ? -1 : 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    Object.defineProperty(navigator, "getGamepads", { value: () => [mk()] });
  });
  const errors = watchErrors(page);
  await page.goto("/?autostart=offline&seed=3&ai=dummy&training");
  await waitForFight(page);
  const z0 = await page.evaluate(
    () =>
      (window as unknown as { __edgewrath: { frame(): { poses: { z: number }[] } } }).__edgewrath.frame().poses[0]?.z ??
      0,
  );
  await page.evaluate(() => {
    (window as unknown as { __pad: { forward: boolean } }).__pad.forward = true;
  });
  await page.waitForTimeout(800);
  const z1 = await page.evaluate(
    () =>
      (window as unknown as { __edgewrath: { frame(): { poses: { z: number }[] } } }).__edgewrath.frame().poses[0]?.z ??
      0,
  );
  expect(Math.abs(z1 - z0)).toBeGreaterThan(1);
  await expect(page.locator("body")).toHaveAttribute("data-device", "xbox");
  await expect(page.locator(".hud-hands .hand kbd").first()).toHaveText("LT");

  // Back to keyboard: prompts follow the last device used.
  await page.evaluate(() => {
    (window as unknown as { __pad: { forward: boolean } }).__pad.forward = false;
  });
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(200);
  await page.keyboard.up("KeyW");
  await expect(page.locator("body")).toHaveAttribute("data-device", "kbm");
  await expect(page.locator(".hud-hands .hand kbd").first()).toHaveText("LMB");
  expect(errors).toEqual([]);
});

test("frame rate (informational)", async ({ page }) => {
  await page.goto("/?autostart=offline&seed=11&ai=brawler");
  await waitForFight(page);
  await page.waitForTimeout(4000);
  const fps = await page.evaluate(() => (window as unknown as { __edgewrath: Hooks }).__edgewrath.fps());
  console.log(`measured fps: ${fps.toFixed(1)}`);
  if (process.env.PERF) expect(fps).toBeGreaterThan(55);
});

test("offline horde run spawns a boss wave and the 1–3 keys pick a blessing", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?autostart=horde&wave=5");
  type H = {
    __edgewrath: {
      state(): {
        horde: { phase: string; wave: number; bossId: number; chosen: string[]; toSpawn: number };
        fighters: { team: number; hp: number; maxHp: number; loadout: { enemy?: string } }[];
      } | null;
    };
  };
  await page.waitForFunction(() => (window as unknown as H).__edgewrath.state()?.horde.phase === "fighting", null, {
    timeout: 20_000,
  });
  const boss = await page.evaluate(() => {
    const s = (window as unknown as H).__edgewrath.state();
    return s ? s.fighters[s.horde.bossId]?.loadout.enemy : null;
  });
  expect(boss).toBe("giantSkeleton");
  await expect(page.locator(".hud-top .timer")).toHaveText("Wave 5");
  // Test hook: clear the wave.
  await page.waitForFunction(
    () => {
      const s = (window as unknown as H).__edgewrath.state();
      if (!s) return false;
      for (const f of s.fighters) if (f.team === 1) f.hp = 0;
      s.horde.toSpawn = 0;
      const p = s.fighters[0];
      if (p) p.hp = p.maxHp;
      return s.horde.phase === "blessing";
    },
    null,
    { timeout: 15_000, polling: 100 },
  );
  await expect(page.locator(".blessing-pick .bcard")).toHaveCount(3);
  await page.keyboard.press("Digit1");
  await page.waitForFunction(() => (window as unknown as H).__edgewrath.state()?.horde.wave === 6, null, {
    timeout: 5_000,
  });
  expect(errors).toEqual([]);
});

test("a Bard in the fight brings the backing track, and M mutes it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/?autostart=offline&seed=3&ai=dummy&training&cls=bard");
  await waitForFight(page);
  // Browsers only start audio after a gesture.
  await page.mouse.click(10, 10);
  const steps = () => page.evaluate(() => (window as unknown as { __edgewrath: Hooks }).__edgewrath.audio.musicSteps);
  // Poll rather than sleep: the music is scheduled per rendered frame, and CI renders slowly.
  await page.waitForFunction(
    () => (window as unknown as { __edgewrath: Hooks }).__edgewrath.audio.musicSteps > 3,
    null,
    { timeout: 15_000 },
  );
  await page.keyboard.press("KeyM");
  await page.waitForTimeout(1000);
  const b = await steps();
  await page.waitForTimeout(1000);
  expect(await steps()).toBe(b);
  await expect(page.locator("#sound .mute")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("KeyM");
  expect(errors).toEqual([]);
});

test("real mouse clicks attack and mouse movement turns the camera", async ({ page }) => {
  await page.goto("/?autostart=offline&seed=7&ai=dummy&training");
  await waitForFight(page);
  type M = { audio: { heard: string[] }; session: { rig: { yaw: number } } };
  const read = () =>
    page.evaluate(() => {
      const h = (window as unknown as { __edgewrath: M }).__edgewrath;
      return { swings: h.audio.heard.filter((c) => c.startsWith("swing")).length, yaw: h.session.rig.yaw };
    });
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  expect(await page.evaluate(() => document.pointerLockElement?.id)).toBe("game");
  await page.mouse.move(900, 360, { steps: 10 });
  // Poll: mouse look and swings apply on the next rendered frame, which is slow on CI's software renderer.
  await expect.poll(async () => Math.abs((await read()).yaw), { timeout: 10_000 }).toBeGreaterThan(0.1);
  await expect.poll(async () => (await read()).swings, { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(1500);
  await page.mouse.down({ button: "right" });
  await page.waitForTimeout(60);
  await page.mouse.up({ button: "right" });
  await expect.poll(async () => (await read()).swings, { timeout: 10_000 }).toBe(2);
});
