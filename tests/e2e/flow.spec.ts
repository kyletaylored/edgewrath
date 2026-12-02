import { expect, type Page, test } from "@playwright/test";

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

type Hooks = {
  __edgewrath: {
    session: { active: { aiMode?: string } | null };
    state(): {
      match: { phase: string };
      fighters: { loadout: { cls: string; armor: string; sets: (string | null)[][] } }[];
    } | null;
  };
};

test("splash → new character → gear → mode wizard → match", async ({ page }) => {
  const errors = watchErrors(page);
  // Offline guest path: no API (local saves, every item available).
  await page.route("**/api/**", (r) => r.abort());
  await page.goto("/");
  await expect(page.locator(".splash .press")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator(".main-menu")).toBeVisible();

  // First run: New Character is the primary action and focused.
  await expect(page.locator("#mm-load")).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(page.locator(".class-detail h3")).toContainText("Barbarian");

  // Arrow right moves focus to the Sorcerer card, which selects it.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".class-detail h3")).toContainText("Sorcerer");
  await expect(page.locator(".class-detail")).toContainText("Health");
  await page.fill("#cr-name", "Pip the Lukewarm");
  await page.click("#cr-next");

  // Gear: put heavy armor on and a greataxe in set 1.
  await expect(page.locator(".equip-panel")).toBeVisible();
  await page.click(".gslot[data-slot=armor]");
  await page.click('.inv[data-armor="armor:heavy"]');
  await page.click('.gslot[data-hand="1"]');
  await page.click('.inv[data-item="item:greataxe"]');
  await expect(page.locator('.gslot[data-hand="0"]')).toContainText("The Overcompensator");
  await page.hover('.inv[data-item="item:greataxe"]');
  await expect(page.locator(".detail")).toContainText("Not proficient");
  await page.click("#gr-save");

  // Wizard: Training → setup → ready → begin.
  await expect(page.locator(".modes")).toBeVisible();
  await page.click('.mode[data-mode="training"]');
  await expect(page.locator(".opp-row")).toBeVisible();
  await page.click("#wz-next");
  await expect(page.locator(".summary")).toContainText("Pip the Lukewarm");
  await page.click("#wz-go");

  await page.waitForFunction(() => (window as unknown as Hooks).__edgewrath.state()?.match.phase === "fighting", null, {
    timeout: 45_000,
  });
  const me = await page.evaluate(() => (window as unknown as Hooks).__edgewrath.state()?.fighters[0]?.loadout);
  expect(me?.cls).toBe("sorcerer");
  expect(me?.armor).toBe("heavy");
  expect(me?.sets[0]).toEqual(["greataxe", "greataxe"]);

  // The character was saved: it shows up in Load Character.
  await page.goto("/?menu");
  await expect(page.locator("#mm-continue")).toContainText("Pip the Lukewarm");
  await page.click("#mm-load");
  await expect(page.locator(".slot[data-id]")).toHaveCount(1);
  expect(errors.filter((e) => !e.includes("net::ERR_FAILED"))).toEqual([]);
});

test("duel match setup includes a dedicated difficulty step, preserves selection across steps, and applies it", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.route("**/api/**", (r) => r.abort());
  await page.goto("/?menu");
  await expect(page.locator(".main-menu")).toBeVisible();

  await page.click("#mm-new");
  await page.fill("#cr-name", "Bram the Bold");
  await page.click("#cr-next");
  await expect(page.locator(".equip-panel")).toBeVisible();
  await page.click("#gr-save");

  // Step 1 (Mode): Duel the AI stepper shows Mode, Setup, Difficulty, Ready.
  await expect(page.locator(".stepper")).toContainText("Mode");
  await expect(page.locator(".stepper")).toContainText("Setup");
  await expect(page.locator(".stepper")).toContainText("Difficulty");
  await expect(page.locator(".stepper")).toContainText("Ready");

  await page.click('.mode[data-mode="duel"]');
  // Step 2 (Setup): Opponent and Opponent armor.
  await expect(page.locator(".stepper li.on")).toContainText("Setup");
  await page.click('.opp[data-opp="paladin"]');
  await page.click("#wz-next");

  // Step 3 (Difficulty): Easy, Medium, Hard with Medium selected by default.
  await expect(page.locator(".stepper li.on")).toContainText("Difficulty");
  await expect(page.locator('.diff[data-ai="easy"]')).toContainText("Easy");
  await expect(page.locator('.diff[data-ai="sparring"]')).toContainText("Medium");
  await expect(page.locator('.diff[data-ai="brawler"]')).toContainText("Hard");
  await expect(page.locator('.diff[data-ai="sparring"]')).toHaveAttribute("aria-pressed", "true");

  // Pick Hard, navigate Back to Setup and forward again to verify selection is preserved.
  await page.click('.diff[data-ai="brawler"]');
  await expect(page.locator('.diff[data-ai="brawler"]')).toHaveClass(/selected/);
  await expect(page.locator('.diff[data-ai="brawler"]')).toHaveAttribute("aria-pressed", "true");
  await page.click("#wz-back");
  await expect(page.locator(".stepper li.on")).toContainText("Setup");
  await page.click("#wz-next");
  await expect(page.locator(".stepper li.on")).toContainText("Difficulty");
  await expect(page.locator('.diff[data-ai="brawler"]')).toHaveAttribute("aria-pressed", "true");

  // Also test Easy and advance to Ready (step 4), then Back and forward again.
  await page.click('.diff[data-ai="easy"]');
  await page.click("#wz-next");
  await expect(page.locator(".stepper li.on")).toContainText("Ready");
  await expect(page.locator(".summary .vs")).toContainText("Easy");
  await page.click("#wz-back");
  await expect(page.locator(".stepper li.on")).toContainText("Difficulty");
  await expect(page.locator('.diff[data-ai="easy"]')).toHaveAttribute("aria-pressed", "true");
  await page.click("#wz-next");
  await page.click("#wz-go");

  await page.waitForFunction(() => (window as unknown as Hooks).__edgewrath.state()?.match.phase === "fighting", null, {
    timeout: 45_000,
  });
  const aiMode = await page.evaluate(() => (window as unknown as Hooks).__edgewrath.session.active?.aiMode);
  expect(aiMode).toBe("easy");
  expect(errors.filter((e) => !e.includes("net::ERR_FAILED"))).toEqual([]);
});
