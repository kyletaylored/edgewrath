import "@babylonjs/loaders/glTF";
import { type AssetContainer, LoadAssetContainerAsync, type Scene } from "@babylonjs/core";

/**
 * Loads third-party GLB/glTF models once per scene and hands out instances.
 * Models are served from /cdn/* (R2 when deployed, apps/client/.assets in dev).
 * Nothing here is required: if a model is missing the procedural rig is used instead.
 */
export const CDN = "/cdn/models/kaykit";

export const MODELS = {
  barbarian: `${CDN}/adventurers/Barbarian.glb`,
  sorcerer: `${CDN}/adventurers/Mage.glb`,
  paladin: `${CDN}/adventurers/Knight.glb`,
  rogue: `${CDN}/adventurers/Rogue.glb`,
  bard: `${CDN}/adventurers/Rogue_Hooded.glb`,
  skeletonMinion: `${CDN}/skeletons/Skeleton_Minion.glb`,
  skeletonWarrior: `${CDN}/skeletons/Skeleton_Warrior.glb`,
  skeletonRogue: `${CDN}/skeletons/Skeleton_Rogue.glb`,
  skeletonMage: `${CDN}/skeletons/Skeleton_Mage.glb`,
} as const;
export type ModelKey = keyof typeof MODELS;

export const ITEM_MODELS = {
  sword: `${CDN}/adventurers/items/sword_1handed.gltf`,
  axe: `${CDN}/adventurers/items/axe_1handed.gltf`,
  greataxe: `${CDN}/adventurers/items/axe_2handed.gltf`,
  shield: `${CDN}/adventurers/items/shield_round_barbarian.gltf`,
  staff: `${CDN}/adventurers/items/staff.gltf`,
  dagger: `${CDN}/adventurers/items/dagger.gltf`,
  skeletonBlade: `${CDN}/skeletons/items/Skeleton_Blade.gltf`,
  skeletonAxe: `${CDN}/skeletons/items/Skeleton_Axe.gltf`,
  skeletonCrossbow: `${CDN}/skeletons/items/Skeleton_Crossbow.gltf`,
  skeletonStaff: `${CDN}/skeletons/items/Skeleton_Staff.gltf`,
  skeletonShield: `${CDN}/skeletons/items/Skeleton_Shield_Small_A.gltf`,
} as const;
export type ItemModelKey = keyof typeof ITEM_MODELS;

type Status = "loading" | "ready" | "failed";

export class AssetCache {
  private containers = new Map<string, AssetContainer>();
  private status = new Map<string, Status>();
  private listeners = new Set<() => void>();

  constructor(private scene: Scene) {}

  onLoaded(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** Start loading (idempotent). */
  load(url: string): void {
    if (this.status.has(url)) return;
    this.status.set(url, "loading");
    LoadAssetContainerAsync(url, this.scene)
      .then((c) => {
        // Keep the template out of the scene; instances are what get rendered.
        c.removeAllFromScene();
        this.containers.set(url, c);
        this.status.set(url, "ready");
        for (const fn of this.listeners) fn();
      })
      .catch((e) => {
        this.status.set(url, "failed");
        console.warn(`model unavailable, using procedural fallback: ${url}`, e);
      });
  }

  get(url: string): AssetContainer | null {
    return this.containers.get(url) ?? null;
  }

  ready(url: string): boolean {
    return this.status.get(url) === "ready";
  }

  /** Has every listed url finished (loaded or failed)? */
  settled(urls: string[]): boolean {
    return urls.every((u) => {
      const s = this.status.get(u);
      return s === "ready" || s === "failed";
    });
  }

  preloadHorde(): void {
    for (const k of ["skeletonMinion", "skeletonWarrior", "skeletonRogue", "skeletonMage"] as const)
      this.load(MODELS[k]);
    for (const k of ["skeletonBlade", "skeletonAxe", "skeletonCrossbow", "skeletonStaff"] as const)
      this.load(ITEM_MODELS[k]);
  }

  preloadPlayers(): void {
    for (const k of ["barbarian", "sorcerer", "paladin", "rogue", "bard"] as const) this.load(MODELS[k]);
    for (const k of ["sword", "axe", "greataxe", "shield", "staff", "dagger"] as const) this.load(ITEM_MODELS[k]);
  }
}

/** Probe once whether the /cdn asset tree exists, without logging 404s on every model. */
export async function cdnAvailable(): Promise<boolean> {
  try {
    // Always answered with JSON by the Worker / Vite plugin: { files: [...] } or { files: [] }.
    const r = await fetch("/cdn/manifest.json", { cache: "no-store" });
    if (!r.ok) return false;
    const m = (await r.json()) as { files?: unknown[] };
    return Array.isArray(m.files) && m.files.length > 0;
  } catch {
    return false;
  }
}
