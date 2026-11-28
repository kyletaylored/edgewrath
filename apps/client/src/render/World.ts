import {
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  type Engine,
  GlowLayer,
  HemisphericLight,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  Vector3,
} from "@babylonjs/core";
import { ARENA_RADIUS } from "@edgewrath/content";
import { detectQuality, type Quality } from "./quality.js";

/**
 * The arena (PRD §6.2): a sand-floored colosseum at golden hour. The fight happens inside a low stone barrier at
 * ARENA_RADIUS; a sand walkway runs to a tall podium wall, and tiered seating with a crowd of simple figures rises
 * behind it to an arcade. The podium starts beyond the camera's reach (CameraRig clamps to ARENA_RADIUS + 3), so the
 * stands never clip the view. Everything is built from primitives and canvas-painted textures.
 */

const BARRIER_R = ARENA_RADIUS + 0.6;
const PODIUM_R = ARENA_RADIUS + 3.9; // 15.9 m, just outside the camera clamp
const PODIUM_H = 3.2;
const TIERS = 9;
const TREAD = 0.9;
const RISER = 0.55;
const ARCADE_R = PODIUM_R + 0.6 + TIERS * TREAD;
const ARCADE_TOP = PODIUM_H + TIERS * RISER + 4.2;

/** Seeded PRNG so the crowd and stones look the same every load. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Add per-pixel grain to whatever is painted on the canvas. */
function grain(ctx: CanvasRenderingContext2D, size: number, amount: number, seed: number): void {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const r = rng(seed);
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, (d[i] ?? 0) + n));
    d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] ?? 0) + n));
    d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] ?? 0) + n * 0.9));
  }
  ctx.putImageData(img, 0, 0);
}

/** Large soft blotches: weathering, damp, scuffs. */
function blotches(
  ctx: CanvasRenderingContext2D,
  size: number,
  n: number,
  color: string,
  maxR: number,
  seed: number,
): void {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = maxR * (0.3 + r() * 0.7);
    // Draw at wrapped offsets too, so the texture tiles without seams.
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const cx = x + ox;
        const cy = y + oy;
        if (cx + rad < 0 || cx - rad > size || cy + rad < 0 || cy - rad > size) continue;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, color);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      }
    }
  }
}

export class World {
  readonly scene: Scene;
  readonly shadows: ShadowGenerator;
  readonly glow: GlowLayer;
  private flames: { mesh: Mesh; seed: number }[] = [];
  private time = 0;
  private crowd: {
    mesh: Mesh;
    matrices: Float32Array;
    baseY: Float32Array;
    phase: Float32Array;
    rate: Float32Array;
    zeal: Float32Array;
  } | null = null;
  /** 0..1 crowd excitement, decays over a couple of seconds. */
  private excitement = 0;

  readonly quality: Quality;

  constructor(engine: Engine) {
    this.quality = detectQuality(engine);
    const low = this.quality === "low";
    if (low) engine.setHardwareScalingLevel(2);
    const scene = new Scene(engine);
    this.scene = scene;
    const haze = new Color3(0.86, 0.66, 0.5);
    scene.clearColor = new Color4(haze.r, haze.g, haze.b, 1);
    scene.ambientColor = new Color3(0.32, 0.28, 0.27);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.0065;
    scene.fogColor = haze;
    scene.skipPointerMovePicking = true;

    const hemi = new HemisphericLight("hemi", new Vector3(0.1, 1, -0.2), scene);
    hemi.intensity = 0.55;
    hemi.diffuse = new Color3(0.75, 0.8, 1);
    hemi.groundColor = new Color3(0.42, 0.3, 0.22);

    // Low golden-hour sun: long shadows across the sand, the far stands lit, the near ones in shade.
    const sun = new DirectionalLight("sun", new Vector3(-0.62, -0.58, 0.52), scene);
    sun.position = new Vector3(25, 26, -22);
    sun.intensity = 2.1;
    sun.diffuse = new Color3(1, 0.82, 0.62);

    this.shadows = new ShadowGenerator(low ? 256 : 1024, sun);
    sun.shadowEnabled = !low;
    this.shadows.usePercentageCloserFiltering = true;
    this.shadows.bias = 0.002;

    this.glow = new GlowLayer("glow", scene, { mainTextureSamples: 1, blurKernelSize: 24 });
    this.glow.isEnabled = !low;
    this.glow.intensity = 0.6;

    this.buildSky();
    this.buildFloor();
    this.buildBarrier();
    this.buildStands();
    if (!low) this.buildCrowd();
  }

  private mat(name: string, color: Color3, spec = 0.04): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = color;
    m.specularColor = new Color3(spec, spec, spec);
    return m;
  }

  private texture(name: string, size: number, paint: (ctx: CanvasRenderingContext2D) => void): DynamicTexture {
    const tex = new DynamicTexture(name, { width: size, height: size }, this.scene, true);
    paint(tex.getContext() as CanvasRenderingContext2D);
    tex.update();
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.anisotropicFilteringLevel = 8;
    return tex;
  }

  /** Sandstone ashlar: staggered blocks with mortar lines, weathering and grain. */
  private ashlar(name: string, rows: number, cols: number, base: [number, number, number], seed: number) {
    const size = 512;
    return this.texture(name, size, (ctx) => {
      const r = rng(seed);
      ctx.fillStyle = `rgb(${base[0] * 0.55},${base[1] * 0.55},${base[2] * 0.55})`;
      ctx.fillRect(0, 0, size, size);
      const bh = size / rows;
      const bw = size / cols;
      for (let y = 0; y < rows; y++) {
        const off = (y % 2) * bw * 0.5;
        for (let x = -1; x < cols; x++) {
          const k = 0.86 + r() * 0.22;
          ctx.fillStyle = `rgb(${base[0] * k},${base[1] * k},${base[2] * k})`;
          ctx.fillRect(x * bw + off + 2, y * bh + 2, bw - 4, bh - 4);
          // A lighter top edge and darker bottom edge read as bevels under the sun.
          ctx.fillStyle = "rgba(255,240,215,0.12)";
          ctx.fillRect(x * bw + off + 2, y * bh + 2, bw - 4, 3);
          ctx.fillStyle = "rgba(40,25,10,0.18)";
          ctx.fillRect(x * bw + off + 2, y * bh + bh - 6, bw - 4, 4);
        }
      }
      blotches(ctx, size, 26, "rgba(70,50,30,0.16)", 110, seed + 1);
      blotches(ctx, size, 12, "rgba(255,235,200,0.08)", 90, seed + 2);
      grain(ctx, size, 26, seed + 3);
    });
  }

  private buildSky(): void {
    const scene = this.scene;
    const sky = MeshBuilder.CreateSphere("sky", { diameter: 400, segments: 16, sideOrientation: Mesh.BACKSIDE }, scene);
    const tex = new DynamicTexture("skyTex", { width: 8, height: 256 }, scene, false);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, "#3d5a85");
    g.addColorStop(0.32, "#7c90b0");
    g.addColorStop(0.47, "#e0b48c");
    g.addColorStop(0.52, "#dba883");
    g.addColorStop(1, "#6b5345");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 256);
    tex.update();
    const m = new StandardMaterial("skyMat", scene);
    m.emissiveTexture = tex;
    m.disableLighting = true;
    m.backFaceCulling = false;
    m.fogEnabled = false;
    sky.material = m;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    this.glow.addExcludedMesh(sky);
  }

  private buildFloor(): void {
    const scene = this.scene;
    const floor = MeshBuilder.CreateDisc("floor", { radius: PODIUM_R + 0.2, tessellation: 96 }, scene);
    floor.rotation.x = Math.PI / 2;
    const size = this.quality === "low" ? 512 : 1024;
    const tex = this.texture("sandTex", size, (ctx) => {
      ctx.fillStyle = "#b8976a";
      ctx.fillRect(0, 0, size, size);
      blotches(ctx, size, 60, "rgba(120,85,50,0.22)", 160, 11);
      blotches(ctx, size, 40, "rgba(235,210,170,0.18)", 140, 12);
      // Raked arcs and scuffs from earlier bouts.
      const r = rng(13);
      ctx.lineCap = "round";
      for (let i = 0; i < 140; i++) {
        const x = r() * size;
        const y = r() * size;
        const len = 20 + r() * 90;
        const a = r() * Math.PI;
        ctx.strokeStyle = r() > 0.5 ? "rgba(90,62,36,0.16)" : "rgba(245,225,190,0.14)";
        ctx.lineWidth = 2 + r() * 5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(
          x + Math.cos(a) * len * 0.5 + 10,
          y + Math.sin(a) * len * 0.5,
          x + Math.cos(a) * len,
          y + Math.sin(a) * len,
        );
        ctx.stroke();
      }
      // Pebbles.
      for (let i = 0; i < 900; i++) {
        const k = 90 + r() * 80;
        ctx.fillStyle = `rgba(${k},${k * 0.8},${k * 0.6},0.5)`;
        ctx.beginPath();
        ctx.arc(r() * size, r() * size, 0.8 + r() * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      grain(ctx, size, 34, 14);
    });
    tex.uScale = 5;
    tex.vScale = 5;
    const m = this.mat("floorMat", new Color3(1, 1, 1));
    m.diffuseTexture = tex;
    floor.material = m;
    floor.receiveShadows = true;
    floor.freezeWorldMatrix();

    // A worn ring marks the fighting circle; the d20 sigil stays at its heart, because of course.
    const ring = MeshBuilder.CreateTorus(
      "ring",
      { diameter: ARENA_RADIUS * 2 - 0.6, thickness: 0.12, tessellation: 96 },
      scene,
    );
    ring.scaling.y = 0.02;
    ring.position.y = 0.005;
    ring.material = this.mat("ringMat", new Color3(0.45, 0.32, 0.2));
    ring.receiveShadows = true;
    const sigil = MeshBuilder.CreateTorus("sigil", { diameter: 3.2, thickness: 0.1, tessellation: 6 }, scene);
    sigil.scaling.y = 0.04;
    sigil.position.y = 0.005;
    sigil.material = this.mat("sigilMat", new Color3(0.42, 0.18, 0.13));
    sigil.receiveShadows = true;
    this.glow.addExcludedMesh(ring);
    this.glow.addExcludedMesh(sigil);
  }

  /** The low stone barrier at the edge of the fighting circle, with braziers. */
  private buildBarrier(): void {
    const scene = this.scene;
    const stoneTex = this.ashlar("barrierTex", 3, 4, [196, 168, 130], 21);
    const stone = this.mat("barrierMat", new Color3(1, 1, 1));
    stone.diffuseTexture = stoneTex;
    const capMat = this.mat("capMat", new Color3(0.72, 0.65, 0.55), 0.06);
    const segments = 48;
    const segW = (2 * Math.PI * BARRIER_R) / segments + 0.04;
    const base = MeshBuilder.CreateBox("barrierSeg", { width: segW, height: 1.05, depth: 0.7 }, scene);
    base.material = stone;
    base.isVisible = false;
    const capBase = MeshBuilder.CreateBox("capSeg", { width: segW + 0.04, height: 0.14, depth: 0.86 }, scene);
    capBase.material = capMat;
    capBase.isVisible = false;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const seg = base.createInstance(`barrier${i}`);
      seg.position.set(Math.sin(a) * BARRIER_R, 0.525, Math.cos(a) * BARRIER_R);
      seg.rotation.y = a;
      this.shadows.addShadowCaster(seg);
      seg.receiveShadows = true;
      const c = capBase.createInstance(`cap${i}`);
      c.position.set(Math.sin(a) * BARRIER_R, 1.12, Math.cos(a) * BARRIER_R);
      c.rotation.y = a;
    }

    // Bronze braziers on the barrier. Emissive + glow only: point lights would blow the per-material light budget.
    const bronze = this.mat("bronze", new Color3(0.42, 0.28, 0.16), 0.25);
    const flameMat = new StandardMaterial("flame", scene);
    flameMat.emissiveColor = new Color3(1, 0.55, 0.12);
    flameMat.disableLighting = true;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.sin(a) * BARRIER_R;
      const z = Math.cos(a) * BARRIER_R;
      const bowl = MeshBuilder.CreateCylinder(
        `brazier${i}`,
        { height: 0.32, diameterTop: 0.7, diameterBottom: 0.3, tessellation: 12 },
        scene,
      );
      bowl.position.set(x, 1.35, z);
      bowl.material = bronze;
      const stem = MeshBuilder.CreateCylinder(
        `brazierStem${i}`,
        { height: 0.2, diameter: 0.12, tessellation: 8 },
        scene,
      );
      stem.position.set(x, 1.22, z);
      stem.material = bronze;
      const flame = MeshBuilder.CreateSphere(`flame${i}`, { diameter: 0.5, segments: 6 }, scene);
      flame.scaling.set(1, 1.5, 1);
      flame.position.set(x, 1.72, z);
      flame.material = flameMat;
      this.flames.push({ mesh: flame, seed: i * 1.7 });
    }
  }

  /** Lathe a radial profile (x = radius, y = height) into a ring around the arena. */
  private ring(name: string, profile: [number, number][], mat: StandardMaterial, tessellation = 128): Mesh {
    const m = MeshBuilder.CreateLathe(
      name,
      {
        shape: profile.map(([r, y]) => new Vector3(r, y, 0)),
        tessellation,
        sideOrientation: Mesh.DOUBLESIDE,
      },
      this.scene,
    );
    m.material = mat;
    m.receiveShadows = true;
    m.isPickable = false;
    m.freezeWorldMatrix();
    return m;
  }

  private buildStands(): void {
    const scene = this.scene;
    // Podium wall: tall ashlar face with two gates.
    const podiumTex = this.ashlar("podiumTex", 6, 3, [188, 160, 124], 31);
    podiumTex.uScale = 40;
    podiumTex.vScale = 1;
    const podium = this.mat("podiumMat", new Color3(1, 1, 1));
    podium.diffuseTexture = podiumTex;
    this.ring(
      "podium",
      [
        [PODIUM_R, -0.05],
        [PODIUM_R, PODIUM_H],
      ],
      podium,
    );
    const parapetMat = this.mat("parapetMat", new Color3(0.66, 0.58, 0.48), 0.04);
    this.ring(
      "parapet",
      [
        [PODIUM_R - 0.08, PODIUM_H],
        [PODIUM_R - 0.08, PODIUM_H + 0.45],
        [PODIUM_R + 0.3, PODIUM_H + 0.45],
        [PODIUM_R + 0.3, PODIUM_H],
        [PODIUM_R + 0.6, PODIUM_H],
      ],
      parapetMat,
    );

    // Gates: dark arched openings with a portcullis, on the spawn axis.
    const gateTex = this.texture("gateTex", 256, (ctx) => {
      ctx.clearRect(0, 0, 256, 256);
      ctx.fillStyle = "#1a1310";
      ctx.beginPath();
      ctx.moveTo(28, 256);
      ctx.lineTo(28, 110);
      ctx.arc(128, 110, 100, Math.PI, 0);
      ctx.lineTo(228, 256);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#5a4636";
      ctx.lineWidth = 7;
      for (let x = 46; x < 220; x += 26) {
        ctx.beginPath();
        ctx.moveTo(x, 256);
        ctx.lineTo(x, 30);
        ctx.stroke();
      }
      for (let y = 70; y < 256; y += 36) {
        ctx.beginPath();
        ctx.moveTo(28, y);
        ctx.lineTo(228, y);
        ctx.stroke();
      }
      ctx.strokeStyle = "#c9b292";
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(22, 256);
      ctx.lineTo(22, 110);
      ctx.arc(128, 110, 106, Math.PI, 0);
      ctx.lineTo(234, 256);
      ctx.stroke();
    });
    tex2Clamp(gateTex);
    gateTex.hasAlpha = true;
    const gateMat = this.mat("gateMat", new Color3(1, 1, 1));
    gateMat.diffuseTexture = gateTex;
    gateMat.useAlphaFromDiffuseTexture = true;
    for (const a of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
      const g = MeshBuilder.CreatePlane(`gate${a}`, { width: 2.8, height: 2.8 }, scene);
      g.position.set(Math.sin(a) * (PODIUM_R - 0.03), 1.4, Math.cos(a) * (PODIUM_R - 0.03));
      g.rotation.y = a;
      g.material = gateMat;
      g.isPickable = false;
    }

    // Seating: stepped treads and risers.
    const seatTex = this.ashlar("seatTex", 2, 6, [204, 182, 148], 41);
    seatTex.uScale = 60;
    seatTex.vScale = TIERS;
    const seats = this.mat("seatMat", new Color3(1, 1, 1));
    seats.diffuseTexture = seatTex;
    const steps: [number, number][] = [[PODIUM_R + 0.6, PODIUM_H]];
    for (let i = 0; i < TIERS; i++) {
      const r = PODIUM_R + 0.6 + i * TREAD;
      const y = PODIUM_H + (i + 1) * RISER;
      steps.push([r, y], [r + TREAD, y]);
    }
    this.ring("cavea", steps, seats);

    // Arcade: the outer wall with arches, a cornice, and masts with pennants.
    const arcadeTex = this.texture("arcadeTex", 512, (ctx) => {
      ctx.fillStyle = "#bfa07c";
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = "rgba(60,40,24,0.25)";
      for (let y = 0; y < 512; y += 64) ctx.fillRect(0, y, 512, 3);
      // Two arches per tile; dark openings with a lit inner rim.
      for (let k = 0; k < 2; k++) {
        const cx = 128 + k * 256;
        ctx.fillStyle = "#2a1d16";
        ctx.beginPath();
        ctx.moveTo(cx - 78, 512);
        ctx.lineTo(cx - 78, 250);
        ctx.arc(cx, 250, 78, Math.PI, 0);
        ctx.lineTo(cx + 78, 512);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(240,215,175,0.35)";
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.arc(cx, 250, 86, Math.PI, 0);
        ctx.stroke();
        // Engaged column between arches.
        ctx.fillStyle = "rgba(255,240,210,0.14)";
        ctx.fillRect(cx + 108, 120, 40, 392);
        ctx.fillStyle = "rgba(50,30,18,0.2)";
        ctx.fillRect(cx + 140, 120, 8, 392);
      }
      ctx.fillStyle = "rgba(255,235,200,0.2)";
      ctx.fillRect(0, 96, 512, 16);
      blotches(ctx, 512, 24, "rgba(70,48,30,0.18)", 120, 51);
      grain(ctx, 512, 22, 52);
    });
    arcadeTex.uScale = 36;
    arcadeTex.vScale = 1;
    const arcade = this.mat("arcadeMat", new Color3(1, 1, 1));
    arcade.diffuseTexture = arcadeTex;
    const seatTop = PODIUM_H + TIERS * RISER;
    this.ring(
      "arcade",
      [
        [ARCADE_R, seatTop - 0.05],
        [ARCADE_R, ARCADE_TOP],
      ],
      arcade,
    );
    this.ring(
      "cornice",
      [
        [ARCADE_R - 0.05, ARCADE_TOP],
        [ARCADE_R - 0.35, ARCADE_TOP + 0.2],
        [ARCADE_R - 0.35, ARCADE_TOP + 0.55],
        [ARCADE_R + 0.4, ARCADE_TOP + 0.55],
      ],
      parapetMat,
    );

    const wood = this.mat("mast", new Color3(0.36, 0.25, 0.16));
    const cloth = [
      this.mat("pennantRed", new Color3(0.66, 0.2, 0.15)),
      this.mat("pennantBone", new Color3(0.86, 0.8, 0.68)),
    ];
    for (const c of cloth) c.backFaceCulling = false;
    const masts = 24;
    const mast = MeshBuilder.CreateCylinder("mastBase", { height: 5, diameter: 0.16, tessellation: 6 }, scene);
    mast.material = wood;
    mast.isVisible = false;
    for (let i = 0; i < masts; i++) {
      const a = (i / masts) * Math.PI * 2;
      const r = ARCADE_R - 0.15;
      const m = mast.createInstance(`mast${i}`);
      m.position.set(Math.sin(a) * r, ARCADE_TOP + 0.55 + 2.5, Math.cos(a) * r);
      const p = MeshBuilder.CreatePlane(`pennant${i}`, { width: 0.9, height: 1.8 }, scene);
      p.position.set(Math.sin(a) * (r - 0.05), ARCADE_TOP + 4.1, Math.cos(a) * (r - 0.05));
      p.rotation.y = a + Math.PI / 2;
      p.material = cloth[i % 2] ?? null;
      p.isPickable = false;
    }
  }

  /** A seated, faceless crowd: one merged figure drawn as thin instances, tinted per instance. */
  private buildCrowd(): void {
    const scene = this.scene;
    const body = MeshBuilder.CreateCylinder(
      "cBody",
      { height: 0.62, diameterTop: 0.3, diameterBottom: 0.42, tessellation: 7 },
      scene,
    );
    body.position.y = 0.31;
    const head = MeshBuilder.CreateIcoSphere("cHead", { radius: 0.13, subdivisions: 1 }, scene);
    head.position.y = 0.74;
    const fig = Mesh.MergeMeshes([body, head], true, true) as Mesh;
    fig.name = "crowd";
    const m = this.mat("crowdMat", new Color3(1, 1, 1));
    fig.material = m;
    fig.isPickable = false;
    fig.alwaysSelectAsActiveMesh = true;

    const palette = [
      "#8a6a48",
      "#9c4636",
      "#d2c3a6",
      "#56646e",
      "#77793f",
      "#b08f60",
      "#6a4a5c",
      "#e0d6c2",
      "#3f4a3a",
      "#a35a3a",
    ].map((h) => Color3.FromHexString(h));
    const r = rng(77);
    const mats: number[] = [];
    const colors: number[] = [];
    const baseY: number[] = [];
    const phase: number[] = [];
    const rate: number[] = [];
    const zeal: number[] = [];
    const gates = [0, Math.PI, Math.PI / 2, -Math.PI / 2];
    for (let i = 0; i < TIERS; i++) {
      const rad = PODIUM_R + 0.6 + i * TREAD + TREAD * 0.42;
      const y = PODIUM_H + (i + 1) * RISER;
      const n = Math.floor((2 * Math.PI * rad) / 0.62);
      const fill = 0.58 + (TIERS - i) * 0.025; // lower rows are fuller
      for (let k = 0; k < n; k++) {
        if (r() > fill) continue;
        const a = (k / n) * Math.PI * 2 + (r() - 0.5) * 0.01;
        // Leave the boxes above the gates for the (absent) dignitaries.
        if (i < 2 && gates.some((g) => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) < 0.08)) continue;
        const s = 0.9 + r() * 0.22;
        const mat = Matrix.Compose(
          new Vector3(s, s * (0.92 + r() * 0.16), s),
          // Face the arena center, give or take a glance at a neighbour.
          Quaternion.RotationAxis(Vector3.Up(), a + Math.PI + (r() - 0.5) * 0.4),
          new Vector3(Math.sin(a) * rad, y, Math.cos(a) * rad),
        );
        mats.push(...mat.asArray());
        const c = palette[Math.floor(r() * palette.length)] ?? palette[0];
        const k2 = 0.75 + r() * 0.3;
        colors.push((c?.r ?? 1) * k2, (c?.g ?? 1) * k2, (c?.b ?? 1) * k2, 1);
        baseY.push(y);
        phase.push(r() * Math.PI * 2);
        rate.push(5 + r() * 5);
        zeal.push(0.3 + r() * 0.7);
      }
    }
    const matrices = new Float32Array(mats);
    fig.thinInstanceSetBuffer("matrix", matrices, 16, false);
    fig.thinInstanceSetBuffer("color", new Float32Array(colors), 4, true);
    this.crowd = {
      mesh: fig,
      matrices,
      baseY: new Float32Array(baseY),
      phase: new Float32Array(phase),
      rate: new Float32Array(rate),
      zeal: new Float32Array(zeal),
    };
  }

  /** Get the crowd on its feet (0..1). Big moments stack; it calms down on its own. */
  cheer(amount: number): void {
    this.excitement = Math.min(1, this.excitement + amount);
  }

  get crowdExcitement(): number {
    return this.excitement;
  }

  update(dt: number): void {
    this.time += dt;
    for (const f of this.flames) {
      const flicker = 0.85 + Math.sin(this.time * 11 + f.seed) * 0.08 + Math.sin(this.time * 23 + f.seed * 2) * 0.05;
      f.mesh.scaling.y = 1.2 + flicker * 0.45;
    }
    this.excitement = Math.max(0, this.excitement - dt * 0.4);
    const c = this.crowd;
    if (!c) return;
    const t = this.time;
    const ex = this.excitement;
    const n = c.baseY.length;
    for (let i = 0; i < n; i++) {
      // Idle: an occasional fidget. Excited: hopping in place, the keenest highest.
      const zeal = c.zeal[i] ?? 0;
      const wave = Math.sin(t * (c.rate[i] ?? 6) + (c.phase[i] ?? 0));
      const idle = Math.max(0, Math.sin(t * 0.7 + (c.phase[i] ?? 0) * 3)) ** 12 * 0.06;
      const hop = Math.max(0, wave) * ex * zeal * 0.32;
      c.matrices[i * 16 + 13] = (c.baseY[i] ?? 0) + idle + hop;
    }
    c.mesh.thinInstanceBufferUpdated("matrix");
  }
}

function tex2Clamp(t: Texture): void {
  t.wrapU = Texture.CLAMP_ADDRESSMODE;
  t.wrapV = Texture.CLAMP_ADDRESSMODE;
}
