import {
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  type Engine,
  GlowLayer,
  HemisphericLight,
  type Mesh,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  Vector3,
} from "@babylonjs/core";
import { ARENA_RADIUS } from "@edgewrath/content";

/** The arena: a flat 12 m circle with a wall boundary (PRD §6.2). Built procedurally from primitives. */
export class World {
  readonly scene: Scene;
  readonly shadows: ShadowGenerator;
  readonly glow: GlowLayer;
  private torches: { flame: Mesh; seed: number }[] = [];
  private time = 0;

  constructor(engine: Engine) {
    const scene = new Scene(engine);
    this.scene = scene;
    scene.clearColor = new Color4(0.42, 0.55, 0.72, 1);
    scene.ambientColor = new Color3(0.3, 0.3, 0.35);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.012;
    scene.fogColor = new Color3(0.42, 0.55, 0.72);
    scene.skipPointerMovePicking = true;

    const hemi = new HemisphericLight("hemi", new Vector3(0.2, 1, 0.1), scene);
    hemi.intensity = 0.65;
    hemi.groundColor = new Color3(0.25, 0.2, 0.18);

    const sun = new DirectionalLight("sun", new Vector3(-0.45, -1, 0.35), scene);
    sun.position = new Vector3(15, 30, -12);
    sun.intensity = 1.6;
    sun.diffuse = new Color3(1, 0.93, 0.82);

    this.shadows = new ShadowGenerator(1024, sun);
    this.shadows.usePercentageCloserFiltering = true;
    this.shadows.bias = 0.002;

    this.glow = new GlowLayer("glow", scene, { mainTextureSamples: 1, blurKernelSize: 24 });
    this.glow.intensity = 0.7;

    this.buildFloor();
    this.buildWall();
    this.buildScenery();
  }

  private mat(name: string, color: Color3, spec = 0.05): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = color;
    m.specularColor = new Color3(spec, spec, spec);
    return m;
  }

  private buildFloor(): void {
    const scene = this.scene;
    const floor = MeshBuilder.CreateDisc("floor", { radius: ARENA_RADIUS + 0.4, tessellation: 48 }, scene);
    floor.rotation.x = Math.PI / 2;
    const tex = new DynamicTexture("floorTex", { width: 512, height: 512 }, scene, true);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = "#8a7a62";
    ctx.fillRect(0, 0, 512, 512);
    // Flagstones.
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const shade = 110 + ((x * 7 + y * 13) % 5) * 9;
        ctx.fillStyle = `rgb(${shade + 20},${shade + 8},${shade - 12})`;
        ctx.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
      }
    }
    ctx.strokeStyle = "rgba(60,45,30,0.6)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(256, 256, 120, 0, Math.PI * 2);
    ctx.stroke();
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = 4;
    tex.vScale = 4;
    const m = this.mat("floorMat", new Color3(1, 1, 1));
    m.diffuseTexture = tex;
    floor.material = m;
    floor.receiveShadows = true;
    floor.freezeWorldMatrix();

    // Center sigil: a giant d20 emblem, because of course.
    const sigil = MeshBuilder.CreateTorus("sigil", { diameter: 3.2, thickness: 0.08, tessellation: 6 }, scene);
    sigil.position.y = 0.0;
    sigil.scaling.y = 0.1;
    const sm = this.mat("sigilMat", new Color3(0.22, 0.15, 0.1));
    this.glow.addExcludedMesh(sigil);
    sigil.material = sm;
    sigil.receiveShadows = true;

    const outer = MeshBuilder.CreateGround("outer", { width: 120, height: 120 }, scene);
    outer.position.y = -0.02;
    outer.material = this.mat("grass", new Color3(0.32, 0.45, 0.22));
    outer.receiveShadows = true;
    outer.freezeWorldMatrix();
  }

  private buildWall(): void {
    const scene = this.scene;
    const stone = this.mat("wallMat", new Color3(0.52, 0.48, 0.44));
    const cap = this.mat("capMat", new Color3(0.4, 0.36, 0.33));
    const segments = 36;
    const r = ARENA_RADIUS + 0.6;
    const base = MeshBuilder.CreateBox(
      "wallSeg",
      { width: (2 * Math.PI * r) / segments + 0.05, height: 1.1, depth: 0.8 },
      scene,
    );
    base.material = stone;
    base.isVisible = false;
    const capBase = MeshBuilder.CreateBox(
      "capSeg",
      { width: (2 * Math.PI * r) / segments + 0.1, height: 0.18, depth: 1 },
      scene,
    );
    capBase.material = cap;
    capBase.isVisible = false;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const seg = base.createInstance(`wall${i}`);
      seg.position.set(Math.sin(a) * r, 0.55 + (i % 3) * 0.03, Math.cos(a) * r);
      seg.rotation.y = a;
      this.shadows.addShadowCaster(seg);
      seg.receiveShadows = true;
      const c = capBase.createInstance(`cap${i}`);
      c.position.set(Math.sin(a) * r, 1.15, Math.cos(a) * r);
      c.rotation.y = a;
    }

    // Torches around the ring.
    const post = this.mat("post", new Color3(0.3, 0.2, 0.12));
    const flameMat = new StandardMaterial("flame", scene);
    flameMat.emissiveColor = new Color3(1, 0.55, 0.1);
    flameMat.disableLighting = true;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;
      const x = Math.sin(a) * (r + 0.1);
      const z = Math.cos(a) * (r + 0.1);
      const p = MeshBuilder.CreateCylinder(`torch${i}`, { height: 1.2, diameter: 0.12, tessellation: 6 }, scene);
      p.position.set(x, 1.8, z);
      p.material = post;
      const flame = MeshBuilder.CreateSphere(`flame${i}`, { diameter: 0.32, segments: 4 }, scene);
      flame.position.set(x, 2.5, z);
      flame.material = flameMat;
      // Emissive + glow only: extra point lights would blow the per-material light budget.
      this.torches.push({ flame, seed: i * 1.7 });
    }
  }

  private buildScenery(): void {
    const scene = this.scene;
    const wood = this.mat("crate", new Color3(0.55, 0.38, 0.2));
    const cloth = [new Color3(0.7, 0.15, 0.15), new Color3(0.15, 0.3, 0.65), new Color3(0.8, 0.65, 0.15)];
    const crate = MeshBuilder.CreateBox("crate", { size: 1 }, scene);
    crate.material = wood;
    crate.isVisible = false;
    for (let i = 0; i < 14; i++) {
      const a = i * 2.39996;
      const d = ARENA_RADIUS + 3 + (i % 4) * 1.6;
      const c = crate.createInstance(`crate${i}`);
      const s = 0.7 + (i % 3) * 0.3;
      c.scaling.setAll(s);
      c.position.set(Math.sin(a) * d, s / 2, Math.cos(a) * d);
      c.rotation.y = a * 3;
      this.shadows.addShadowCaster(c);
    }
    // Banners and spectator stands (rough blocks).
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const d = ARENA_RADIUS + 7;
      const stand = MeshBuilder.CreateBox(`stand${i}`, { width: 8, height: 2.5, depth: 3 }, scene);
      stand.position.set(Math.sin(a) * d, 1.25, Math.cos(a) * d);
      stand.rotation.y = a;
      stand.material = this.mat(`standMat${i}`, new Color3(0.45, 0.35, 0.28));
      const banner = MeshBuilder.CreatePlane(`banner${i}`, { width: 1.6, height: 3.2 }, scene);
      banner.position.set(Math.sin(a) * (d - 1.6), 4, Math.cos(a) * (d - 1.6));
      banner.rotation.y = a + Math.PI;
      const bm = this.mat(`bannerMat${i}`, cloth[i % cloth.length] ?? new Color3(1, 1, 1));
      bm.backFaceCulling = false;
      banner.material = bm;
      const pole = MeshBuilder.CreateCylinder(`pole${i}`, { height: 6, diameter: 0.1, tessellation: 6 }, scene);
      pole.position.set(banner.position.x, 3, banner.position.z);
      pole.material = wood;
    }
  }

  update(dt: number): void {
    this.time += dt;
    for (const t of this.torches) {
      const flicker = 0.85 + Math.sin(this.time * 11 + t.seed) * 0.08 + Math.sin(this.time * 23 + t.seed * 2) * 0.05;
      t.flame.scaling.y = 0.9 + flicker * 0.3;
    }
  }
}
