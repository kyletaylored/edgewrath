// Download the third-party CC0 art EdgeWrath uses, pinned to exact commits (see CREDITS.md).
// Files land in apps/client/.assets/ (gitignored). Vite serves them at /cdn/* in dev/preview;
// scripts/upload-assets.mjs pushes them to R2 for deployed environments.
//
// Usage: node scripts/fetch-assets.mjs [--force]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "apps/client/.assets");
const force = process.argv.includes("--force");

const PACKS = [
  {
    name: "KayKit Character Pack: Adventures 1.0",
    repo: "KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0",
    sha: "672074b73ba276876a19e8816ecdc5241817ab47",
    base: "addons/kaykit_character_pack_adventures",
    dest: "models/kaykit/adventurers",
    files: [
      "Characters/gltf/Barbarian.glb",
      "Characters/gltf/Mage.glb",
      "Characters/gltf/Knight.glb",
      "Characters/gltf/Rogue.glb",
      "Characters/gltf/Rogue_Hooded.glb",
      "Characters/gltf/knight_texture.png",
      "Characters/gltf/rogue_texture.png",
      "Characters/gltf/barbarian_texture.png",
      "Characters/gltf/mage_texture.png",
      ...[
        "sword_1handed",
        "axe_1handed",
        "axe_2handed",
        "shield_round_barbarian",
        "shield_round",
        "staff",
        "wand",
        "crossbow_1handed",
        "dagger",
        "shield_badge",
      ].flatMap((n) => [`Assets/gltf/${n}.gltf`, `Assets/gltf/${n}.bin`]),
      "Assets/gltf/barbarian_texture.png",
      "Assets/gltf/knight_texture.png",
      "Assets/gltf/mage_texture.png",
      "Assets/gltf/rogue_texture.png",
      "LICENSE.txt",
    ],
  },
  {
    name: "KayKit Character Pack: Skeletons 1.0",
    repo: "KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0",
    sha: "15b62b9bad122f72926c10fb14d622c73819fa54",
    base: "addons/kaykit_character_pack_skeletons",
    dest: "models/kaykit/skeletons",
    files: [
      "Characters/gltf/Skeleton_Minion.glb",
      "Characters/gltf/Skeleton_Warrior.glb",
      "Characters/gltf/Skeleton_Rogue.glb",
      "Characters/gltf/Skeleton_Mage.glb",
      "Characters/gltf/skeleton_texture.png",
      ...["Skeleton_Blade", "Skeleton_Axe", "Skeleton_Crossbow", "Skeleton_Staff", "Skeleton_Shield_Small_A"].flatMap(
        (n) => [`Assets/gltf/${n}.gltf`, `Assets/gltf/${n}.bin`],
      ),
      "Assets/gltf/skeleton_texture.png",
      "LICENSE.txt",
    ],
  },
];

const manifest = [];
for (const pack of PACKS) {
  for (const f of pack.files) {
    const url = `https://raw.githubusercontent.com/${pack.repo}/${pack.sha}/${pack.base}/${f}`;
    const rel = `${pack.dest}/${f.replace(/^Characters\/gltf\//, "").replace(/^Assets\/gltf\//, "items/")}`;
    const file = join(out, rel);
    if (!force && existsSync(file)) {
      manifest.push({ path: rel, bytes: readFileSync(file).length });
      continue;
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buf);
    manifest.push({ path: rel, bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") });
    console.log(`fetched ${rel} (${(buf.length / 1024).toFixed(0)} KB)`);
  }
}
writeFileSync(
  join(out, "manifest.json"),
  JSON.stringify({ packs: PACKS.map(({ files, ...p }) => p), files: manifest }, null, 2),
);
const total = manifest.reduce((a, f) => a + f.bytes, 0);
console.log(`${manifest.length} files, ${(total / 1048576).toFixed(1)} MB in apps/client/.assets`);
