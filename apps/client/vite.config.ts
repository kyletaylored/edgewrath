import { defineConfig } from "vite";

// During `pnpm dev`, proxy realtime traffic to a local `wrangler dev` (port 8787).
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true },
      "/api": { target: "http://localhost:8787" },
    },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4000,
  },
});
