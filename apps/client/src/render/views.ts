import { Color3, type Scene, type ShadowGenerator } from "@babylonjs/core";
import type { EnemyId } from "@edgewrath/content";
import type { Fighter, FighterLoadout } from "@edgewrath/sim";
import { type AssetCache, MODELS } from "./assets.js";
import { FighterView } from "./FighterView.js";
import { type FighterViewLike, KayKitFighterView } from "./KayKitFighterView.js";

export type { FighterViewLike };

/**
 * Horde enemies on KayKit skeletons. Goblins are green-tinted warriors and the Dragon is a
 * giant red skeleton warrior until a Quaternius goblin/dragon pack is added (CREDITS.md).
 */
const ENEMY_LOOK: Record<EnemyId, { url: string; scale: number; tint?: Color3 }> = {
  skeletonGrunt: { url: MODELS.skeletonMinion, scale: 1 },
  skeletonArcher: { url: MODELS.skeletonRogue, scale: 1 },
  goblinBrute: { url: MODELS.skeletonWarrior, scale: 1.2, tint: new Color3(0.55, 0.85, 0.4) },
  giantSkeleton: { url: MODELS.skeletonWarrior, scale: 1.9 },
  goblinKing: { url: MODELS.skeletonWarrior, scale: 1.7, tint: new Color3(0.6, 0.9, 0.35) },
  boneSorcerer: { url: MODELS.skeletonMage, scale: 1.6, tint: new Color3(0.8, 0.75, 1) },
  dragon: { url: MODELS.skeletonWarrior, scale: 3.1, tint: new Color3(1, 0.35, 0.25) },
};

/** Which GLB a fighter should use (null = procedural rig). */
export function modelFor(loadout: FighterLoadout): string | null {
  if (loadout.enemy) return ENEMY_LOOK[loadout.enemy].url;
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
      const look = f.loadout.enemy ? ENEMY_LOOK[f.loadout.enemy] : null;
      return new KayKitFighterView(scene, shadows, f, assets, url, tint, {
        scale: look?.scale,
        bodyTint: look?.tint,
      });
    } catch (e) {
      console.warn("KayKit view failed, using procedural rig", e);
    }
  }
  return new FighterView(scene, shadows, f, tint);
}
