import type { Matchmaker } from "./Matchmaker.js";
import type { MatchRoom } from "./MatchRoom.js";

export interface Env {
  MatchRoom: DurableObjectNamespace<MatchRoom>;
  Matchmaker: DurableObjectNamespace<Matchmaker>;
  ASSETS: Fetcher;
  /** edgewrath-api, reached same-origin at /api/* so the session cookie is shared. */
  API: Fetcher;
  DB: D1Database;
  ENVIRONMENT: string;
}

declare global {
  namespace Cloudflare {
    interface Env {
      MatchRoom: DurableObjectNamespace<MatchRoom>;
      Matchmaker: DurableObjectNamespace<Matchmaker>;
    }
  }
}
