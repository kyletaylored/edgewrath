import { CLASSES, HORDE, MATCH, TICK_DT } from "@edgewrath/content";
import { decodeClient, encode } from "@edgewrath/protocol";
import { BTN, createSim, type FighterLoadout, HordeRunner, hashState, type InputFrame, step } from "@edgewrath/sim";
import { describe, expect, it } from "vitest";
import { nearestLocationHint } from "../src/region.js";
import { ServerHorde } from "../src/server-horde.js";
import { ServerMatch } from "../src/server-match.js";

const barb: FighterLoadout = { cls: "barbarian", armor: "none", sets: [...CLASSES.barbarian.defaultSets] };
const sorc: FighterLoadout = { cls: "sorcerer", armor: "light", sets: [...CLASSES.sorcerer.defaultSets] };
const TICK_MS = TICK_DT * 1000;

function frame(seq: number, extra: Partial<InputFrame> = {}): InputFrame {
  return { seq, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0, ...extra };
}

describe("ServerMatch", () => {
  it("starts when both players join and acks applied inputs", () => {
    const m = new ServerMatch(1);
    expect(m.join("a", barb, 0)).toBe(0);
    expect(m.status).toBe("waiting");
    expect(m.join("b", sorc, 0)).toBe(1);
    expect(m.status).toBe("playing");
    expect(m.join("c", sorc, 0)).toBe(-1);

    m.receiveInputs(0, [frame(1), frame(2)]);
    m.tick(TICK_MS);
    expect(m.slots[0]?.ack).toBe(1);
    m.tick(TICK_MS * 2);
    expect(m.slots[0]?.ack).toBe(2);
  });

  it("dedupes resent inputs and caps the queue", () => {
    const m = new ServerMatch(1);
    m.join("a", barb, 0);
    m.join("b", sorc, 0);
    m.receiveInputs(0, [frame(1), frame(2)]);
    m.receiveInputs(0, [frame(1), frame(2), frame(3)]);
    expect(m.slots[0]?.queue.map((f) => f.seq)).toEqual([1, 2, 3]);
    m.receiveInputs(
      0,
      [4, 5, 6, 7, 8].map((s) => frame(s)),
    );
    expect(m.slots[0]?.queue.length).toBe(4);
    expect(m.droppedInputs).toBeGreaterThan(0);
  });

  it("server sim matches a local sim fed the same inputs (prediction parity)", () => {
    const m = new ServerMatch(99);
    m.join("a", barb, 0);
    m.join("b", sorc, 0);
    let local = createSim(99, [barb, sorc]);
    for (let t = 1; t <= 300; t++) {
      const a = frame(t, { my: 127, buttons: t % 20 === 0 ? BTN.RIGHT : 0 });
      const b = frame(t, { mx: 60 });
      m.receiveInputs(0, [a]);
      m.receiveInputs(1, [b]);
      m.tick(t * TICK_MS);
      local = step(local, [a, b], TICK_DT);
    }
    expect(hashState({ ...local, events: [] })).toBe(hashState({ ...(m.state ?? local), events: [] }));
  });

  it("forfeits a player who stays disconnected past the grace period", () => {
    const m = new ServerMatch(1);
    m.join("a", barb, 0);
    m.join("b", sorc, 0);
    m.leave("b", 1000);
    m.tick(1000 + MATCH.disconnectGrace * 1000 - 100);
    expect(m.status).toBe("playing");
    expect(m.join("b", sorc, 2000)).toBe(1); // reconnect keeps the slot
    m.leave("b", 3000);
    m.tick(3000 + MATCH.disconnectGrace * 1000 + 1);
    expect(m.status).toBe("ended");
    expect(m.endReason).toBe("forfeit");
    expect(m.winner).toBe(0);
  });

  it("reports tick interval stats", () => {
    const m = new ServerMatch(1);
    for (let i = 0; i <= 100; i++) m.tick(i * 33 + (i % 10 === 0 ? 5 : 0));
    const s = m.stats();
    expect(s.samples).toBe(100);
    expect(s.mean).toBeGreaterThan(30);
    expect(m.deviationP95(TICK_MS)).toBeLessThan(10);
  });
});

describe("protocol validation", () => {
  it("clamps hostile input values", () => {
    const m = decodeClient(
      encode({ t: "input", frames: [{ seq: 5, mx: 9999, my: -9999, yaw: -4, buttons: 1023, swap: 9 }] }),
    );
    expect(m).toEqual({ t: "input", frames: [{ seq: 5, mx: 127, my: -127, yaw: 0, buttons: 255, swap: 4 }] });
  });

  it("rejects unknown classes and strips client-claimed tiers and traits", () => {
    expect(
      decodeClient(
        JSON.stringify({ t: "hello", v: 1, loadout: { cls: "wizard", armor: "light", sets: [[null, null]] } }),
      ),
    ).toBeNull();
    const ok = decodeClient(
      JSON.stringify({ t: "hello", v: 1, loadout: { ...barb, trait: "lucky", tiers: { axe: 3 }, armorTier: 3 } }),
    );
    if (ok?.t !== "hello") throw new Error("expected hello");
    expect(ok.loadout.trait).toBeUndefined();
    expect(ok.loadout.tiers).toBeUndefined();
    expect(ok.loadout.armorTier).toBeUndefined();
  });
});

describe("region", () => {
  it("picks a hint near the midpoint", () => {
    expect(nearestLocationHint({ lat: 51.5, lon: -0.1 }, { lat: 48.8, lon: 2.3 })).toBe("weur");
    expect(nearestLocationHint({ lat: 37.7, lon: -122.4 }, { lat: 47.6, lon: -122.3 })).toBe("wnam");
    expect(nearestLocationHint({ lat: null, lon: null }, null)).toBeNull();
  });
});

describe("ServerHorde", () => {
  it("matches offline HordeRunner wave-clear health recovery deterministically", () => {
    const server = new ServerHorde(42, "p1", barb, 1);
    const offline = new HordeRunner(42, barb, { startWave: 1 });
    const introTicks = Math.ceil(HORDE.introTime / TICK_DT) + 1;
    let seq = 0;
    for (let i = 0; i < introTicks; i++) {
      const f = frame(++seq);
      server.receiveInputs([f]);
      server.tick(seq * TICK_MS);
      offline.tick(f);
    }
    if (server.state.fighters[0]) server.state.fighters[0].hp = 60;
    if (offline.state.fighters[0]) offline.state.fighters[0].hp = 60;

    for (let i = 0; i < 220 && server.state.horde?.phase === "fighting"; i++) {
      for (const foe of server.state.fighters) if (foe.team === 1 && foe.active) foe.hp = 0;
      for (const foe of offline.state.fighters) if (foe.team === 1 && foe.active) foe.hp = 0;
      const f = frame(++seq);
      server.receiveInputs([f]);
      server.tick(seq * TICK_MS);
      offline.tick(f);
    }

    expect(server.state.horde?.phase).toBe("blessing");
    expect(server.state.fighters[0]?.hp).toBe(60 + Math.round(120 * HORDE.waveHealPct));
    expect(offline.state.fighters[0]?.hp).toBe(server.state.fighters[0]?.hp);
    expect(hashState({ ...server.state, events: [] })).toBe(hashState({ ...offline.state, events: [] }));
  });
});
