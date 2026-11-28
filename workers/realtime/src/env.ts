import type { Matchmaker } from "./Matchmaker.js";
import type { MatchRoom } from "./MatchRoom.js";

export interface Env {
  MatchRoom: DurableObjectNamespace<MatchRoom>;
  Matchmaker: DurableObjectNamespace<Matchmaker>;
  ASSETS: Fetcher;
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
