import { execSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { defineConfig, type Plugin } from "vite";

const ASSET_DIR = join(import.meta.dirname, ".assets");
const TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".json": "application/json",
  ".txt": "text/plain",
};

/**
 * Serves /cdn/* from apps/client/.assets (filled by `pnpm assets:fetch`) in dev and preview,
 * mirroring what the realtime Worker serves from R2 when deployed. /cdn/manifest.json always
 * answers with JSON so the client can probe without 404 noise.
 */
function cdn(): Plugin {
  const handler = (url: string | undefined, res: ServerResponse, next: () => void) => {
    if (!url?.startsWith("/cdn/")) return next();
    const rel = normalize(decodeURIComponent(url.slice(5).split("?")[0] ?? "")).replace(/^(\.\.[/\\])+/, "");
    const file = join(ASSET_DIR, rel);
    if (!file.startsWith(ASSET_DIR)) return next();
    if (existsSync(file) && statSync(file).isFile()) {
      res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.end(readFileSync(file));
      return;
    }
    if (rel === "manifest.json") {
      res.setHeader("Content-Type", "application/json");
      res.end('{"files":[]}');
      return;
    }
    res.statusCode = 404;
    res.end();
  };
  return {
    name: "edgewrath-cdn",
    configureServer(server) {
      server.middlewares.use((req, res, next) => handler(req.url, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => handler(req.url, res, next));
    },
  };
}

/** Build stamp: release version from the root package.json, git position past the last tag, and build time. */
function buildInfo() {
  const root = join(import.meta.dirname, "../..");
  const version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
  const git = (cmd: string) => {
    try {
      return execSync(cmd, { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
    } catch {
      return "";
    }
  };
  // e.g. "v0.6.0-3-g3575196-dirty": commits since the release tag, short sha, uncommitted changes.
  const describe = git(`git describe --tags --match "v*" --always --dirty`);
  const m = /^v[\d.]+-(\d+)-g[0-9a-f]+/.exec(describe);
  return {
    version,
    ahead: m ? Number(m[1]) : 0,
    sha: git("git rev-parse --short HEAD"),
    dirty: describe.endsWith("-dirty"),
    time: new Date().toISOString(),
  };
}

// During `pnpm dev`, proxy realtime traffic to a local `wrangler dev` (port 8787).
export default defineConfig({
  plugins: [cdn()],
  define: { __BUILD__: JSON.stringify(buildInfo()) },
  server: {
    port: 5173,
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true },
      "/api": { target: "http://localhost:8787" },
    },
  },
  preview: {
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true },
      "/api": { target: "http://localhost:8787" },
    },
  },
  build: {
    target: "es2022",
    // Two pages: the game, and the field guide at /docs.
    rolldownOptions: {
      input: { main: join(import.meta.dirname, "index.html"), docs: join(import.meta.dirname, "docs/index.html") },
    },
    chunkSizeWarningLimit: 4000,
  },
});
