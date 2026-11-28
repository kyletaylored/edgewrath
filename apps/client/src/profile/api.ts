import type { ArmorChoice, ClassId, ShopEntry, TraitId } from "@edgewrath/content";
import type { FighterLoadout } from "@edgewrath/sim";

/** Typed client for edgewrath-api (same origin, cookie session). */

export interface StoredLoadout {
  armor: string | null;
  sets: [string | null, string | null][];
}

export interface ServerCharacter {
  id: string;
  slot: number;
  name: string;
  cls: ClassId;
  trait: TraitId;
  appearance: { tint: number; school?: string };
  level: number;
  xp: number;
  xpToNext: number;
  wins: number;
  losses: number;
  loadout: StoredLoadout;
  resolved: FighterLoadout;
  skills: { casual: string[]; ranked: string[] };
  skillPoints: number;
  rankedBudget: number;
  respecCost: number;
  gearScore: number;
}

export interface StashItem {
  id: string;
  kind: "item" | "armor";
  base: string;
  tier: number;
  material?: string | null;
  sellPrice: number;
}

export interface Me {
  account: { id: string; name: string; avatar: string | null; kind: "discord" | "dev" | "guest" };
  wallet: { gold: number; materials: Record<string, number> };
  characters: ServerCharacter[];
  stash: StashItem[];
  rating?: { rating: number; rd: number; classStats: Record<string, { w: number; l: number }> };
}

export interface ShopListing {
  core: ShopEntry[];
  rotation: ShopEntry[];
  refreshAt: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON (e.g. vite dev without the API) */
  }
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
  if (data === null) throw new ApiError(503, "API unavailable");
  return data as T;
}

export const api = {
  config: () => call<{ discord: boolean; devLogin: boolean }>("/api/config"),
  me: () => call<Me>("/api/me"),
  session: () => call<{ me: Me | null }>("/api/session"),
  guest: () => call<Me>("/api/auth/guest", { method: "POST", body: "{}" }),
  devLogin: (name: string) => call<Me>("/api/auth/dev", { method: "POST", body: JSON.stringify({ name }) }),
  logout: () => call<{ ok: true }>("/api/auth/logout", { method: "POST", body: "{}" }),
  createCharacter: (c: {
    name: string;
    cls: ClassId;
    trait: TraitId;
    armor: ArmorChoice;
    appearance: { tint: number; school?: string };
  }) => call<{ character: ServerCharacter; me: Me }>("/api/characters", { method: "POST", body: JSON.stringify(c) }),
  saveLoadout: (id: string, loadout: StoredLoadout) =>
    call<{ character: ServerCharacter }>(`/api/characters/${id}/loadout`, {
      method: "PUT",
      body: JSON.stringify(loadout),
    }),
  saveSkills: (id: string, skills: { casual?: string[]; ranked?: string[] }) =>
    call<{ skills: { casual: string[]; ranked: string[] }; character: ServerCharacter }>(
      `/api/characters/${id}/skills`,
      {
        method: "PUT",
        body: JSON.stringify(skills),
      },
    ),
  respec: (id: string) =>
    call<{ cost: number; me: Me }>(`/api/characters/${id}/respec`, { method: "POST", body: "{}" }),
  deleteCharacter: (id: string) => call<Me>(`/api/characters/${id}`, { method: "DELETE" }),
  shop: () => call<ShopListing>("/api/shop"),
  buy: (sku: string) =>
    call<{ item: StashItem; wallet: Me["wallet"] }>("/api/shop/buy", { method: "POST", body: JSON.stringify({ sku }) }),
  blacksmith: () =>
    call<{
      name: string;
      title: string;
      recipes: { id: string; name: string; cost: { dragonscale: number; gold: number }; bonus: string }[];
      wallet: Me["wallet"];
    }>("/api/blacksmith"),
  craft: (recipe: string, weight: string) =>
    call<{ item: StashItem; wallet: Me["wallet"] }>("/api/blacksmith/craft", {
      method: "POST",
      body: JSON.stringify({ recipe, weight }),
    }),
  sell: (id: string) =>
    call<{ gold: number; wallet: Me["wallet"] }>(`/api/stash/${id}/sell`, { method: "POST", body: "{}" }),
};
