// End-to-end horde run: dev login → character → HordeRun (dev start at a wave) → stand still until
// the run ends → server-paid gold/XP/drops. Usage: node scripts/smoke-horde.mjs [base] [startWave]
const base = process.argv[2] ?? "http://localhost:8787";
const startWave = Number(process.argv[3] ?? 20);
const ws = base.replace(/^http/, "ws");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const login = await fetch(`${base}/api/auth/dev`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: `horde${Date.now().toString(36)}` }),
});
const cookie = login.headers.get("set-cookie").split(";")[0];
const api = (p, init = {}) =>
  fetch(`${base}${p}`, { ...init, headers: { "Content-Type": "application/json", Cookie: cookie } }).then((r) =>
    r.json(),
  );
const ch = (
  await api("/api/characters", {
    method: "POST",
    body: JSON.stringify({ name: "Hordey", cls: "barbarian", trait: "gymRat", armor: "light" }),
  })
).character;
const before = await api("/api/me");
log("character", ch.id, "gold", before.wallet.gold);

const room = `h${Date.now().toString(36)}`;
const sock = new WebSocket(`${ws}/parties/horde-run/${room}`, { headers: { Cookie: cookie } });
let seq = 0;
let snaps = 0;
let maxFighters = 0;
let lastWave = 0;
const msgs = [];
let boss = null;
sock.addEventListener("open", () =>
  sock.send(JSON.stringify({ t: "hello", v: 1, loadout: ch.resolved, characterId: ch.id, startWave })),
);
sock.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.t === "snap") {
    snaps++;
    maxFighters = Math.max(maxFighters, m.state.fighters.length);
    lastWave = m.state.horde?.wave ?? lastWave;
    const b = m.state.fighters[m.state.horde?.bossId];
    if (b) boss = m.state.loadouts[b.loadout]?.enemy;
    return;
  }
  msgs.push(m);
});
const pump = setInterval(
  () =>
    sock.readyState === 1 &&
    sock.send(JSON.stringify({ t: "input", frames: [{ seq: ++seq, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0 }] })),
  33,
);
const deadline = Date.now() + 120_000;
while (!msgs.some((m) => m.t === "rewards") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
clearInterval(pump);
log("snaps", snaps, "max fighters", maxFighters, "wave", lastWave, "boss seen", boss);
log("messages", JSON.stringify(msgs.filter((m) => m.t !== "pong")));
const after = await api("/api/me");
log(
  "gold",
  before.wallet.gold,
  "→",
  after.wallet.gold,
  "level",
  after.characters[0].level,
  "materials",
  JSON.stringify(after.wallet.materials),
);
sock.close();
process.exit(0);
