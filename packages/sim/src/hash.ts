import type { SimState } from "./types.js";

/** Stable FNV-1a hash of a sim state (key order is fixed by construction). */
export function hashState(state: SimState): string {
  const json = JSON.stringify(state);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < json.length; i++) {
    h ^= json.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
