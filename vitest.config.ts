import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "workers/realtime/test/**/*.test.ts"],
        },
      },
      "workers/api/vitest.config.ts",
    ],
  },
});
