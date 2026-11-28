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
    timeout: 15_000,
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
