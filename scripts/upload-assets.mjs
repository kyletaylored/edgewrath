// Upload apps/client/.assets/** to the R2 bucket that backs /cdn/* (run `pnpm assets:fetch` first).
// Usage: node scripts/upload-assets.mjs --env dev [--local]
//   --local uploads into the local `wrangler dev` state (.wrangler/state) instead of Cloudflare.
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "apps/client/.assets");
const args = process.argv.slice(2);
const env = args[args.indexOf("--env") + 1] ?? "dev";
const local = args.includes("--local");
const bucket = env === "production" ? "edgewrath-assets" : "edgewrath-assets-dev";
const wrangler = join(root, "workers/realtime/node_modules/wrangler/bin/wrangler.js");

const TYPES = {
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  png: "image/png",
  json: "application/json",
  txt: "text/plain",
};

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(src);
// Upload the manifest last so clients only see the asset tree once it's complete.
files.sort((a, b) => (a.endsWith("manifest.json") ? 1 : b.endsWith("manifest.json") ? -1 : a.localeCompare(b)));
for (const file of files) {
  const key = relative(src, file).replace(/\\/g, "/");
  const type = TYPES[key.split(".").pop()] ?? "application/octet-stream";
  const target = local ? ["--local", "--persist-to", join(root, ".wrangler/state")] : ["--remote"];
  execFileSync(
    process.execPath,
    [wrangler, "r2", "object", "put", `${bucket}/${key}`, "--file", file, "--content-type", type, ...target],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  console.log(`${local ? "local" : bucket}: ${key}`);
}
console.log(`uploaded ${files.length} files`);
