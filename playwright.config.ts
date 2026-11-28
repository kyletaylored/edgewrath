import { defineConfig } from "@playwright/test";

const port = 4173;
const gpuArgs = ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=default", "--enable-unsafe-swiftshader"];

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1280, height: 720 },
    // Locally use the installed Chrome; CI installs Playwright's Chromium.
    channel: process.env.CI ? undefined : "chrome",
    launchOptions: { args: gpuArgs },
  },
  webServer: {
    command: "pnpm --filter @edgewrath/client build && pnpm --filter @edgewrath/client preview",
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
