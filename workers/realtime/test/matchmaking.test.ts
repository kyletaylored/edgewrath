import { describe, expect, it } from "vitest";
import { findPairs, type QueueEntry, windowFor } from "../src/matchmaking.js";

const e = (id: string, value: number, since = 0, extra: Partial<QueueEntry> = {}): QueueEntry => ({
  id,
  mode: "ranked",
  value,
  since,
  lat: null,
  lon: null,
  account: id,
  ...extra,
});

describe("matchmaking", () => {
  it("windows widen every 10 s (ranked ±100 +50, casual ±0.5 +0.5)", () => {
    expect(windowFor("ranked", 0)).toBe(100);
    expect(windowFor("ranked", 25_000)).toBe(200);
    expect(windowFor("casual", 0)).toBe(0.5);
    expect(windowFor("casual", 10_000)).toBe(1);
  });

  it("pairs only within both players' windows, widening over time", () => {
    const a = e("a", 1500);
    const b = e("b", 1650);
    expect(findPairs([a, b], 0)).toHaveLength(0);
    expect(findPairs([a, b], 10_000)).toHaveLength(1); // both windows now ±150
  });

  it("prefers the closest rating, then the closer region", () => {
    const a = e("a", 1500);
    const far = e("far", 1540, 0, { lat: 51.5, lon: -0.1 });
    const near = e("near", 1540, 0, { lat: 37.7, lon: -122.4 });
    const pairs = findPairs([{ ...a, lat: 37.3, lon: -121.9 }, far, near], 0);
    expect(pairs[0]?.[1].id).toBe("near");
    const close = e("close", 1510);
    expect(findPairs([a, e("x", 1590), close], 0)[0]?.[1].id).toBe("close");
  });

  it("never pairs across modes or an account with itself", () => {
    expect(findPairs([e("a", 1500), e("b", 1500, 0, { mode: "casual" })], 0)).toHaveLength(0);
    expect(findPairs([e("a", 1500, 0, { account: "x" }), e("b", 1500, 0, { account: "x" })], 0)).toHaveLength(0);
  });

  it("casual pairs by Gear Score", () => {
    const c = (id: string, gs: number) => e(id, gs, 0, { mode: "casual" });
    expect(findPairs([c("a", 1), c("b", 2.2)], 0)).toHaveLength(0);
    expect(findPairs([c("a", 1), c("b", 1.4)], 0)).toHaveLength(1);
  });
});
