import { Color3, type Mesh, MeshBuilder, type Scene, StandardMaterial, Vector3 } from "@babylonjs/core";
import { BODY_RADIUS, ITEMS, SPELL_SCHOOLS, type SpellSchool } from "@edgewrath/content";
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

/** Spell bolts, beams and gun tracers fly at chest height on the KayKit proportions. */
const CHEST = 0.85;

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
  private schoolBolt = new Map<SpellSchool, StandardMaterial>();
  private bombMat: StandardMaterial;
  private fireMat: StandardMaterial;
  private schoolBeam = new Map<SpellSchool, StandardMaterial>();

  constructor(private scene: Scene) {
    this.boltMat = emissive(scene, "boltMat", new Color3(0.5, 0.7, 1));
    this.tracerMat = emissive(scene, "tracerMat", new Color3(1, 0.85, 0.4), 0.9);
    this.sparkMat = emissive(scene, "sparkMat", new Color3(1, 0.5, 0.2));
    this.critMat = emissive(scene, "critMat", new Color3(1, 0.85, 0.1));
    this.parryMat = emissive(scene, "parryMat", new Color3(0.6, 0.9, 1), 0.7);
    this.blockMat = emissive(scene, "blockMat", new Color3(0.8, 0.8, 0.8), 0.8);
    this.beamMat = emissive(scene, "beamMat", new Color3(0.55, 0.75, 1), 0.75);
    this.bombMat = emissive(scene, "bombMat", new Color3(0.35, 0.22, 0.12));
    this.fireMat = emissive(scene, "fireMat", new Color3(1, 0.5, 0.12), 0.8);
    for (const s of Object.values(SPELL_SCHOOLS)) {
      const c = Color3.FromHexString(s.color);
      this.schoolBolt.set(s.id, emissive(scene, `bolt_${s.id}`, c));
      this.schoolBeam.set(s.id, emissive(scene, `beam_${s.id}`, c, 0.75));
    }
  }

  /** Bolts fly at chest height on the KayKit proportions (their hands sit ~0.5 m up, heads ~1.4 m). */
  syncProjectiles(
    list: ReadonlyArray<Pick<Projectile, "id" | "x" | "z" | "school" | "aoe" | "traveled" | "range">>,
  ): void {
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      let m = this.bolts.get(p.id);
      if (!m) {
        m = MeshBuilder.CreateSphere(`bolt${p.id}`, { diameter: p.aoe ? 0.26 : 0.32, segments: 6 }, this.scene);
        m.material = p.aoe ? this.bombMat : (p.school && this.schoolBolt.get(p.school)) || this.boltMat;
        m.isPickable = false;
        this.bolts.set(p.id, m);
      }
      // Bombs fly in an arc that peaks mid-flight; bolts fly flat.
      const arc = p.aoe ? Math.sin(Math.min(1, p.traveled / Math.max(1, p.range)) * Math.PI) * 2.2 : 0;
      m.position.set(p.x, CHEST + arc, p.z);
      m.rotation.y += 0.3;
    }
    for (const [id, m] of this.bolts) {
      if (!seen.has(id)) {
        if (m.material !== this.bombMat)
          this.burst(m.position.clone(), (m.material as StandardMaterial) ?? this.boltMat, 5, 0.25);
        m.dispose();
        this.bolts.delete(id);
      }
    }
  }

  /** Beams are derived from fighter action state, so they render identically on every client. */
  syncBeams(
    fighters: ReadonlyArray<Fighter>,
    poses: ReadonlyArray<Pose>,
    handOf: (id: number, hand: 0 | 1) => Vector3 | null = () => null,
  ): void {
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
        m.isPickable = false;
        this.beams.set(f.id, m);
      }
      const school = f.loadout.cls === "sorcerer" ? (f.loadout.school ?? "arcane") : null;
      // A flamethrower's stream is fire; a Sorcerer's beam takes their school's color.
      m.material = ITEMS[a.item].burnOnHit ? this.fireMat : (school && this.schoolBeam.get(school)) || this.beamMat;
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
      // From the casting hand (not the head) to chest height at the far end.
      const from = handOf(f.id, a.hand) ?? new Vector3(pose.x + dx * 0.4, CHEST, pose.z + dz * 0.4);
      const to = new Vector3(pose.x + dx * len, CHEST, pose.z + dz * len);
      const span = to.subtract(from);
      const l = span.length();
      m.scaling.set(a.meta === "twin" ? 1.8 : 1 + Math.sin(performance.now() / 30) * 0.15, l, 1);
      m.position.copyFrom(from.add(span.scale(0.5)));
      // The cylinder's axis is +Y; aim it along the span.
      m.rotationQuaternion = null;
      m.rotation.set(Math.acos(Math.max(-1, Math.min(1, span.y / l))), Math.atan2(span.x, span.z), 0);
    }
  }

  onEvent(e: SimEvent): void {
    switch (e.type) {
      case "explode": {
        // Bomb blast: a flash ball the size of the blast radius, a ground ring and debris.
        const ball = MeshBuilder.CreateSphere("blast", { diameter: 1, segments: 8 }, this.scene);
        ball.material = this.fireMat;
        ball.position.set(e.x, 0.6, e.z);
        this.transients.push({ mesh: ball, life: 0.35, max: 0.35, grow: e.radius * 5 });
        const ring = MeshBuilder.CreateTorus(
          "blastRing",
          { diameter: 1, thickness: 0.12, tessellation: 24 },
          this.scene,
        );
        ring.material = this.critMat;
        ring.position.set(e.x, 0.1, e.z);
        this.transients.push({ mesh: ring, life: 0.45, max: 0.45, grow: e.radius * 4.5 });
        this.burst(new Vector3(e.x, 0.7, e.z), this.sparkMat, 14, 0.5);
        break;
      }
      case "fire": {
        const len = Math.hypot(e.tx - e.x, e.tz - e.z);
        const m = MeshBuilder.CreateBox("tracer", { width: 0.04, height: 0.04, depth: 1 }, this.scene);
        m.material = this.tracerMat;
        m.isPickable = false;
        m.scaling.z = len;
        m.position.set((e.x + e.tx) / 2, CHEST, (e.z + e.tz) / 2);
        m.rotation.y = Math.atan2(e.tx - e.x, e.tz - e.z);
        this.transients.push({ mesh: m, life: 0.08, max: 0.08 });
        const flash = MeshBuilder.CreateSphere("muzzle", { diameter: 0.25, segments: 3 }, this.scene);
        flash.material = this.critMat;
        flash.position.set(e.x + Math.sin(m.rotation.y) * 0.8, CHEST, e.z + Math.cos(m.rotation.y) * 0.8);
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
