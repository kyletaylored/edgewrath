import type { HordeRun } from "./HordeRun.js";
import type { Matchmaker } from "./Matchmaker.js";
import type { MatchRoom } from "./MatchRoom.js";

export interface Env {
  MatchRoom: DurableObjectNamespace<MatchRoom>;
  HordeRun: DurableObjectNamespace<HordeRun>;
  Matchmaker: DurableObjectNamespace<Matchmaker>;
  ASSETS: Fetcher;
  /** edgewrath-api, reached same-origin at /api/* so the session cookie is shared. */
  API: Fetcher;
  DB: D1Database;
  /** Third-party models/textures (R2 bucket edgewrath-assets[-dev]), served at /cdn/*. */
  CDN?: R2Bucket;
  ENVIRONMENT: string;
}

declare global {
  namespace Cloudflare {
    interface Env {
      MatchRoom: DurableObjectNamespace<MatchRoom>;
      HordeRun: DurableObjectNamespace<HordeRun>;
      Matchmaker: DurableObjectNamespace<Matchmaker>;
    }
  }
}
