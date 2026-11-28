/**
 * Pure 1v1 pairing (PRD §4.4, §6.9). Ranked pairs by Glicko-2 rating (window ±100, +50 every 10 s);
 * casual pairs by Gear Score (window ±0.5, +0.5 every 10 s). Both prefer nearby players.
 */
export type QueueMode = "casual" | "ranked";

export interface QueueEntry {
  id: string;
  mode: QueueMode;
  /** Rating (ranked) or Gear Score (casual). */
  value: number;
  since: number;
  lat: number | null;
  lon: number | null;
  /** Same account can't be paired with itself. */
  account: string | null;
}

export const WINDOWS = {
  ranked: { start: 100, widen: 50 },
  casual: { start: 0.5, widen: 0.5 },
  widenEveryMs: 10_000,
} as const;

export function windowFor(mode: QueueMode, waitMs: number): number {
  const w = WINDOWS[mode];
  return w.start + w.widen * Math.floor(Math.max(0, waitMs) / WINDOWS.widenEveryMs);
}

function km(a: QueueEntry, b: QueueEntry): number {
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) return 5000;
  const r = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Greedy pairing, oldest waiter first. Each player's own window must include the other. */
export function findPairs(entries: readonly QueueEntry[], now: number): [QueueEntry, QueueEntry][] {
  const pool = [...entries].sort((a, b) => a.since - b.since);
  const used = new Set<string>();
  const pairs: [QueueEntry, QueueEntry][] = [];
  for (const a of pool) {
    if (used.has(a.id)) continue;
    let best: QueueEntry | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const b of pool) {
      if (b.id === a.id || used.has(b.id) || b.mode !== a.mode) continue;
      if (a.account && a.account === b.account) continue;
      const diff = Math.abs(a.value - b.value);
      const wa = windowFor(a.mode, now - a.since);
      const wb = windowFor(b.mode, now - b.since);
      if (diff > Math.min(wa, wb)) continue;
      // Closer skill first, then closer region (normalized: 5000 km ≈ one full window).
      const score = diff / Math.min(wa, wb) + km(a, b) / 5000;
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (best) {
      used.add(a.id);
      used.add(best.id);
      pairs.push([a, best]);
    }
  }
  return pairs;
}
