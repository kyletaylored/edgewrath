import { Color3, type Mesh, MeshBuilder, type Scene, StandardMaterial, Vector3 } from "@babylonjs/core";
import { BODY_RADIUS, ITEMS } from "@edgewrath/content";
import { type Fighter, type Projectile, rayCircle, type SimEvent } from "@edgewrath/sim";
import type { Pose } from "./CameraRig.js";

interface Transient {
  mesh: Mesh;
  life: number;
  max: number;
  vel?: Vector3;
  grow?: number;
}

function emissive(scene: Scene, name: string, c: Color3, alpha = 1): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.emissiveColor = c;
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.disableLighting = true;
  m.alpha = alpha;
  return m;
}

/** Projectiles, beams, tracers and impact effects. */
export class Fx {
  private bolts = new Map<number, Mesh>();
  private boltMat: StandardMaterial;
  private tracerMat: StandardMaterial;
  private sparkMat: StandardMaterial;
  private critMat: StandardMaterial;
  private parryMat: StandardMaterial;
  private blockMat: StandardMaterial;
  private transients: Transient[] = [];
  private beams = new Map<number, Mesh>();
  private beamMat: StandardMaterial;

  constructor(private scene: Scene) {
    this.boltMat = emissive(scene, "boltMat", new Color3(0.5, 0.7, 1));
    this.tracerMat = emissive(scene, "tracerMat", new Color3(1, 0.85, 0.4), 0.9);
    this.sparkMat = emissive(scene, "sparkMat", new Color3(1, 0.5, 0.2));
    this.critMat = emissive(scene, "critMat", new Color3(1, 0.85, 0.1));
    this.parryMat = emissive(scene, "parryMat", new Color3(0.6, 0.9, 1), 0.7);
    this.blockMat = emissive(scene, "blockMat", new Color3(0.8, 0.8, 0.8), 0.8);
    this.beamMat = emissive(scene, "beamMat", new Color3(0.55, 0.75, 1), 0.75);
  }

  syncProjectiles(list: ReadonlyArray<Pick<Projectile, "id" | "x" | "z">>): void {
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      let m = this.bolts.get(p.id);
      if (!m) {
        m = MeshBuilder.CreateSphere(`bolt${p.id}`, { diameter: 0.32, segments: 4 }, this.scene);
        m.material = this.boltMat;
        m.isPickable = false;
        this.bolts.set(p.id, m);
      }
      m.position.set(p.x, 1.35, p.z);
      m.rotation.y += 0.3;
    }
    for (const [id, m] of this.bolts) {
      if (!seen.has(id)) {
        this.burst(m.position.clone(), this.boltMat, 5, 0.25);
        m.dispose();
        this.bolts.delete(id);
      }
    }
  }

  /** Beams are derived from fighter action state, so they render identically on every client. */
  syncBeams(fighters: ReadonlyArray<Fighter>, poses: ReadonlyArray<Pose>): void {
    for (const f of fighters) {
      const a = f.action;
      const pose = poses[f.id];
      const active = a && a.kind === "beam" && a.t >= a.windup && a.t < a.windup + a.active && pose;
      let m = this.beams.get(f.id);
      if (!active || !pose || !a) {
        m?.setEnabled(false);
        continue;
      }
      if (!m) {
        m = MeshBuilder.CreateCylinder(`beam${f.id}`, { diameter: 0.18, height: 1, tessellation: 6 }, this.scene);
        m.material = this.beamMat;
        m.isPickable = false;
        this.beams.set(f.id, m);
      }
      const def = ITEMS[a.item].hold;
      const range = def.kind === "beam" ? def.range : 25;
      const dx = Math.sin(pose.face);
      const dz = Math.cos(pose.face);
      let len = range;
      for (const o of fighters) {
        const op = poses[o.id];
        if (o.id === f.id || !op || o.hp <= 0) continue;
        const t = rayCircle(pose.x, pose.z, dx, dz, op.x, op.z, BODY_RADIUS, range);
        if (t >= 0) len = Math.min(len, t);
      }
      m.setEnabled(true);
      m.scaling.set(a.meta === "twin" ? 1.8 : 1 + Math.sin(performance.now() / 30) * 0.15, len, 1);
      m.position.set(pose.x + dx * (len / 2 + 0.4), 1.35, pose.z + dz * (len / 2 + 0.4));
      m.rotation.set(Math.PI / 2, pose.face, 0);
    }
  }

  onEvent(e: SimEvent): void {
    switch (e.type) {
      case "fire": {
        const len = Math.hypot(e.tx - e.x, e.tz - e.z);
        const m = MeshBuilder.CreateBox("tracer", { width: 0.04, height: 0.04, depth: 1 }, this.scene);
        m.material = this.tracerMat;
        m.isPickable = false;
        m.scaling.z = len;
        m.position.set((e.x + e.tx) / 2, 1.35, (e.z + e.tz) / 2);
        m.rotation.y = Math.atan2(e.tx - e.x, e.tz - e.z);
        this.transients.push({ mesh: m, life: 0.08, max: 0.08 });
        const flash = MeshBuilder.CreateSphere("muzzle", { diameter: 0.25, segments: 3 }, this.scene);
        flash.material = this.critMat;
        flash.position.set(e.x + Math.sin(m.rotation.y) * 0.8, 1.35, e.z + Math.cos(m.rotation.y) * 0.8);
        this.transients.push({ mesh: flash, life: 0.06, max: 0.06, grow: 6 });
        break;
      }
      case "hit": {
        const pos = new Vector3(e.x, 1.25, e.z);
        if (e.blocked) this.burst(pos, this.blockMat, 6, 0.2);
        else this.burst(pos, e.crit ? this.critMat : this.sparkMat, e.crit ? 16 : 8, e.crit ? 0.45 : 0.3);
        break;
      }
      case "smoke":
      case "shockwave": {
        const ring = MeshBuilder.CreateTorus(
          e.type,
          { diameter: 1, thickness: e.type === "smoke" ? 0.6 : 0.1, tessellation: 18 },
          this.scene,
        );
        ring.material = e.type === "smoke" ? this.blockMat : this.critMat;
        ring.position.set(e.x, e.type === "smoke" ? 0.6 : 0.2, e.z);
        this.transients.push({
          mesh: ring,
          life: e.type === "smoke" ? 1.2 : 0.4,
          max: 1,
          grow: e.type === "smoke" ? 2.5 : 9,
        });
        break;
      }
      case "parry": {
        const ring = MeshBuilder.CreateTorus(
          "parryRing",
          { diameter: 0.8, thickness: 0.06, tessellation: 16 },
          this.scene,
        );
        ring.material = this.parryMat;
        ring.position.set(e.x, 1.2, e.z);
        this.transients.push({ mesh: ring, life: 0.3, max: 0.3, grow: 6 });
        break;
      }
      default:
        break;
    }
  }

  private burst(pos: Vector3, mat: StandardMaterial, count: number, life: number): void {
    for (let i = 0; i < count; i++) {
      const m = MeshBuilder.CreateBox("spark", { size: 0.07 }, this.scene);
      m.material = mat;
      m.isPickable = false;
      m.position.copyFrom(pos);
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 3 + 1;
      const v = new Vector3(Math.cos(a) * 4, up, Math.sin(a) * 4);
      this.transients.push({ mesh: m, life, max: life, vel: v });
    }
  }

  update(dt: number): void {
    const keep: Transient[] = [];
    for (const t of this.transients) {
      t.life -= dt;
      if (t.life <= 0) {
        t.mesh.dispose();
        continue;
      }
      if (t.vel) {
        t.mesh.position.addInPlace(t.vel.scale(dt));
        t.vel.y -= 9 * dt;
      }
      if (t.grow) t.mesh.scaling.scaleInPlace(1 + t.grow * dt);
      keep.push(t);
    }
    this.transients = keep;
  }

  dispose(): void {
    for (const m of this.bolts.values()) m.dispose();
    for (const m of this.beams.values()) m.dispose();
    for (const t of this.transients) t.mesh.dispose();
    this.bolts.clear();
    this.beams.clear();
    this.transients = [];
  }
}
