import { expect, test } from "@playwright/test";

test("menu footer: version, About with credits, and an offline Report a problem dialog", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // Offline: no API, so reports fall back to the GitHub issue form.
  await page.route("**/api/**", (r) => r.abort());
  // Stand-in for GitHub so the popup keeps the prefilled URL (the real site redirects to its login page).
  await page.context().route("https://github.com/**", (r) => r.fulfill({ body: "GitHub" }));
  await page.goto("/?menu");
  await expect(page.locator(".main-menu")).toBeVisible();

  // The version sits in the menu layout, not floating over it.
  await expect(page.locator("#mm-ver")).toHaveText(/^v\d+\.\d+\.\d+(\+\d+)?(-dirty)? · [0-9a-f]{7,} · .+ UTC/);
  await expect(page.locator("#build, #bug")).toHaveCount(0);

  await page.click("#mm-about");
  const about = page.locator(".modal");
  await expect(about).toContainText("About EdgeWrath");
  await expect(about).toContainText("KayKit");
  await page.keyboard.press("Escape");
  await expect(page.locator(".modal")).toHaveCount(0);

  await page.click("#mm-report");
  const report = page.locator(".modal");
  await expect(report).toContainText("Report a problem");
  await page.click('[data-kind="feature"]');
  await expect(page.locator('[data-kind="feature"]')).toHaveAttribute("aria-pressed", "true");
  // Typing (spaces included) goes to the field, not the game or the menu behind it.
  await page.click("#rp-title");
  await page.keyboard.type("Axe points backwards");
  await expect(page.locator("#rp-title")).toHaveValue("Axe points backwards");
  await expect(page.locator("#rp-send")).toHaveText("Open on GitHub");
  const popup = page.waitForEvent("popup");
  await page.click("#rp-send");
  const url = new URL((await popup).url());
  expect(url.pathname).toBe("/kyletaylored/edgewrath/issues/new");
  expect(url.searchParams.get("title")).toBe("[Feature] Axe points backwards");
  expect(errors.filter((e) => !e.includes("ERR_FAILED"))).toEqual([]);
});

test("report from admin and non-main menus keeps the screen open and captures the visible menu UI", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  const submitted: { context: { mode: string; details: string[] }; shotBytes: number }[] = [];
  await page.route("**/api/config", (r) =>
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        discord: false,
        google: false,
        password: true,
        reports: true,
        email: false,
        devLogin: false,
      }),
    }),
  );
  await page.route("**/api/session", (r) =>
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        config: { online: true, reports: true, devLogin: false, google: false, discord: false, email: false },
        me: {
          account: {
            id: "acc_adm1",
            name: "AdminSecretName",
            username: "adminsecretname",
            email: "admin-secret@example.com",
            pendingEmail: null,
            role: "admin",
            kind: "account",
            hasPassword: true,
            google: false,
            discord: false,
            needsUsername: false,
            avatar: null,
            createdAt: 1700000000000,
          },
          wallet: { gold: 250, materials: {} },
          characters: [],
          stash: [],
          rating: null,
        },
      }),
    }),
  );
  await page.route("**/api/admin/accounts**", (r) =>
    r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        total: 1,
        accounts: [
          {
            id: "acc_plr9",
            name: "PlayerSecretHandle",
            username: "playersecrethandle",
            email: "player-secret@example.com",
            role: "player",
            kind: "account",
            hasPassword: true,
            google: false,
            discord: false,
            characters: 2,
            gold: 100,
            suspended: false,
            lastSeenAt: 1700000000000,
            createdAt: 1700000000000,
          },
        ],
      }),
    }),
  );
  await page.route("**/api/reports", async (r) => {
    const body = r.request().postDataBuffer() ?? Buffer.alloc(0);
    const text = body.toString("latin1");
    const ctxMatch = /name="context"\r\n\r\n(\{[^\r\n]+\})/.exec(text);
    const pngSig = "\x89PNG\r\n\x1a\n";
    const pngIdx = text.indexOf(pngSig);
    submitted.push({
      context: ctxMatch ? (JSON.parse(ctxMatch[1]) as { mode: string; details: string[] }) : { mode: "", details: [] },
      shotBytes: pngIdx >= 0 ? body.length - pngIdx : 0,
    });
    await r.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ number: 99, url: "https://github.com/kyletaylored/edgewrath/issues/99" }),
    });
  });

  await page.goto("/?menu");
  await expect(page.locator(".main-menu")).toBeVisible();

  // Navigate to Account -> Admin and open Report a problem without returning to the main menu.
  await page.click("#ac-account");
  await expect(page.locator(".flow.account")).toBeVisible();
  await page.click("#ap-admin");
  await expect(page.locator(".flow.admin")).toBeVisible();
  await expect(page.locator("table.accounts")).toContainText("acc_plr9");
  await expect(page.locator(".flow.admin [data-redact]")).toHaveCount(2);

  await page.click(".flow.admin [data-report]");
  await expect(page.locator(".modal")).toContainText("Report a problem");
  await expect(page.locator(".flow.admin")).toBeVisible();
  await expect(page.locator("#rp-shot")).toBeChecked();

  // Verify the attached screenshot drew the dark left menu panel with bright UI ink over the 3D background.
  const panelPainted = await page.evaluate(async () => {
    const img = document.querySelector<HTMLImageElement>("#rp-shot-img");
    if (!img) return { loaded: false, inkPixels: 0, width: 0 };
    if (!img.complete) {
      await new Promise<void>((res) => {
        img.onload = () => res();
        img.onerror = () => res();
      });
    }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    if (!ctx || c.width === 0 || c.height === 0) return { loaded: false, inkPixels: 0, width: c.width };
    ctx.drawImage(img, 0, 0);
    // Sample the upper-left panel header region where "Admin" and controls sit over dark --bg-1/#161513.
    const sampleW = Math.min(260, Math.floor(c.width * 0.32));
    const sampleH = Math.min(180, Math.floor(c.height * 0.35));
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let darkBg = 0;
    let brightInk = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      if (r >= 15 && r <= 32 && g >= 14 && g <= 30 && b >= 12 && b <= 28) darkBg++;
      if (r > 180 && g > 170 && b > 155) brightInk++;
    }
    return { loaded: true, darkBg, brightInk, width: c.width };
  });
  expect(panelPainted.loaded).toBe(true);
  expect(panelPainted.width).toBeGreaterThan(200);
  expect(panelPainted.darkBg).toBeGreaterThan(500);
  expect(panelPainted.brightInk).toBeGreaterThan(20);

  await page.fill("#rp-title", "Admin filter glitch");
  await page.click("#rp-send");
  await expect(page.locator(".modal")).toContainText("issue #99");
  await page.click("#rp-done");
  // Still on the Admin screen after closing the report modal.
  await expect(page.locator(".flow.admin")).toBeVisible();
  expect(submitted[0]?.context).toMatchObject({ mode: "Menus", details: ["Screen: admin"] });
  expect(submitted[0]?.shotBytes).toBeGreaterThan(1000);

  // Navigate to another non-main menu (Create character) and open Report a problem without returning to main menu.
  await page.click("#ad-back");
  await page.click("#ap-back");
  await page.click("#mm-new");
  await expect(page.locator(".flow.create")).toBeVisible();
  await page.click(".flow.create [data-report]");
  await expect(page.locator(".modal")).toContainText("Report a problem");
  await page.click('[data-kind="bug"]');
  await page.fill("#rp-title", "Create screen overlap");
  await page.click("#rp-send");
  await expect(page.locator(".modal")).toContainText("issue #99");
  await page.click("#rp-done");
  await expect(page.locator(".flow.create")).toBeVisible();
  expect(submitted[1]?.context).toMatchObject({ mode: "Menus", details: ["Screen: create"] });
  expect(submitted[1]?.shotBytes).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

test("title screen subtitle fits desktop and narrow viewports and navigates to the main menu", async ({ page }) => {
  await page.route("**/api/**", (r) => r.abort());
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/");
  const tagline = page.locator(".splash .tagline");
  await expect(tagline).toHaveText("Arcane spells, sharp steel, and duels with a twist.");
  const narrowBox = await tagline.boundingBox();
  expect(narrowBox).not.toBeNull();
  expect(narrowBox?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((narrowBox?.x ?? 0) + (narrowBox?.width ?? 999)).toBeLessThanOrEqual(360);

  await page.setViewportSize({ width: 1280, height: 720 });
  const wideBox = await tagline.boundingBox();
  expect(wideBox).not.toBeNull();
  expect((wideBox?.x ?? 0) + (wideBox?.width ?? 9999)).toBeLessThanOrEqual(1280);

  await page.keyboard.press("Space");
  await expect(page.locator(".main-menu")).toBeVisible();
});
