// Versioned releases from CHANGELOG.md (Keep a Changelog).
//
//   node scripts/release.mjs <patch|minor|major> [--dry]
//     Moves the Unreleased entries into a dated version section, bumps the root package.json, commits
//     "Release vX.Y.Z" and adds an annotated tag. Nothing is pushed.
//   node scripts/release.mjs <patch|minor|major> --no-tag
//     The same without the tag, for a release that reaches main through a pull request (main only takes PRs).
//   node scripts/release.mjs --tag
//     Once that pull request has merged, on main: tags HEAD as v<package.json version> with its CHANGELOG notes.
//     Push it with `git push origin vX.Y.Z`.
//   node scripts/release.mjs --check
//     Used by `pnpm deploy:production`: passes only when HEAD is the tagged release for package.json's version,
//     the working tree is clean, and CHANGELOG.md has that version's section.
//
// Set RELEASE_TRAILER to append trailer lines (for example a Co-Authored-By) to the release commit.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgPath = join(root, "package.json");
const logPath = join(root, "CHANGELOG.md");
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const noTag = args.includes("--no-tag");

const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
const fail = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(1);
};

const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const log = readFileSync(logPath, "utf8");
const clean = git("status", "--porcelain") === "";

function unreleasedBody(text) {
  const m = /^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|^\[Unreleased\]:)/m.exec(text);
  return m ? m[1].trim() : "";
}

/** The notes under `## [version]`, up to the next version heading or the compare links. */
function versionBody(text, version) {
  const head = `## [${version}]`;
  const start = text.split("\n").findIndex((l) => l.startsWith(head));
  if (start < 0) return "";
  const lines = text.split("\n").slice(start + 1);
  const end = lines.findIndex((l) => l.startsWith("## [") || l.startsWith("[Unreleased]:"));
  return (end < 0 ? lines : lines.slice(0, end)).join("\n").trim();
}

if (args.includes("--tag")) {
  const tag = `v${pkg.version}`;
  const notes = versionBody(log, pkg.version);
  if (!notes) fail(`CHANGELOG.md has no notes for ${pkg.version}`);
  if (git("tag", "--list", tag)) fail(`${tag} already exists`);
  if (!clean) fail("the working tree has uncommitted changes");
  git("tag", "-a", tag, "-m", `EdgeWrath ${tag}\n\n${notes}`);
  console.log(`release: tagged ${tag} at ${git("rev-parse", "--short", "HEAD")}. Push it with: git push origin ${tag}`);
  process.exit(0);
}

if (args.includes("--check")) {
  const tag = `v${pkg.version}`;
  let tagged = "";
  try {
    tagged = git("rev-list", "-n", "1", tag);
  } catch {
    fail(`no tag ${tag}. Cut a release first: pnpm release <patch|minor|major>`);
  }
  if (tagged !== git("rev-parse", "HEAD")) {
    const ahead = git("rev-list", "--count", `${tag}..HEAD`);
    fail(`HEAD is ${ahead} commit(s) past ${tag}. Cut a release first: pnpm release <patch|minor|major>`);
  }
  if (!clean) fail("the working tree has uncommitted changes");
  if (!log.includes(`## [${pkg.version}]`)) fail(`CHANGELOG.md has no section for ${pkg.version}`);
  console.log(`release: deploying ${tag}`);
  process.exit(0);
}

const kind = args.find((a) => ["patch", "minor", "major"].includes(a));
if (!kind) fail("usage: node scripts/release.mjs <patch|minor|major> [--dry] [--no-tag] | --tag | --check");
if (!clean && !dry) fail("commit or stash your changes first");
const body = unreleasedBody(log);
if (!body) fail("CHANGELOG.md has nothing under [Unreleased]");

const [maj, min, pat] = pkg.version.split(".").map(Number);
const next =
  kind === "major" ? `${maj + 1}.0.0` : kind === "minor" ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;
const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

let out = log.replace(/^## \[Unreleased\][^\n]*\n/m, `## [Unreleased]\n\n## [${next}] - ${date}\n`);
// Compare links at the bottom: Unreleased now starts from the new tag.
const link = /^\[Unreleased\]: (.*)\/compare\/v[\d.]+\.\.\.HEAD$/m.exec(out);
if (link) {
  const base = link[1];
  out = out.replace(
    link[0],
    `[Unreleased]: ${base}/compare/v${next}...HEAD\n[${next}]: ${base}/compare/v${pkg.version}...v${next}`,
  );
}

console.log(`release: ${pkg.version} → ${next} (${date})\n\n${body}\n`);
if (dry) process.exit(0);

pkg.version = next;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
writeFileSync(logPath, out);
git("add", "package.json", "CHANGELOG.md");
const trailer = process.env.RELEASE_TRAILER ? `\n\n${process.env.RELEASE_TRAILER}` : "";
git("commit", "-q", "-m", `Release v${next}\n\n${body}${trailer}`);
if (noTag) {
  console.log(`release: committed v${next} without a tag. After it merges, on main: node scripts/release.mjs --tag`);
  process.exit(0);
}
git("tag", "-a", `v${next}`, "-m", `EdgeWrath v${next}\n\n${body}`);
console.log(`release: committed and tagged v${next}. Push with: git push --follow-tags`);
