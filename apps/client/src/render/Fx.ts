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
  gravity?: number;
}

interface FlameStreamEmitter {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  reach: number;
  tail: number;
}

interface BurnEmitter {
  x: number;
  z: number;
  radius: number;
  fade: number;
}

const FLAME_STREAM_LOBES = 6;
const BURN_TONGUES = 4;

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
  private flameCoreMat: StandardMaterial;
  private flameTipMat: StandardMaterial;
  private schoolBeam = new Map<SpellSchool, StandardMaterial>();
  private flameStreams = new Map<number, Mesh[]>();
  private burnFlames = new Map<number, Mesh[]>();
  private activeStreams: FlameStreamEmitter[] = [];
  private activeBurns: BurnEmitter[] = [];
  private time = 0;
  private puffAcc = 0;
  private emberAcc = 0;

  constructor(private scene: Scene) {
    this.boltMat = emissive(scene, "boltMat", new Color3(0.5, 0.7, 1));
    this.tracerMat = emissive(scene, "tracerMat", new Color3(1, 0.85, 0.4), 0.9);
    this.sparkMat = emissive(scene, "sparkMat", new Color3(1, 0.5, 0.2));
    this.critMat = emissive(scene, "critMat", new Color3(1, 0.85, 0.1));
    this.parryMat = emissive(scene, "parryMat", new Color3(0.6, 0.9, 1), 0.7);
    this.blockMat = emissive(scene, "blockMat", new Color3(0.8, 0.8, 0.8), 0.8);
    this.beamMat = emissive(scene, "beamMat", new Color3(0.55, 0.75, 1), 0.75);
    this.bombMat = emissive(scene, "bombMat", new Color3(0.35, 0.22, 0.12));
    this.fireMat = emissive(scene, "fireMat", new Color3(1, 0.5, 0.12), 0.82);
    this.flameCoreMat = emissive(scene, "flameCoreMat", new Color3(1, 0.9, 0.42), 0.92);
    this.flameTipMat = emissive(scene, "flameTipMat", new Color3(0.92, 0.24, 0.06), 0.62);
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

  /** Beams and flame streams are derived from fighter state, so they render identically on every client. */
  syncBeams(
    fighters: ReadonlyArray<Fighter>,
    poses: ReadonlyArray<Pose>,
    handOf: (id: number, hand: 0 | 1) => Vector3 | null = () => null,
  ): void {
    const seenBeams = new Set<number>();
    const seenFlames = new Set<number>();
    this.activeStreams = [];

    for (const f of fighters) {
      const a = f.action;
      const pose = poses[f.id];
      if (!f.active || f.hp <= 0 || !pose || !a || a.kind !== "beam") continue;

      const isFlame = !!ITEMS[a.item].burnOnHit;
      const def = a.heavy ? ITEMS[a.item].hold : ITEMS[a.item].tap;
      const range = def.kind === "beam" ? def.range : 25;
      const dx = Math.sin(pose.face);
      const dz = Math.cos(pose.face);
      let len = range;
      for (const o of fighters) {
        const op = poses[o.id];
        if (o.id === f.id || o.team === f.team || !o.active || !op || o.hp <= 0) continue;
        const t = rayCircle(pose.x, pose.z, dx, dz, op.x, op.z, o.radius || BODY_RADIUS, range);
        if (t >= 0) len = Math.min(len, t);
      }

      if (isFlame) {
        // Tap beams stop channeling on release (1 tick of sim active), so keep a short gout visible into recovery.
        const minStream = a.heavy ? 0.2 : 0.28;
        const streamDur = Math.max(a.active, minStream);
        const streamAge = a.t - a.windup;
        if (streamAge < 0 || streamAge >= streamDur) continue;
        seenFlames.add(f.id);

        const weaponHand: 0 | 1 = ITEMS[a.item].twoHanded ? 1 : a.hand;
        const grip = handOf(f.id, weaponHand) ?? new Vector3(pose.x + dx * 0.4, CHEST, pose.z + dz * 0.4);
        const nozzleX = grip.x + dx * 0.55;
        const nozzleY = grip.y + 0.05;
        const nozzleZ = grip.z + dz * 0.55;
        const surge = Math.min(1, 0.35 + streamAge / 0.09);
        const tail = !a.heavy && streamAge > streamDur - 0.09 ? Math.max(0.2, (streamDur - streamAge) / 0.09) : 1;
        const reach = Math.max(0.55, len - 0.55) * surge;
        const px = dz;
        const pz = -dx;

        let lobes = this.flameStreams.get(f.id);
        if (!lobes) {
          lobes = [];
          for (let i = 0; i < FLAME_STREAM_LOBES; i++) {
            const lobe = MeshBuilder.CreateSphere(`flameStream_${f.id}_${i}`, { diameter: 1, segments: 5 }, this.scene);
            lobe.material = i < 2 ? this.flameCoreMat : i < 4 ? this.fireMat : this.flameTipMat;
            lobe.isPickable = false;
            lobes.push(lobe);
          }
          this.flameStreams.set(f.id, lobes);
        }

        for (let i = 0; i < lobes.length; i++) {
          const lobe = lobes[i] as Mesh;
          const u = (i + 0.5) / lobes.length;
          const d = reach * u;
          const w = this.time * 18 - u * 7 + f.id * 1.7;
          const sway = Math.sin(w) * (0.04 + u * 0.22);
          const lift = u * u * 0.26 + Math.cos(w * 1.3) * (0.03 + u * 0.09);
          const cone = (0.18 + u * 0.58) * (0.85 + 0.2 * Math.sin(this.time * 23 - u * 6 + i)) * tail;
          lobe.setEnabled(true);
          lobe.position.set(nozzleX + dx * d + px * sway, nozzleY + lift, nozzleZ + dz * d + pz * sway);
          lobe.scaling.set(cone, cone * (0.85 + u * 0.35), cone * 1.25);
          lobe.rotation.y = pose.face + sway * 0.6;
        }
        this.activeStreams.push({ x: nozzleX, y: nozzleY, z: nozzleZ, dx, dz, reach, tail });
        continue;
      }

      if (a.t < a.windup || a.t >= a.windup + a.active) continue;
      seenBeams.add(f.id);
      let m = this.beams.get(f.id);
      if (!m) {
        m = MeshBuilder.CreateCylinder(`beam${f.id}`, { diameter: 0.18, height: 1, tessellation: 6 }, this.scene);
        m.isPickable = false;
        this.beams.set(f.id, m);
      }
      const school = f.loadout.cls === "sorcerer" ? (f.loadout.school ?? "arcane") : null;
      m.material = (school && this.schoolBeam.get(school)) || this.beamMat;
      m.setEnabled(true);
      // From the casting hand (not the head) to chest height at the far end.
      const from = handOf(f.id, a.hand) ?? new Vector3(pose.x + dx * 0.4, CHEST, pose.z + dz * 0.4);
      const to = new Vector3(pose.x + dx * len, CHEST, pose.z + dz * len);
      const span = to.subtract(from);
      const l = Math.max(0.01, span.length());
      m.scaling.set(a.meta === "twin" ? 1.8 : 1 + Math.sin(this.time * 33) * 0.15, l, 1);
      m.position.copyFrom(from.add(span.scale(0.5)));
      // The cylinder's axis is +Y; aim it along the span.
      m.rotationQuaternion = null;
      m.rotation.set(Math.acos(Math.max(-1, Math.min(1, span.y / l))), Math.atan2(span.x, span.z), 0);
    }

    for (const [id, m] of this.beams) {
      if (!seenBeams.has(id)) m.setEnabled(false);
    }
    for (const [id, lobes] of this.flameStreams) {
      if (!seenFlames.has(id)) for (const m of lobes) m.setEnabled(false);
    }

    this.syncBurns(fighters, poses);
  }

  /** Clinging flame tongues and rising sparks on any fighter currently taking burn damage. */
  syncBurns(fighters: ReadonlyArray<Fighter>, poses: ReadonlyArray<Pose>): void {
    const seenBurns = new Set<number>();
    this.activeBurns = [];

    for (const f of fighters) {
      const pose = poses[f.id];
      if (!f.active || f.hp <= 0 || !pose || !f.burn || f.burn.t <= 0) continue;
      seenBurns.add(f.id);

      let tongues = this.burnFlames.get(f.id);
      if (!tongues) {
        tongues = [];
        for (let i = 0; i < BURN_TONGUES; i++) {
          const tongue = MeshBuilder.CreateSphere(
            `burnFlame_${f.id}_${i}`,
            { diameter: 0.26, segments: 5 },
            this.scene,
          );
          tongue.material = i === 0 ? this.flameCoreMat : i < 3 ? this.fireMat : this.flameTipMat;
          tongue.isPickable = false;
          tongues.push(tongue);
        }
        this.burnFlames.set(f.id, tongues);
      }

      const fade = Math.min(1, f.burn.t / 0.25);
      const rad = (f.radius || BODY_RADIUS) * 0.62;
      for (let i = 0; i < tongues.length; i++) {
        const tongue = tongues[i] as Mesh;
        const ang = this.time * 2.8 + i * ((Math.PI * 2) / tongues.length) + f.id * 1.1;
        const baseY = 0.56 + i * 0.2;
        const flick = 0.82 + 0.26 * Math.sin(this.time * 17 + i * 2.1) + 0.14 * Math.cos(this.time * 29 + i);
        tongue.setEnabled(true);
        tongue.position.set(
          pose.x + Math.cos(ang) * rad,
          baseY + Math.sin(this.time * 9 + i * 1.7) * 0.08,
          pose.z + Math.sin(ang) * rad,
        );
        tongue.scaling.set(0.85 * fade, 1.65 * flick * fade, 0.85 * fade);
      }
      this.activeBurns.push({ x: pose.x, z: pose.z, radius: (f.radius || BODY_RADIUS) * 0.7, fade });
    }

    for (const [id, tongues] of this.burnFlames) {
      if (!seenBurns.has(id)) for (const m of tongues) m.setEnabled(false);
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
    const stepDt = Math.min(0.1, Math.max(0, dt));
    this.time += stepDt;

    if (this.activeStreams.length > 0 && stepDt > 0) {
      this.puffAcc = Math.min(6, this.puffAcc + stepDt * 42);
      while (this.puffAcc >= 1) {
        this.puffAcc -= 1;
        for (const s of this.activeStreams) this.spawnFlamePuff(s);
      }
    } else {
      this.puffAcc = 0;
    }

    if (this.activeBurns.length > 0 && stepDt > 0) {
      this.emberAcc = Math.min(4, this.emberAcc + stepDt * 18);
      while (this.emberAcc >= 1) {
        this.emberAcc -= 1;
        for (const b of this.activeBurns) this.spawnBurnEmber(b);
      }
    } else {
      this.emberAcc = 0;
    }

    const keep: Transient[] = [];
    for (const t of this.transients) {
      t.life -= dt;
      if (t.life <= 0) {
        t.mesh.dispose();
        continue;
      }
      if (t.vel) {
        t.mesh.position.addInPlace(t.vel.scale(dt));
        t.vel.y += (t.gravity ?? -9) * dt;
      }
      if (t.grow) t.mesh.scaling.scaleInPlace(Math.max(0.05, 1 + t.grow * dt));
      keep.push(t);
    }
    this.transients = keep;
  }

  private spawnFlamePuff(s: FlameStreamEmitter): void {
    const m = MeshBuilder.CreateSphere("flamePuff", { diameter: 0.22 * s.tail, segments: 4 }, this.scene);
    const pick = Math.random();
    m.material = pick < 0.28 ? this.flameCoreMat : pick < 0.72 ? this.fireMat : this.flameTipMat;
    m.isPickable = false;
    m.position.set(s.x, s.y + (Math.random() - 0.5) * 0.08, s.z);
    const spread = (Math.random() - 0.5) * 0.34;
    const baseAng = Math.atan2(s.dx, s.dz) + spread;
    const life = 0.32 + Math.random() * 0.1;
    const speed = (s.reach / life) * (0.85 + Math.random() * 0.3);
    const vel = new Vector3(Math.sin(baseAng) * speed, 0.35 + Math.random() * 0.85, Math.cos(baseAng) * speed);
    this.transients.push({ mesh: m, life, max: life, vel, grow: 4.0, gravity: 3.2 });
  }

  private spawnBurnEmber(b: BurnEmitter): void {
    const m = MeshBuilder.CreateBox("burnEmber", { size: 0.075 * b.fade }, this.scene);
    m.material = Math.random() < 0.45 ? this.flameCoreMat : this.fireMat;
    m.isPickable = false;
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * b.radius;
    m.position.set(b.x + Math.cos(a) * r, 0.48 + Math.random() * 0.75, b.z + Math.sin(a) * r);
    const vel = new Vector3((Math.random() - 0.5) * 1.1, 1.8 + Math.random() * 1.3, (Math.random() - 0.5) * 1.1);
    this.transients.push({ mesh: m, life: 0.42, max: 0.42, vel, grow: -1.3, gravity: 1.2 });
  }

  dispose(): void {
    for (const m of this.bolts.values()) m.dispose();
    for (const m of this.beams.values()) m.dispose();
    for (const lobes of this.flameStreams.values()) for (const m of lobes) m.dispose();
    for (const tongues of this.burnFlames.values()) for (const m of tongues) m.dispose();
    for (const t of this.transients) t.mesh.dispose();
    this.bolts.clear();
    this.beams.clear();
    this.flameStreams.clear();
    this.burnFlames.clear();
    this.activeStreams = [];
    this.activeBurns = [];
    this.transients = [];
  }
}
