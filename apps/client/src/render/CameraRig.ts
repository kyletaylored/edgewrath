import { type Scene, UniversalCamera, Vector3 } from "@babylonjs/core";
import { ARENA_RADIUS } from "@edgewrath/content";
import { angleTo, wrapAngle } from "@edgewrath/sim";

export interface Pose {
  x: number;
  z: number;
  face: number;
}

/** Third-person follow camera with lock-on framing. Camera yaw drives camera-relative movement. */
export class CameraRig {
  readonly camera: UniversalCamera;
  yaw = 0;
  pitch = 0.32;
  distance = 6.2;
  height = 1.5;
  shoulder = 0.85;
  private shake = 0;
  private smoothPos = new Vector3(0, 3, -8);
  private initialized = false;

  constructor(scene: Scene) {
    this.camera = new UniversalCamera("cam", new Vector3(0, 3, -8), scene);
    this.camera.fov = 0.95;
    this.camera.minZ = 0.1;
    this.camera.maxZ = 200;
    this.camera.inputs.clear();
  }

  addShake(amount: number): void {
    this.shake = Math.min(0.5, this.shake + amount);
  }

  snapBehind(face: number): void {
    this.yaw = face;
    this.initialized = false;
  }

  update(dt: number, player: Pose, target: Pose | null, lookX: number, lookY: number): void {
    if (target) {
      // Lock-on: swing the camera behind the player, looking at the midpoint.
      const want = angleTo(player.x, player.z, target.x, target.z);
      const d = wrapAngle(want - this.yaw);
      this.yaw = wrapAngle(this.yaw + d * Math.min(1, dt * 7) + lookX * 0.15);
      this.pitch = clamp(this.pitch + lookY * 0.5, 0.15, 0.6);
    } else {
      this.yaw = wrapAngle(this.yaw + lookX);
      this.pitch = clamp(this.pitch + lookY, -0.25, 1.1);
    }

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const cosP = Math.cos(this.pitch);
    // Over-the-right-shoulder offset so the player never hides a locked-on target.
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const desired = new Vector3(
      player.x - fx * this.distance * cosP + rx * this.shoulder,
      this.height + Math.sin(this.pitch) * this.distance + 0.4,
      player.z - fz * this.distance * cosP + rz * this.shoulder,
    );
    // Stay inside the stands (they start at ARENA_RADIUS + 3.9). Clamp after the shoulder offset, which used to
    // push the camera into the podium wall, and rise as the camera crosses the barrier so it looks over it.
    const r = Math.hypot(desired.x, desired.z);
    const max = ARENA_RADIUS + 2.4;
    if (r > max) {
      desired.x *= max / r;
      desired.z *= max / r;
    }
    const past = Math.min(r, max) - (ARENA_RADIUS - 1);
    if (past > 0) desired.y = Math.max(desired.y, 2.2 + past * 0.9);

    if (!this.initialized) {
      this.smoothPos.copyFrom(desired);
      this.initialized = true;
    } else {
      Vector3.LerpToRef(this.smoothPos, desired, Math.min(1, dt * 12), this.smoothPos);
    }
    this.camera.position.copyFrom(this.smoothPos);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.8);
    }

    let look: Vector3;
    if (target) {
      look = new Vector3(player.x * 0.6 + target.x * 0.4, 1.3, player.z * 0.6 + target.z * 0.4);
    } else {
      // Look 5 m ahead so the screen-center crosshair sits close to the line shots and bolts travel.
      look = new Vector3(player.x + fx * 5, 1.5, player.z + fz * 5);
    }
    look.x += rx * this.shoulder * 0.6;
    look.z += rz * this.shoulder * 0.6;
    this.camera.setTarget(look);
  }
}

function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}
