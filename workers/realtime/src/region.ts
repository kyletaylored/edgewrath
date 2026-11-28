/** Rough centroids for Durable Object location hints (PRD §6.9). */
const HINTS: [DurableObjectLocationHint, number, number][] = [
  ["wnam", 40, -115],
  ["enam", 40, -80],
  ["sam", -15, -55],
  ["weur", 48, 2],
  ["eeur", 50, 25],
  ["apac", 25, 115],
  ["oc", -30, 145],
  ["afr", 0, 20],
  ["me", 27, 48],
];

interface LatLon {
  lat: number | null;
  lon: number | null;
}

function toRad(d: number): number {
  return (d * Math.PI) / 180;
}

function greatCircle(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Spherical midpoint of two players, then the closest location hint. */
export function nearestLocationHint(
  a: LatLon | undefined | null,
  b: LatLon | undefined | null,
): DurableObjectLocationHint | null {
  const pts = [a, b].filter((p): p is { lat: number; lon: number } => p?.lat != null && p?.lon != null);
  if (pts.length === 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of pts) {
    x += Math.cos(toRad(p.lat)) * Math.cos(toRad(p.lon));
    y += Math.cos(toRad(p.lat)) * Math.sin(toRad(p.lon));
    z += Math.sin(toRad(p.lat));
  }
  const lon = (Math.atan2(y, x) * 180) / Math.PI;
  const lat = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;
  let best: DurableObjectLocationHint | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const [hint, hlat, hlon] of HINTS) {
    const d = greatCircle(lat, lon, hlat, hlon);
    if (d < bestD) {
      bestD = d;
      best = hint;
    }
  }
  return best;
}
