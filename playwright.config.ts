import { defineConfig } from "@playwright/test";

const port = 4173;
const gpuArgs = ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=default", "--enable-unsafe-swiftshader"];
// CI runners have no GPU and render with SwiftShader; EDGEWRATH_SOFTWARE_GL=1 reproduces that locally.
const softwareArgs = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu"];
const software = !!process.env.EDGEWRATH_SOFTWARE_GL;

export default defineConfig({
  testDir: "tests/e2e",
  // Software rendering on CI is slow; give each test room.
  timeout: process.env.CI ? 180_000 : 90_000,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1280, height: 720 },
    // Locally use the installed Chrome; CI uses Playwright's full Chromium (new headless), not the headless shell,
    // which grants pointer lock but reports no mouse movement.
    channel: process.env.CI ? "chromium" : "chrome",
    launchOptions: { args: software ? softwareArgs : gpuArgs },
  },
  webServer: {
    command: "pnpm --filter @edgewrath/client build && pnpm --filter @edgewrath/client preview",
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
