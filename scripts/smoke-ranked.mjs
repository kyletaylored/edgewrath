// Ranked end-to-end: two dev users queue ranked → matched → fight with normalized gear → forfeit →
// Glicko-2 ratings and class records update. Usage: node scripts/smoke-ranked.mjs [base] [--guest] (~30 s)
//   --guest signs in as fresh guest accounts (production has no dev login).
const base = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "http://localhost:8787";
const guest = process.argv.includes("--guest");
const ws = base.replace(/^http/, "ws");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function player(name, cls) {
  const r = await fetch(`${base}/api/auth/${guest ? "guest" : "dev"}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const cookie = r.headers.get("set-cookie").split(";")[0];
  const api = (p, init = {}) =>
    fetch(`${base}${p}`, { ...init, headers: { "Content-Type": "application/json", Cookie: cookie } }).then((x) =>
      x.json(),
    );
  const ch = (
    await api("/api/characters", {
      method: "POST",
      body: JSON.stringify({ name: `${name} Ranked`, cls, trait: "gymRat", armor: "heavy" }),
    })
  ).character;
  return { name, cookie, api, ch };
}

function queue(p) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${ws}/parties/matchmaker/global`, { headers: { Cookie: p.cookie } });
    s.addEventListener("open", () => s.send(JSON.stringify({ t: "queue", mode: "ranked", characterId: p.ch.id })));
    s.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.t === "matched") {
        s.close();
        resolve(m);
      }
      if (m.t === "error") reject(new Error(m.message));
    });
  });
}

function fight(p, room) {
  return new Promise((resolve) => {
    const s = new WebSocket(`${ws}/parties/match-room/${room}`, { headers: { Cookie: p.cookie } });
    const st = { s, msgs: [], loadout: null, seq: 0 };
    s.addEventListener("open", () =>
      s.send(JSON.stringify({ t: "hello", v: 1, loadout: p.ch.resolved, characterId: p.ch.id })),
    );
    s.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.t === "snap") {
        st.loadout ??= m.state.loadouts[m.state.fighters[0].loadout];
        return;
      }
      st.msgs.push(m);
      if (m.t === "welcome") resolve(st);
    });
    st.pump = setInterval(
      () =>
        s.readyState === 1 &&
        s.send(JSON.stringify({ t: "input", frames: [{ seq: ++st.seq, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0 }] })),
      33,
    );
  });
}

const tag = Date.now().toString(36);
const a = await player(`rkA${tag}`, "paladin");
const b = await player(`rkB${tag}`, "rogue");
const [ma, mb] = await Promise.all([queue(a), queue(b)]);
log("matched", ma.room, ma.mode, "same room:", ma.room === mb.room);
const fa = await fight(a, ma.room);
const fb = await fight(b, mb.room);
await new Promise((r) => setTimeout(r, 2000));
log("server loadout (normalized):", JSON.stringify({ ranked: fa.loadout?.ranked, armorTier: fa.loadout?.armorTier }));
log("b disconnects; waiting for forfeit…");
clearInterval(fb.pump);
fb.s.close();
const deadline = Date.now() + 40_000;
while (!fa.msgs.some((m) => m.t === "rewards") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
clearInterval(fa.pump);
log("a got", JSON.stringify(fa.msgs.filter((m) => m.t === "rewards" || m.t === "end")));
const [meA, meB] = await Promise.all([a.api("/api/me"), b.api("/api/me")]);
log("ratings:", JSON.stringify({ a: meA.rating, b: meB.rating }));
fa.s.close();
process.exit(0);
