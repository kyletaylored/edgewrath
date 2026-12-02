import type { PlayerPlate } from "@edgewrath/protocol";
import type { Fighter, HordeState, InputFrame, MatchState, Projectile, SimEvent } from "@edgewrath/sim";
import type { Pose } from "../render/CameraRig.js";

export interface RenderFrame {
  localId: number;
  /** Latest known state per fighter (HUD + animation). */
  fighters: Fighter[];
  /** Interpolated / predicted positions to draw at. */
  poses: Pose[];
  projectiles: Pick<Projectile, "id" | "x" | "z" | "school" | "aoe" | "traveled" | "range">[];
  match: MatchState;
  /** Horde runs only. */
  horde?: HordeState;
  /** Sim tick of the local fighter's state (drives the Bard's beat indicator). */
  tick?: number;
}

/** A playable match: offline vs AI, or networked. */
export interface GameMode {
  readonly kind: "offline" | "online";
  readonly localId: number;
  readonly showFoeResource: boolean;
  /** Called at the sim tick rate with this tick's local input. */
  tick(input: InputFrame): void;
  /** Build what to draw. `alpha` = fraction of the way to the next local tick. */
  frame(alpha: number): RenderFrame | null;
  drainEvents(): SimEvent[];
  debugLines?(): string[];
  /** Online: who's playing each slot (fighter id), for the names over their heads. */
  plates?(): readonly PlayerPlate[];
  /** Multiplier on the local tick clock (online: keeps the server's input buffer near its target). */
  timeScale?(): number;
  dispose(): void;
}
