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
