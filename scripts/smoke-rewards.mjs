// End-to-end: dev login → character → MatchRoom with session cookie → forfeit → server-paid rewards.
// Usage: node scripts/smoke-rewards.mjs [http://localhost:8787]  (needs `pnpm dev:realtime`, takes ~25 s)
const base = process.argv[2] ?? "http://localhost:8787";
const wsBase = base.replace(/^http/, "ws");
const room = `rw${Date.now().toString(36)}`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function login(name) {
  const r = await fetch(`${base}/api/auth/dev`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!r.ok) throw new Error(`login ${r.status} ${await r.text()}`);
  return r.headers.get("set-cookie").split(";")[0];
}
const api = (cookie, path, init = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { "Content-Type": "application/json", Cookie: cookie } }).then(
    async (r) => ({ status: r.status, body: await r.json() }),
  );

async function player(name, cls) {
  const cookie = await login(name);
  const me = (await api(cookie, "/api/me")).body;
  let ch = me.characters[0];
  if (!ch)
    ch = (
      await api(cookie, "/api/characters", {
        method: "POST",
        body: JSON.stringify({ name: `${name} the Test`, cls, trait: "lucky", armor: "light" }),
      })
    ).body.character;
  return { name, cookie, ch, gold0: me.wallet.gold, level0: ch.level };
}

function connect(p) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/parties/match-room/${room}?guest=${p.name}`, { headers: { Cookie: p.cookie } });
    const st = { ws, msgs: [], welcome: null, snaps: 0, seq: 0, lastSnap: null };
    ws.addEventListener("open", () =>
      ws.send(
        JSON.stringify({
          t: "hello",
          v: 1,
          loadout: { cls: "barbarian", armor: "heavy", sets: [["greataxe", "greataxe"]] },
          characterId: p.ch.id,
        }),
      ),
    );
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.t === "snap") {
        st.snaps++;
        st.lastSnap = m;
        return;
      }
      st.msgs.push(m);
      if (m.t === "welcome") resolve(st);
      if (m.t === "error") reject(new Error(m.message));
    });
    ws.addEventListener("error", (e) => reject(e.error ?? new Error("ws error")));
  });
}

const a = await player("alice", "barbarian");
const b = await player("bob", "sorcerer");
log("players", a.ch.id, b.ch.id, "gold", a.gold0, b.gold0);
const ca = await connect(a);
const cb = await connect(b);
log("welcomed", ca.msgs[0], cb.msgs[0]);
// Send neutral inputs for a couple of seconds.
const pump = setInterval(() => {
  for (const c of [ca, cb])
    if (c.ws.readyState === 1)
      c.ws.send(JSON.stringify({ t: "input", frames: [{ seq: ++c.seq, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0 }] }));
}, 33);
await new Promise((r) => setTimeout(r, 2500));
const f = ca.lastSnap.state.fighters;
log(
  "snaps",
  ca.snaps,
  "server loadouts:",
  JSON.stringify(
    f.map((x) => ({ cls: x.loadout.cls, armor: x.loadout.armor, trait: x.loadout.trait, set0: x.loadout.sets[0] })),
  ),
);
log("bob disconnects; waiting 20 s grace for the forfeit...");
cb.ws.close();
const deadline = Date.now() + 30_000;
while (!ca.msgs.some((m) => m.t === "rewards") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
clearInterval(pump);
log("alice got", JSON.stringify(ca.msgs.filter((m) => m.t !== "welcome" && m.t !== "pong")));
const meA = (await api(a.cookie, "/api/me")).body;
const meB = (await api(b.cookie, "/api/me")).body;
log(
  "alice gold",
  a.gold0,
  "→",
  meA.wallet.gold,
  "level",
  a.level0,
  "→",
  meA.characters[0].level,
  "wins",
  meA.characters[0].wins,
);
log("bob gold", b.gold0, "→", meB.wallet.gold, "(forfeit: expect unchanged)");
ca.ws.close();
process.exit(0);
