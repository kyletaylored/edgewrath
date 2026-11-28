import type { Color3, Scene, ShadowGenerator } from "@babylonjs/core";
import type { Fighter, FighterLoadout } from "@edgewrath/sim";
import { type AssetCache, MODELS } from "./assets.js";
import { FighterView } from "./FighterView.js";
import { type FighterViewLike, KayKitFighterView } from "./KayKitFighterView.js";

export type { FighterViewLike };

/** Which GLB a fighter should use (null = procedural rig). */
export function modelFor(loadout: FighterLoadout): string | null {
  if (loadout.cls === "barbarian") return MODELS.barbarian;
  if (loadout.cls === "sorcerer") return MODELS.sorcerer;
  return null;
}

export function preferredKind(assets: AssetCache, loadout: FighterLoadout): "kaykit" | "procedural" {
  const url = modelFor(loadout);
  return url && assets.ready(url) ? "kaykit" : "procedural";
}

/** KayKit model when it has loaded, otherwise the procedural rig (always available). */
export function makeFighterView(
  scene: Scene,
  shadows: ShadowGenerator,
  f: Fighter,
  tint: Color3,
  assets: AssetCache,
): FighterViewLike {
  const url = modelFor(f.loadout);
  if (url && assets.ready(url)) {
    try {
      return new KayKitFighterView(scene, shadows, f, assets, url, tint);
    } catch (e) {
      console.warn("KayKit view failed, using procedural rig", e);
    }
  }
  return new FighterView(scene, shadows, f, tint);
}
