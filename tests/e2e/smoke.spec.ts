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

function stubKayKitGltf(nodeName: string, rig = false): string {
  const verts = new Float32Array([0, 0, 0, 0.2, 0, 0, 0, 1.85, 0]);
  const uri = `data:application/octet-stream;base64,${Buffer.from(verts.buffer).toString("base64")}`;
  const nodes = rig
    ? [
        { name: "Rig", children: [1, 2, 3] },
        { name: "Body", mesh: 0 },
        // KayKit grip frame: slot +Y forward, slot +X up in left hand and down in right (180° around +Y).
        { name: "handslot.l", translation: [0.35, 1, 0], rotation: [-0.5, -0.5, 0.5, 0.5] },
        { name: "handslot.r", translation: [-0.35, 1, 0], rotation: [-0.5, 0.5, -0.5, 0.5] },
      ]
    : [{ name: nodeName, mesh: 0 }];
  return JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes: [{ name: nodeName, primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ uri, byteLength: verts.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: verts.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [0.2, 1.85, 0] }],
  });
}

function stubKayKitGlb(json: string): Buffer {
  const padded = json.padEnd(Math.ceil(json.length / 4) * 4, " ");
  const body = Buffer.from(padded, "utf8");
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + body.length, 8);
  head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, body]);
}

test("axe orientation matches in left and right hands in character preview and combat, with greataxe intact", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.route("**/api/**", (r) => r.abort());
  // CI runners do not check out gitignored KayKit assets; serve minimal glTF/GLB rigs with the same slot transforms.
  let useStubCdn: boolean | null = null;
  const rigGlb = stubKayKitGlb(stubKayKitGltf("Body", true));
  await page.route("**/cdn/**", async (route) => {
    const url = new URL(route.request().url()).pathname;
    if (useStubCdn === null) {
      const probe = await route.fetch();
      if (url === "/cdn/manifest.json") {
        const data = (await probe.json().catch(() => ({ files: [] }))) as { files?: unknown[] };
        useStubCdn = !Array.isArray(data.files) || data.files.length === 0;
        if (!useStubCdn) {
          await route.fulfill({ response: probe });
          return;
        }
      } else if (probe.ok()) {
        useStubCdn = false;
        await route.fulfill({ response: probe });
        return;
      } else {
        useStubCdn = true;
      }
    }
    if (!useStubCdn) {
      await route.continue();
      return;
    }
    if (url === "/cdn/manifest.json") {
      await route.fulfill({ contentType: "application/json", body: '{"files":["stub"]}' });
      return;
    }
    if (url.endsWith(".glb")) {
      await route.fulfill({ contentType: "model/gltf-binary", body: rigGlb });
      return;
    }
    if (url.endsWith(".gltf")) {
      const base =
        url
          .split("/")
          .pop()
          ?.replace(/\.gltf$/, "") ?? "item";
      await route.fulfill({ contentType: "model/gltf+json", body: stubKayKitGltf(base) });
      return;
    }
    await route.abort();
  });

  await page.goto("/?menu");
  await expect(page.locator(".main-menu")).toBeVisible();

  const measureDualAxes = () =>
    page.evaluate(() => {
      type SceneLike = {
        meshes: {
          name: string;
          computeWorldMatrix(force?: boolean): { m: Float32Array };
        }[];
        animationGroups: { targetedAnimations: { animation: { enableBlending: boolean } }[] }[];
      };
      const h = (
        window as unknown as {
          __edgewrath: {
            engine: { scenes: SceneLike[] };
            session: {
              preview?: { fighter: { action: unknown }; showcase: number } | null;
              showCharacter(l: unknown, setIndex: number, side: string): void;
            };
          };
        }
      ).__edgewrath;
      if (h.session.preview) {
        h.session.preview.fighter.action = null;
        h.session.preview.showcase = 10;
      }
      const scene = h.engine.scenes[0];
      if (!scene) return null;
      for (const g of scene.animationGroups) {
        for (const ta of g.targetedAnimations) ta.animation.enableBlending = false;
      }
      const left = scene.meshes.find((m) => m.name.includes("handslot.l_axe_axe_1handed"));
      const right = scene.meshes.find((m) => m.name.includes("handslot.r_axe_axe_1handed"));
      if (!left || !right) return null;
      const bladeDir = (mesh: (typeof scene.meshes)[number]) => {
        const m = mesh.computeWorldMatrix(true).m;
        const tx = (x: number, y: number, z: number) =>
          [
            x * (m[0] ?? 0) + y * (m[4] ?? 0) + z * (m[8] ?? 0) + (m[12] ?? 0),
            x * (m[1] ?? 0) + y * (m[5] ?? 0) + z * (m[9] ?? 0) + (m[13] ?? 0),
            x * (m[2] ?? 0) + y * (m[6] ?? 0) + z * (m[10] ?? 0) + (m[14] ?? 0),
          ] as const;
        // In axe_1handed.gltf, the blade edge is at x = -0.589 and the back of the head is at x = +0.125.
        const blade = tx(-0.589, 0.75, 0);
        const poll = tx(0.125, 0.75, 0);
        const dx = blade[0] - poll[0];
        const dy = blade[1] - poll[1];
        const dz = blade[2] - poll[2];
        const len = Math.hypot(dx, dy, dz) || 1;
        return { x: dx / len, y: dy / len, z: dz / len };
      };
      const l = bladeDir(left);
      const r = bladeDir(right);
      return { leftY: l.y, rightY: r.y };
    });

  // 1. Character preview: equip an axe in both hands.
  await page.evaluate(() => {
    const h = (
      window as unknown as {
        __edgewrath: { session: { showCharacter(l: unknown, setIndex: number, side: string): void } };
      }
    ).__edgewrath;
    h.session.showCharacter({ cls: "barbarian", armor: "light", sets: [["axe", "axe"]] }, 0, "center");
  });
  await expect.poll(measureDualAxes, { timeout: 20_000 }).not.toBeNull();
  const preview = await measureDualAxes();
  expect(preview).not.toBeNull();
  // Both hands point the axe blade upward (never downward into the ground), matching across the body's mirror plane.
  expect(preview?.leftY ?? 0).toBeGreaterThan(0.25);
  expect(preview?.rightY ?? 0).toBeGreaterThan(0.25);
  expect(Math.abs((preview?.leftY ?? 0) - (preview?.rightY ?? 0))).toBeLessThan(0.25);

  // 2. Two-handed greataxe in character preview (2H_Melee_Idle) and during combat.
  const measureGreataxe = () =>
    page.evaluate(() => {
      type SceneLike = {
        meshes: { name: string; computeWorldMatrix(force?: boolean): { m: Float32Array } }[];
      };
      const scene = (window as unknown as { __edgewrath: { engine: { scenes: SceneLike[] } } }).__edgewrath.engine
        .scenes[0];
      const ga = scene?.meshes.find((m) => m.name.includes("handslot.r_greataxe_axe_2handed"));
      if (!ga) return null;
      const m = ga.computeWorldMatrix(true).m;
      const tipY = 1.2 * (m[5] ?? 0) + (m[13] ?? 0);
      const gripY = m[13] ?? 0;
      const bladeSpan = Math.hypot(1.24 * (m[0] ?? 0), 1.24 * (m[1] ?? 0), 1.24 * (m[2] ?? 0));
      return { tipAboveGrip: tipY - gripY, bladeSpan };
    });
  await page.evaluate(() => {
    const h = (
      window as unknown as {
        __edgewrath: { session: { showCharacter(l: unknown, setIndex: number, side: string): void } };
      }
    ).__edgewrath;
    h.session.showCharacter({ cls: "barbarian", armor: "light", sets: [["greataxe", "greataxe"]] }, 0, "center");
  });
  await expect.poll(measureGreataxe, { timeout: 15_000 }).not.toBeNull();
  const gaPreview = await measureGreataxe();
  expect(gaPreview?.bladeSpan ?? 0).toBeGreaterThan(0.5);

  // 3. In combat: verify dual axes in set 1 and greataxe in set 2.
  await page.goto("/?autostart=offline&seed=7&ai=dummy&training&cls=barbarian");
  await waitForFight(page);
  await page.evaluate(() => {
    const h = (
      window as unknown as {
        __edgewrath: { state(): { fighters: { loadout: { sets: (string | null)[][] } }[] } | null };
      }
    ).__edgewrath;
    const f = h.state()?.fighters[0];
    if (f)
      f.loadout.sets = [
        ["axe", "axe"],
        ["greataxe", "greataxe"],
      ];
  });
  await expect.poll(measureDualAxes, { timeout: 15_000 }).not.toBeNull();
  const combat = await measureDualAxes();
  expect(combat?.leftY ?? 0).toBeGreaterThan(0.25);
  expect(combat?.rightY ?? 0).toBeGreaterThan(0.25);
  expect(Math.abs((combat?.leftY ?? 0) - (combat?.rightY ?? 0))).toBeLessThan(0.25);

  await page.evaluate(() => {
    const h = (
      window as unknown as {
        __edgewrath: { state(): { fighters: { setIndex: number }[] } | null };
      }
    ).__edgewrath;
    const f = h.state()?.fighters[0];
    if (f) f.setIndex = 1;
  });
  await expect.poll(measureGreataxe, { timeout: 15_000 }).not.toBeNull();
  const gaCombat = await measureGreataxe();
  expect(gaCombat?.bladeSpan ?? 0).toBeGreaterThan(0.5);

  if (!useStubCdn) {
    useStubCdn = true;
    await page.goto("/?menu");
    await expect(page.locator(".main-menu")).toBeVisible();
    await page.evaluate(() => {
      const h = (
        window as unknown as {
          __edgewrath: { session: { showCharacter(l: unknown, setIndex: number, side: string): void } };
        }
      ).__edgewrath;
      h.session.showCharacter({ cls: "barbarian", armor: "light", sets: [["axe", "axe"]] }, 0, "center");
    });
    await expect.poll(measureDualAxes, { timeout: 15_000 }).not.toBeNull();
    const stubPreview = await measureDualAxes();
    expect(stubPreview?.leftY ?? 0).toBeGreaterThan(0.25);
    expect(stubPreview?.rightY ?? 0).toBeGreaterThan(0.25);
  }
  expect(errors.filter((e) => !e.includes("ERR_FAILED"))).toEqual([]);
});
