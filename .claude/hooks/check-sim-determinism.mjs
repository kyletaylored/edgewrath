// Claude Code PostToolUse hook: blocks nondeterministic APIs inside packages/sim/src/.
// Reads hook JSON payload from stdin. Exits 2 with feedback on stderr if a forbidden call is found.
import { readFileSync } from "node:fs";

const FORBIDDEN = [
  { name: "Math.random()", pattern: /\bMath\.random\s*\(/ },
  { name: "Date.now()", pattern: /\bDate\.now\s*\(/ },
  { name: "new Date()", pattern: /\bnew\s+Date\s*\(/ },
  { name: "performance.now()", pattern: /\bperformance\.now\s*\(/ },
  { name: "crypto.randomUUID()", pattern: /\bcrypto\.randomUUID\s*\(/ },
];

function stripLineComment(line) {
  const idx = line.indexOf("//");
  return idx === -1 ? line : line.slice(0, idx);
}

let raw = "";
try {
  raw = readFileSync(0, "utf8");
} catch {
  process.exit(0);
}

if (!raw.trim()) process.exit(0);

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const filePath = payload?.tool_input?.file_path ?? payload?.tool_input?.path ?? "";
const normalized = String(filePath).replace(/\\/g, "/");

if (!normalized.includes("packages/sim/src/")) {
  process.exit(0);
}

let content = "";
try {
  content = readFileSync(filePath, "utf8");
} catch {
  process.exit(0);
}

const hits = [];
const lines = content.split(/\r?\n/);
for (let i = 0; i < lines.length; i++) {
  const code = stripLineComment(lines[i]);
  for (const rule of FORBIDDEN) {
    if (rule.pattern.test(code)) {
      hits.push(`  line ${i + 1}: ${rule.name} — ${lines[i].trim()}`);
    }
  }
}

if (hits.length > 0) {
  process.stderr.write(
    `${[
      `Determinism violation in ${normalized}:`,
      ...hits,
      "packages/sim/src/ must remain deterministic. Use packages/sim/src/rng.ts instead of wall-clock time or Math.random().",
    ].join("\n")}\n`,
  );
  process.exit(2);
}
