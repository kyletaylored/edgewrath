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
  account: {
    id: string;
    name: string;
    avatar: string | null;
    kind: "discord" | "dev" | "guest" | "password" | "google";
    role: Role;
    username: string | null;
    hasPassword: boolean;
    google: boolean;
    email: string | null;
    /** An address waiting for its confirmation link to be followed. */
    pendingEmail: string | null;
    /** Signed in (Google, Discord) without a username yet: the game asks for one. */
    needsUsername: boolean;
    createdAt: number;
  };
  wallet: { gold: number; materials: Record<string, number> };
  characters: ServerCharacter[];
  stash: StashItem[];
  rating?: { rating: number; rd: number; classStats: Record<string, { w: number; l: number }> };
}

export type Role = "player" | "dev" | "admin";

export interface ServerConfig {
  discord: boolean;
  google: boolean;
  password: boolean;
  reports: boolean;
  email: boolean;
  devLogin: boolean;
}

export interface AdminAccount {
  id: string;
  name: string;
  username: string | null;
  kind: string;
  role: Role;
  email: string | null;
  google: boolean;
  discord: boolean;
  hasPassword: boolean;
  characters: number;
  gold: number;
  createdAt: number;
  lastSeenAt: number | null;
  suspended: boolean;
}

export interface AdminQuery {
  q: string;
  role: string;
  signIn: string;
  status: string;
  sort: string;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
}

export interface Invite {
  id: string;
  email: string;
  role: Role;
  status: "pending" | "accepted" | "expired" | "revoked";
  invitedBy: string | null;
  acceptedBy: string | null;
  createdAt: number;
  expiresAt: number;
  acceptedAt: number | null;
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
  config: () => call<ServerConfig>("/api/config"),
  register: (username: string, password: string, invite?: string) =>
    call<Me>("/api/auth/register", { method: "POST", body: JSON.stringify({ username, password, invite }) }),
  login: (username: string, password: string, invite?: string) =>
    call<Me>("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password, invite }) }),
  setPassword: (b: { username?: string; current?: string; password: string }) =>
    call<Me>("/api/account/password", { method: "POST", body: JSON.stringify(b) }),
  addEmail: (email: string) => call<Me>("/api/account/email", { method: "POST", body: JSON.stringify({ email }) }),
  removeEmail: () => call<Me>("/api/account/email/remove", { method: "POST", body: "{}" }),
  setUsername: (username: string) =>
    call<Me>("/api/account/username", { method: "PUT", body: JSON.stringify({ username }) }),
  forgot: (login: string) =>
    call<{ ok: true }>("/api/auth/forgot", { method: "POST", body: JSON.stringify({ login }) }),
  resetPassword: (token: string, password: string) =>
    call<Me>("/api/auth/reset", { method: "POST", body: JSON.stringify({ token, password }) }),
  adminAccounts: (q: AdminQuery) =>
    call<{ accounts: AdminAccount[]; total: number; page: number; pageSize: number }>(
      `/api/admin/accounts?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString()}`,
    ),
  adminSetRole: (id: string, role: Role) =>
    call<{ ok: true }>(`/api/admin/accounts/${id}/role`, { method: "PUT", body: JSON.stringify({ role }) }),
  adminRename: (id: string, username: string) =>
    call<{ ok: true }>(`/api/admin/accounts/${id}/username`, { method: "PUT", body: JSON.stringify({ username }) }),
  adminResetPassword: (id: string) =>
    call<{ password: string }>(`/api/admin/accounts/${id}/reset-password`, { method: "POST", body: "{}" }),
  adminResetLink: (id: string) =>
    call<{ sentTo: string }>(`/api/admin/accounts/${id}/reset-link`, { method: "POST", body: "{}" }),
  adminSignOut: (id: string) =>
    call<{ ok: true }>(`/api/admin/accounts/${id}/sign-out`, { method: "POST", body: "{}" }),
  adminSuspend: (id: string, suspended: boolean) =>
    call<{ ok: true }>(`/api/admin/accounts/${id}/suspend`, { method: "POST", body: JSON.stringify({ suspended }) }),
  adminDelete: (id: string, confirm: string) =>
    call<{ ok: true }>(`/api/admin/accounts/${id}`, { method: "DELETE", body: JSON.stringify({ confirm }) }),
  invites: () => call<{ invites: Invite[] }>("/api/admin/invites"),
  invite: (email: string, role: Role) =>
    call<{ invites: Invite[] }>("/api/admin/invites", { method: "POST", body: JSON.stringify({ email, role }) }),
  inviteAction: (id: string, action: "resend" | "revoke") =>
    call<{ invites: Invite[] }>(`/api/admin/invites/${id}/${action}`, { method: "POST", body: "{}" }),
  inviteInfo: (token: string) =>
    call<{ email: string; role: Role; invitedBy: string | null }>("/api/auth/invite", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  acceptInvite: (token: string) =>
    call<Me>("/api/account/accept-invite", { method: "POST", body: JSON.stringify({ token }) }),
  /** Multipart, so no JSON content type. */
  report: async (form: FormData): Promise<{ number: number; url: string }> => {
    const res = await fetch("/api/reports", { method: "POST", credentials: "same-origin", body: form });
    const data = (await res.json().catch(() => null)) as { error?: string; number?: number; url?: string } | null;
    if (!res.ok || !data?.url) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`);
    return { number: data.number ?? 0, url: data.url };
  },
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
