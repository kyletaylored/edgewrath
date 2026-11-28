/**
 * edgewrath-api (M3): Discord auth, characters, shop, blacksmith and loadouts on D1.
 * Placeholder until M3 is green-lit; see docs/decisions.md.
 *
 * Rule (PRD §4.5): no endpoint here may accept a fight outcome from the client.
 * Only the realtime Durable Objects write rewards.
 */
export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return Response.json({ ok: true, service: "edgewrath-api" });
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler;
