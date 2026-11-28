import { routePartykitRequest } from "partyserver";
import type { Env } from "./env.js";

export { Matchmaker } from "./Matchmaker.js";
export { MatchRoom } from "./MatchRoom.js";

/**
 * edgewrath-realtime: routes /parties/<party>/<room> WebSockets to Durable Objects
 * (match-room, matchmaker) and serves the client build via Workers Static Assets.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/realtime/health") {
      return Response.json({ ok: true, service: "edgewrath-realtime", env: env.ENVIRONMENT });
    }
    if (url.pathname.startsWith("/api/")) return env.API.fetch(request);
    const routed = await routePartykitRequest(request, env);
    if (routed) return routed;
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
