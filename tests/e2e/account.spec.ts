import { expect, type Page, test } from "@playwright/test";

/**
 * M3: signed-in flow against a running realtime + API worker (dev login).
 *   pnpm build; pnpm dev:realtime
 *   EDGEWRATH_API_URL=http://localhost:8787 pnpm test:e2e account
 */
const base = process.env.EDGEWRATH_API_URL;
test.skip(!base, "set EDGEWRATH_API_URL to run the account test");

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !m.text().includes("401") && errors.push(m.text()));
  return errors;
}

test("first visit becomes a guest account with the full economy", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${base}/?menu`);
  await expect(page.locator(".acct")).toContainText("Guest · saved in this browser only");
  await expect(page.locator("#mm-shop")).toBeEnabled();
  const me = await page.evaluate(() => fetch("/api/session").then((r) => r.json()));
  expect(me.me.account.kind).toBe("guest");
  // Reload: same guest (cookie), no second account.
  await page.reload();
  await expect(page.locator(".acct")).toContainText(me.me.account.name);
  expect(errors).toEqual([]);
});

test("a guest creates an account, keeps its gold, signs out and back in", async ({ page }) => {
  const errors = watchErrors(page);
  const user = `pw_${Date.now().toString(36)}`;
  await page.goto(`${base}/?menu`);
  await expect(page.locator(".acct")).toContainText("Guest");
  const guestId = (await page.evaluate(() => fetch("/api/session").then((r) => r.json()))).me.account.id;
  await page.click("#ac-create");
  await page.fill("#si-user", user);
  await page.fill("#si-pass", "e2e-password");
  await page.fill("#si-pass2", "e2e-password");
  await page.click("#si-go");
  await expect(page.locator(".acct")).toContainText(`@${user.toLowerCase()}`);
  expect((await page.evaluate(() => fetch("/api/me").then((r) => r.json()))).account.id).toBe(guestId);

  // The account page: profile, and the password listed as a way to sign in.
  await page.click("#ac-account");
  await expect(page.locator(".flow.account")).toContainText("How you sign in");
  await expect(page.locator(".flow.account")).toContainText(`Username ${user.toLowerCase()}`);
  await page.click("#ap-back");

  await page.click("#ac-out");
  await page.click("#ac-signin");
  await page.fill("#si-user", user);
  await page.fill("#si-pass", "e2e-password");
  await page.press("#si-pass", "Enter");
  await expect(page.locator(".acct")).toContainText(`@${user.toLowerCase()}`);
  expect(errors).toEqual([]);
});

test("dev login → create character with trait → stash gear → shop buy/sell", async ({ page }) => {
  const errors = watchErrors(page);
  const user = `pw${Date.now().toString(36)}`;
  await page.goto(`${base}/?menu&devUser=${user}`);
  await expect(page.locator(".acct")).toContainText(`${user} (dev)`);
  await expect(page.locator(".acct .score")).toContainText("100");

  // Create: Barbarian, Lucky, heavy armor, green.
  await page.click("#mm-new");
  await page.click('.trait[data-trait="lucky"]');
  await page.click('.chip[data-armor="heavy"]');
  await page.click('.swatch[data-tint="2"]');
  await expect(page.locator(".class-detail")).toContainText("Crit · Nat 20");
  await page.fill("#cr-name", "Grog the Server-Backed");
  await page.click("#cr-next");

  // Gear: the stash holds the free starter kit (heavy Iron armor + axe + sword).
  await expect(page.locator(".equip-panel")).toBeVisible();
  await page.click(".gslot[data-slot=armor]");
  await expect(page.locator(".inv[data-armor]")).toHaveCount(2); // none + heavy
  await page.click('.gslot[data-hand="1"]');
  await expect(page.locator(".inv[data-item]:not([data-item=''])")).toHaveCount(2);
  await page.click("#gr-save");
  await expect(page.locator(".modes")).toBeVisible();

  // Shop: buy an Iron greataxe (40 gold), then sell it back for 20.
  await page.click("#wz-back");
  await page.click("#mm-shop");
  await expect(page.locator(".flow.shop")).toBeVisible();
  await page.click('.shopitem[data-sku="item:greataxe:0"]');
  await expect(page.locator(".flow.shop header.with-score .score")).toContainText("60");
  await page.click(".tab[data-tab=sell]");
  const axe = page.locator(".shopitem[data-sell]", { hasText: "Overcompensator" });
  await axe.click();
  await axe.click();
  await expect(page.locator(".flow.shop header.with-score .score")).toContainText("80");

  // Server state agrees.
  const me = await page.evaluate(() => fetch("/api/me").then((r) => r.json()));
  expect(me.wallet.gold).toBe(80);
  expect(me.characters[0].trait).toBe("lucky");
  expect(me.characters[0].resolved.armor).toBe("heavy");
  expect(me.characters[0].appearance.tint).toBe(2);
  expect(errors).toEqual([]);
});
