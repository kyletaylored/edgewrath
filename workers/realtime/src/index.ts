import { routePartykitRequest } from "partyserver";
import type { Env } from "./env.js";

export { HordeRun } from "./HordeRun.js";
export { Matchmaker } from "./Matchmaker.js";
export { MatchRoom } from "./MatchRoom.js";

/**
 * edgewrath-realtime: routes /parties/<party>/<room> WebSockets to Durable Objects
 * (match-room, matchmaker) and serves the client build via Workers Static Assets.
 */
const CDN_TYPES: Record<string, string> = {
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  png: "image/png",
  json: "application/json",
  txt: "text/plain",
};

/** R2-backed asset CDN. The manifest always answers JSON so clients can probe without 404s. */
async function serveCdn(request: Request, env: Env, key: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
  const obj = env.CDN && /^[\w./-]+$/.test(key) && !key.includes("..") ? await env.CDN.get(key) : null;
  if (!obj) {
    if (key === "manifest.json") return Response.json({ files: [] }, { headers: { "Cache-Control": "no-store" } });
    return new Response("Not found", { status: 404 });
  }
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("ETag", obj.httpEtag);
  headers.set("Content-Type", CDN_TYPES[key.split(".").pop() ?? ""] ?? "application/octet-stream");
  headers.set("Cache-Control", key === "manifest.json" ? "no-cache" : "public, max-age=604800, immutable");
  return new Response(request.method === "HEAD" ? null : obj.body, { headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/realtime/health") {
      return Response.json({ ok: true, service: "edgewrath-realtime", env: env.ENVIRONMENT });
    }
    if (url.pathname.startsWith("/api/")) return env.API.fetch(request);
    if (url.pathname.startsWith("/cdn/")) return serveCdn(request, env, url.pathname.slice(5));
    const routed = await routePartykitRequest(request, env);
    if (routed) return routed;
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
