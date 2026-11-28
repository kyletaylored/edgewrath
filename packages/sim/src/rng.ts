/** Mulberry32: tiny, fast, deterministic. State is a uint32 kept in SimState. */
export function nextRandom(seed: number): [value: number, seed: number] {
  const s = (seed + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [value, s];
}

/** Mutable RNG cursor over an object that owns the seed. */
export function rand(holder: { rng: number }): number {
  const [v, s] = nextRandom(holder.rng);
  holder.rng = s;
  return v;
}

export function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
