import {
  Color3,
  type Mesh,
  MeshBuilder,
  type Scene,
  type ShadowGenerator,
  StandardMaterial,
  TransformNode,
  type Vector3,
} from "@babylonjs/core";
import { ITEMS, type ItemId } from "@edgewrath/content";
import { type Fighter, handItem } from "@edgewrath/sim";
import type { Pose } from "./CameraRig.js";

/**
 * Procedural low-poly fighter. Every fighter shares the same mesh layout ("rig"):
 * tiers, classes and armor weights are material swaps and toggled parts on shared
 * meshes (PRD §3.4). Hand items attach to the hand nodes ("hand bones").
 *
 * KayKit GLBs can replace this later by implementing the same update() contract.
 */

interface ArmPose {
  x: number;
  y: number;
  z: number;
}

const REST_R: ArmPose = { x: -0.35, y: 0.05, z: 0.08 };
const REST_L: ArmPose = { x: -0.35, y: -0.05, z: -0.08 };

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpPose(a: ArmPose, b: ArmPose, t: number): ArmPose {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function ease(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

const PALETTE = {
  barbarianSkin: new Color3(0.85, 0.62, 0.45),
  sorcererSkin: new Color3(0.93, 0.78, 0.66),
  barbarianCloth: new Color3(0.55, 0.18, 0.12),
  sorcererCloth: new Color3(0.38, 0.2, 0.6),
  denim: new Color3(0.25, 0.38, 0.62),
  cardigan: new Color3(0.62, 0.52, 0.32),
  plate: new Color3(0.68, 0.7, 0.74),
  leather: new Color3(0.45, 0.3, 0.18),
  steel: new Color3(0.78, 0.8, 0.85),
  wood: new Color3(0.45, 0.3, 0.16),
};

export class FighterView {
  readonly kind = "procedural";
  readonly root: TransformNode;
  private body: TransformNode;
  private shoulders: [TransformNode, TransformNode];
  private hands: [TransformNode, TransformNode];
  private hips: [TransformNode, TransformNode];
  private head: Mesh;
  private skinMat: StandardMaterial;
  private torsoMat: StandardMaterial;
  private legMat: StandardMaterial;
  private parts: Record<string, Mesh[]> = {};
  private itemMeshes: [TransformNode | null, TransformNode | null] = [null, null];
  private itemKey = "";
  private walkPhase = 0;
  private fumbleT = 0;
  private flinchT = 0;
  private time = 0;
  private telegraphMats: StandardMaterial[] = [];

  constructor(
    private scene: Scene,
    shadows: ShadowGenerator,
    readonly fighter: Fighter,
    tint: Color3,
  ) {
    const cls = fighter.loadout.cls;
    const n = `f${fighter.id}`;
    this.root = new TransformNode(`${n}root`, scene);
    this.body = new TransformNode(`${n}body`, scene);
    this.body.parent = this.root;
    this.body.position.y = 0.95;

    this.skinMat = this.mat(`${n}skin`, cls === "barbarian" ? PALETTE.barbarianSkin : PALETTE.sorcererSkin);
    this.torsoMat = this.mat(`${n}torso`, PALETTE.leather);
    this.legMat = this.mat(`${n}legs`, PALETTE.denim);
    const clothMat = this.mat(`${n}cloth`, cls === "barbarian" ? PALETTE.barbarianCloth : PALETTE.sorcererCloth);
    const tintMat = this.mat(`${n}tint`, tint);
    const plateMat = this.mat(`${n}plate`, PALETTE.plate, 0.6);

    const scale = cls === "barbarian" ? 1.08 : 0.95;
    this.root.scaling.setAll(scale);

    const torso = MeshBuilder.CreateBox(`${n}torsoMesh`, { width: 0.56, height: 0.62, depth: 0.32 }, scene);
    torso.parent = this.body;
    torso.position.y = 0.32;
    torso.material = this.torsoMat;
    const belt = MeshBuilder.CreateBox(`${n}belt`, { width: 0.58, height: 0.1, depth: 0.34 }, scene);
    belt.parent = this.body;
    belt.position.y = 0.04;
    belt.material = tintMat;

    this.head = MeshBuilder.CreateSphere(`${n}head`, { diameter: 0.4, segments: 4 }, scene);
    this.head.parent = this.body;
    this.head.position.y = 0.86;
    this.head.material = this.skinMat;
    const nose = MeshBuilder.CreateBox(`${n}nose`, { width: 0.07, height: 0.09, depth: 0.1 }, scene);
    nose.parent = this.head;
    nose.position.set(0, -0.02, 0.2);
    nose.material = this.skinMat;

    // Class headgear.
    if (cls === "barbarian") {
      const band = MeshBuilder.CreateCylinder(`${n}band`, { diameter: 0.42, height: 0.08, tessellation: 8 }, scene);
      band.parent = this.head;
      band.position.y = 0.08;
      band.material = clothMat;
      const hornL = MeshBuilder.CreateCylinder(
        `${n}hornL`,
        { diameterTop: 0, diameterBottom: 0.09, height: 0.28, tessellation: 5 },
        scene,
      );
      hornL.parent = this.head;
      hornL.position.set(-0.2, 0.18, 0);
      hornL.rotation.z = 0.7;
      hornL.material = this.mat(`${n}horn`, new Color3(0.92, 0.88, 0.75));
      const hornR = hornL.clone(`${n}hornR`);
      hornR.parent = this.head;
      hornR.position.x = 0.2;
      hornR.rotation.z = -0.7;
      this.parts.lightHeadgear = [band, hornL, hornR];
    } else {
      const hat = MeshBuilder.CreateCylinder(
        `${n}hat`,
        { diameterTop: 0, diameterBottom: 0.46, height: 0.6, tessellation: 7 },
        scene,
      );
      hat.parent = this.head;
      hat.position.y = 0.38;
      hat.rotation.x = -0.15;
      hat.material = clothMat;
      const brim = MeshBuilder.CreateCylinder(`${n}brim`, { diameter: 0.72, height: 0.04, tessellation: 10 }, scene);
      brim.parent = this.head;
      brim.position.y = 0.12;
      brim.material = clothMat;
      const robe = MeshBuilder.CreateCylinder(
        `${n}robe`,
        { diameterTop: 0.5, diameterBottom: 0.78, height: 0.7, tessellation: 8 },
        scene,
      );
      robe.parent = this.body;
      robe.position.y = -0.3;
      robe.material = clothMat;
      this.parts.lightHeadgear = [hat, brim];
      this.parts.robe = [robe];
    }

    // Heavy armor parts (toggled by weight).
    const helm = MeshBuilder.CreateCylinder(`${n}helm`, { diameter: 0.46, height: 0.42, tessellation: 8 }, scene);
    helm.parent = this.head;
    helm.position.y = 0.06;
    helm.material = plateMat;
    const visor = MeshBuilder.CreateBox(`${n}visor`, { width: 0.3, height: 0.05, depth: 0.05 }, scene);
    visor.parent = helm;
    visor.position.set(0, 0.02, 0.23);
    visor.material = this.mat(`${n}visorMat`, new Color3(0.05, 0.05, 0.05));
    const plume = MeshBuilder.CreateBox(`${n}plume`, { width: 0.06, height: 0.16, depth: 0.36 }, scene);
    plume.parent = helm;
    plume.position.y = 0.26;
    plume.material = tintMat;

    const padMat = this.mat(`${n}pad`, PALETTE.cardigan);
    const pads: Mesh[] = [];
    const pauldrons: Mesh[] = [];
    for (const side of [-1, 1]) {
      const pad = MeshBuilder.CreateBox(`${n}pad${side}`, { width: 0.2, height: 0.1, depth: 0.28 }, scene);
      pad.parent = this.body;
      pad.position.set(side * 0.33, 0.64, 0);
      pad.material = padMat;
      pads.push(pad);
      const pl = MeshBuilder.CreateSphere(`${n}pauldron${side}`, { diameter: 0.34, segments: 3 }, scene);
      pl.parent = this.body;
      pl.position.set(side * 0.36, 0.62, 0);
      pl.scaling.y = 0.7;
      pl.material = plateMat;
      pauldrons.push(pl);
    }
    this.parts.heavy = [helm, ...pauldrons];
    this.parts.medium = pads;

    // Arms with hand nodes.
    const mkArm = (side: -1 | 1): [TransformNode, TransformNode] => {
      const shoulder = new TransformNode(`${n}shoulder${side}`, scene);
      shoulder.parent = this.body;
      shoulder.position.set(side * 0.36, 0.56, 0);
      const upper = MeshBuilder.CreateBox(`${n}arm${side}`, { width: 0.15, height: 0.62, depth: 0.15 }, scene);
      upper.parent = shoulder;
      upper.position.y = -0.3;
      upper.material = this.skinMat;
      const hand = new TransformNode(`${n}hand${side}`, scene);
      hand.parent = shoulder;
      hand.position.y = -0.62;
      const fist = MeshBuilder.CreateBox(`${n}fist${side}`, { size: 0.15 }, scene);
      fist.parent = hand;
      fist.material = this.skinMat;
      shadows.addShadowCaster(upper);
      return [shoulder, hand];
    };
    const [sl, hl] = mkArm(-1);
    const [sr, hr] = mkArm(1);
    this.shoulders = [sl, sr];
    this.hands = [hl, hr];

    const mkLeg = (side: -1 | 1): TransformNode => {
      const hip = new TransformNode(`${n}hip${side}`, scene);
      hip.parent = this.body;
      hip.position.set(side * 0.14, 0, 0);
      const leg = MeshBuilder.CreateBox(`${n}leg${side}`, { width: 0.19, height: 0.9, depth: 0.2 }, scene);
      leg.parent = hip;
      leg.position.y = -0.47;
      leg.material = this.legMat;
      const boot = MeshBuilder.CreateBox(`${n}boot${side}`, { width: 0.21, height: 0.14, depth: 0.3 }, scene);
      boot.parent = hip;
      boot.position.set(0, -0.88, 0.04);
      boot.material = this.mat(`${n}boot${side}m`, new Color3(0.22, 0.15, 0.1));
      shadows.addShadowCaster(leg);
      return hip;
    };
    this.hips = [mkLeg(-1), mkLeg(1)];

    for (const m of this.root.getChildMeshes()) {
      shadows.addShadowCaster(m);
      m.isPickable = false;
    }
    this.applyArmor();
  }

  private mat(name: string, color: Color3, spec = 0.08): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = color;
    m.specularColor = new Color3(spec, spec, spec);
    return m;
  }

  /** Armor weight = material swap + part toggles on the shared rig. */
  private applyArmor(): void {
    const armor = this.fighter.loadout.armor;
    const cls = this.fighter.loadout.cls;
    const show = (key: string, on: boolean) => {
      for (const m of this.parts[key] ?? []) m.setEnabled(on);
    };
    show("heavy", armor === "heavy");
    show("medium", armor === "medium");
    show("lightHeadgear", armor !== "heavy");
    if (armor === "none") {
      this.torsoMat.diffuseColor = this.skinMat.diffuseColor;
      this.legMat.diffuseColor = cls === "barbarian" ? PALETTE.barbarianCloth : PALETTE.leather;
    } else if (armor === "light") {
      this.torsoMat.diffuseColor = PALETTE.leather;
      this.legMat.diffuseColor = PALETTE.denim; // Dad Jeans of Fortitude
    } else if (armor === "medium") {
      this.torsoMat.diffuseColor = PALETTE.cardigan;
      this.legMat.diffuseColor = new Color3(0.35, 0.3, 0.25);
    } else {
      this.torsoMat.diffuseColor = PALETTE.plate;
      this.torsoMat.specularColor = new Color3(0.6, 0.6, 0.6);
      this.legMat.diffuseColor = new Color3(0.55, 0.57, 0.6);
    }
  }

  private buildItem(id: ItemId, hand: 0 | 1): TransformNode {
    const scene = this.scene;
    const n = `f${this.fighter.id}${id}${hand}`;
    const node = new TransformNode(n, scene);
    const steel = this.mat(`${n}steel`, PALETTE.steel, 0.7);
    const wood = this.mat(`${n}wood`, PALETTE.wood);
    this.telegraphMats.push(steel);
    const add = (m: Mesh, mat: StandardMaterial) => {
      m.parent = node;
      m.material = mat;
      m.isPickable = false;
      return m;
    };
    switch (id) {
      case "sword": {
        add(MeshBuilder.CreateBox(`${n}blade`, { width: 0.07, height: 0.02, depth: 1.1 }, scene), steel).position.z =
          0.65;
        add(MeshBuilder.CreateBox(`${n}guard`, { width: 0.3, height: 0.05, depth: 0.05 }, scene), wood).position.z =
          0.08;
        break;
      }
      case "axe": {
        add(
          MeshBuilder.CreateCylinder(`${n}haft`, { diameter: 0.05, height: 0.9, tessellation: 5 }, scene),
          wood,
        ).rotation.x = Math.PI / 2;
        node.getChildMeshes()[0]?.position.set(0, 0, 0.4);
        const head = add(MeshBuilder.CreateBox(`${n}head`, { width: 0.04, height: 0.32, depth: 0.22 }, scene), steel);
        head.position.set(0, 0.12, 0.75);
        break;
      }
      case "greataxe": {
        const haft = add(
          MeshBuilder.CreateCylinder(`${n}haft`, { diameter: 0.07, height: 1.7, tessellation: 5 }, scene),
          wood,
        );
        haft.rotation.x = Math.PI / 2;
        haft.position.z = 0.6;
        const head = add(MeshBuilder.CreateBox(`${n}head`, { width: 0.05, height: 0.6, depth: 0.42 }, scene), steel);
        head.position.set(0, 0.2, 1.3);
        break;
      }
      case "shield": {
        const disc = add(
          MeshBuilder.CreateCylinder(`${n}disc`, { diameter: 0.75, height: 0.06, tessellation: 10 }, scene),
          wood,
        );
        disc.rotation.z = Math.PI / 2;
        disc.position.x = hand === 0 ? -0.1 : 0.1;
        const boss = add(MeshBuilder.CreateSphere(`${n}boss`, { diameter: 0.18, segments: 3 }, scene), steel);
        boss.position.x = hand === 0 ? -0.14 : 0.14;
        break;
      }
      case "staff": {
        const shaft = add(
          MeshBuilder.CreateCylinder(`${n}shaft`, { diameter: 0.06, height: 1.6, tessellation: 5 }, scene),
          wood,
        );
        shaft.rotation.x = Math.PI / 2;
        shaft.position.z = 0.3;
        const orbMat = new StandardMaterial(`${n}orbMat`, scene);
        orbMat.emissiveColor = new Color3(0.45, 0.6, 1);
        orbMat.disableLighting = true;
        const orb = add(MeshBuilder.CreateSphere(`${n}orb`, { diameter: 0.18, segments: 4 }, scene), orbMat);
        orb.position.z = 1.12;
        this.telegraphMats.push(orbMat);
        break;
      }
      case "bomb": {
        const pot = add(MeshBuilder.CreateSphere(`${n}pot`, { diameter: 0.24, segments: 6 }, scene), wood);
        pot.position.set(0, 0.04, 0.1);
        break;
      }
      case "repeater":
      case "flamethrower":
      case "blunderbuss":
      case "arquebus": {
        const long = id === "arquebus" || id === "repeater";
        const len = long ? 1.1 : 0.65;
        const dark = this.mat(`${n}dark`, new Color3(0.15, 0.15, 0.17), 0.5);
        const barrel = add(
          MeshBuilder.CreateCylinder(
            `${n}barrel`,
            { diameter: long ? 0.05 : 0.08, height: len, tessellation: 8 },
            scene,
          ),
          dark,
        );
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(0, 0.06, len / 2 + 0.05);
        if (!long) {
          const bell = add(
            MeshBuilder.CreateCylinder(
              `${n}bell`,
              { diameterTop: 0.18, diameterBottom: 0.08, height: 0.14, tessellation: 10 },
              scene,
            ),
            dark,
          );
          bell.rotation.x = Math.PI / 2;
          bell.position.set(0, 0.06, len + 0.12);
        }
        add(
          MeshBuilder.CreateBox(`${n}stock`, { width: 0.07, height: 0.11, depth: long ? 0.5 : 0.36 }, scene),
          wood,
        ).position.set(0, 0.02, long ? -0.14 : -0.08);
        break;
      }
      case "pistol": {
        const dark = this.mat(`${n}dark`, new Color3(0.15, 0.15, 0.17), 0.5);
        add(MeshBuilder.CreateBox(`${n}barrel`, { width: 0.06, height: 0.07, depth: 0.34 }, scene), dark).position.set(
          0,
          0.06,
          0.18,
        );
        add(MeshBuilder.CreateBox(`${n}grip`, { width: 0.05, height: 0.16, depth: 0.08 }, scene), wood).position.set(
          0,
          -0.02,
          0,
        );
        add(
          MeshBuilder.CreateCylinder(`${n}drum`, { diameter: 0.1, height: 0.08, tessellation: 6 }, scene),
          steel,
        ).position.set(0, 0.06, 0.07);
        break;
      }
    }
    return node;
  }

  private syncItems(): void {
    const f = this.fighter;
    const l = handItem(f, 0);
    const r = handItem(f, 1);
    const key = `${f.setIndex}:${l?.id}:${r?.id}`;
    if (key === this.itemKey) return;
    this.itemKey = key;
    for (const m of this.itemMeshes) m?.dispose();
    this.telegraphMats = [];
    this.itemMeshes = [null, null];
    if (l?.twoHanded) {
      const node = this.buildItem(l.id, 1);
      node.parent = this.hands[1];
      this.itemMeshes[1] = node;
      return;
    }
    for (const [h, item] of [
      [0, l],
      [1, r],
    ] as const) {
      if (!item) continue;
      const node = this.buildItem(item.id, h);
      node.parent = this.hands[h];
      this.itemMeshes[h] = node;
    }
  }

  playFumble(): void {
    this.fumbleT = 0.7;
  }

  flinch(): void {
    this.flinchT = 0.18;
  }

  /** World position of a hand (for VFX origins). */
  handPosition(hand: 0 | 1): Vector3 {
    return this.hands[hand].getAbsolutePosition().clone();
  }

  update(dt: number, f: Fighter, pose: Pose): void {
    this.head.scaling.setAll(f.loadout.blessings?.includes("bigHead") ? 1.9 : 1);
    (this as { fighter: Fighter }).fighter = f;
    this.time += dt;
    this.syncItems();
    this.root.position.set(pose.x, 0, pose.z);
    this.root.rotation.y = pose.face;

    const speed = Math.hypot(f.vx, f.vz);
    this.walkPhase += dt * speed * 2.2;
    const stride = Math.min(1, speed / 4);
    const swing = Math.sin(this.walkPhase) * 0.7 * stride;

    let bodyX = 0;
    let bodyZ = 0;
    let bodyY = 0.95 + Math.abs(Math.cos(this.walkPhase)) * 0.05 * stride;
    let bodyYaw = 0;
    let armR: ArmPose = { ...REST_R, x: REST_R.x - swing * 0.4 };
    let armL: ArmPose = { ...REST_L, x: REST_L.x + swing * 0.4 };
    let legL = swing;
    let legR = -swing;

    // Idle stance: breathing, a slow weight shift and a weapon-ready sway (fades out as the fighter moves).
    const idle = 1 - stride;
    if (idle > 0) {
      const t = this.time + this.fighter.id * 1.3;
      const breath = Math.sin(t * 2.1);
      bodyY += breath * 0.012 * idle - 0.03 * idle;
      bodyZ += Math.sin(t * 0.7) * 0.035 * idle;
      bodyYaw += Math.sin(t * 0.45) * 0.08 * idle;
      armR = { x: armR.x - (0.25 + breath * 0.04) * idle, y: armR.y + 0.12 * idle, z: armR.z + 0.1 * idle };
      armL = { x: armL.x - (0.2 - breath * 0.04) * idle, y: armL.y - 0.12 * idle, z: armL.z - 0.1 * idle };
      legL += 0.12 * idle;
      legR -= 0.08 * idle;
      this.head.rotation.y = Math.sin(t * 0.33) * 0.25 * idle;
      this.head.rotation.x = breath * 0.03 * idle;
    } else {
      this.head.rotation.set(0, 0, 0);
    }

    // Telegraph: weapon glows during wind-up so attacks read clearly.
    let telegraph = 0;
    const a = f.action;
    if (a) {
      const item = ITEMS[a.item];
      const side = a.hand === 1 ? 1 : -1;
      const twoHanded = item.twoHanded;
      const ws = a.windup;
      const ae = ws + a.active;
      let pose: ArmPose;
      const isMelee = a.kind === "melee";
      if (isMelee) {
        const amp = a.heavy ? 1.25 : 1;
        const raised: ArmPose = { x: -2.6 * amp, y: 0.9 * side, z: 0.4 * side };
        const struck: ArmPose = { x: -1.3, y: -1.1 * side, z: -0.2 * side };
        const rest = side === 1 ? REST_R : REST_L;
        if (a.t < ws) {
          pose = lerpPose(rest, raised, ease(a.t / ws));
          telegraph = a.t / ws;
          bodyYaw = 0.35 * side * ease(a.t / ws);
        } else if (a.t < ae) {
          const p = ease((a.t - ws) / a.active);
          pose = lerpPose(raised, struck, p);
          bodyYaw = lerp(0.35, -0.45, p) * side;
        } else {
          const p = ease((a.t - ae) / a.recovery);
          pose = lerpPose(struck, rest, p);
          bodyYaw = lerp(-0.45, 0, p) * side;
        }
        if (item.category === "shield") {
          pose = {
            x: lerp(-0.4, -1.5, a.t < ae ? ease(a.t / ae) : 1 - ease((a.t - ae) / a.recovery)),
            y: 0.2 * side,
            z: 0,
          };
        }
      } else {
        // Ranged: raise and aim, recoil on fire.
        const aim: ArmPose = { x: -1.55, y: 0, z: 0 };
        const rest = side === 1 ? REST_R : REST_L;
        if (a.t < ws) {
          pose = lerpPose(rest, aim, ease((a.t / ws) * 1.5));
          telegraph = a.t / ws;
        } else if (a.t < ae) {
          const kick = a.kind === "fan" ? Math.sin(a.t * 55) * 0.18 : a.kind === "beam" ? Math.sin(a.t * 30) * 0.03 : 0;
          pose = { x: aim.x - 0.15 + kick, y: aim.y, z: aim.z };
        } else {
          pose = lerpPose(aim, rest, ease((a.t - ae) / Math.max(0.01, a.recovery)));
        }
        if (a.kind === "fan") {
          // The other hand fans the hammer.
          const other = { x: -1.4 + Math.sin(this.time * 40) * 0.3, y: -0.5 * side, z: 0 };
          if (side === 1) armL = other;
          else armR = other;
        }
      }
      if (twoHanded) {
        armR = pose;
        armL = { x: pose.x, y: pose.y + 0.4, z: -pose.z };
      } else if (side === 1) armR = pose;
      else armL = pose;
      bodyX = 0.1;
    }

    if (f.block >= 0) {
      const parry = f.block < 0.25;
      armL = { x: -1.35, y: 0.75, z: 0 };
      armR = { x: -1.35, y: -0.75, z: 0 };
      bodyX = 0.15 + (parry ? 0.1 : 0);
    }

    const d = f.dodge;
    if (d) {
      const p = d.t / d.duration;
      const localSide = Math.sin(pose.face) * d.dz - Math.cos(pose.face) * d.dx; // >0 = left
      if (f.loadout.armor === "heavy") {
        bodyX = 0.5; // shoulder-check lean
        armL = { x: -0.6, y: -0.6, z: -0.3 };
        armR = { x: -0.2, y: 0, z: 0.5 };
      } else if (f.loadout.armor === "medium") {
        bodyZ = 0.4 * Math.sin(p * Math.PI) * Math.sign(localSide || 1);
        bodyY -= 0.15 * Math.sin(p * Math.PI);
      } else {
        // Roll: tumble around the movement axis.
        bodyX = p * Math.PI * 2;
        bodyY = 0.95 - Math.sin(p * Math.PI) * 0.5;
        legL = legR = -1.2;
        armL = armR = { x: -1.6, y: 0, z: 0 };
      }
    }

    if (f.stagger > 0) {
      bodyX = -0.35 + Math.sin(this.time * 20) * 0.08;
      bodyZ = Math.sin(this.time * 13) * 0.15;
      armL = { x: 0.4, y: -0.3, z: -0.9 };
      armR = { x: 0.4, y: 0.3, z: 0.9 };
    }

    if (this.flinchT > 0) {
      this.flinchT -= dt;
      bodyX -= 0.25 * (this.flinchT / 0.18);
    }

    if (this.fumbleT > 0) {
      // Nat 1: purely cosmetic pratfall (no gameplay effect).
      this.fumbleT -= dt;
      const p = 1 - this.fumbleT / 0.7;
      bodyZ += Math.sin(p * Math.PI * 3) * 0.35;
      bodyX += Math.sin(p * Math.PI) * 0.4;
      armL = { x: -2.8, y: -0.4, z: -0.6 };
      armR = { x: -2.8, y: 0.4, z: 0.6 };
    }

    if (f.taunt > 0) {
      // Taunt emote: arms up, a cocky wiggle.
      const w = Math.sin(this.time * 14);
      armL = { x: -2.9, y: -0.2, z: -0.5 + w * 0.25 };
      armR = { x: -2.9, y: 0.2, z: 0.5 - w * 0.25 };
      bodyZ += w * 0.08;
      bodyY += Math.abs(w) * 0.05;
    }

    if (f.hp <= 0) {
      bodyX = -1.45;
      bodyY = 0.3;
      armL = { x: -2.8, y: 0, z: -0.3 };
      armR = { x: -2.8, y: 0, z: 0.3 };
      legL = legR = 0.2;
    }

    this.body.rotation.set(bodyX, bodyYaw, bodyZ);
    this.body.position.y = bodyY;
    this.shoulders[0].rotation.set(armL.x, armL.y, armL.z);
    this.shoulders[1].rotation.set(armR.x, armR.y, armR.z);
    this.hips[0].rotation.x = legL;
    this.hips[1].rotation.x = legR;

    // Cheap "wrist": ranged items aim level while firing and stand upright otherwise;
    // melee items angle forward from the fist and extend along the arm during the strike.
    for (const h of [0, 1] as const) {
      const node = this.itemMeshes[h];
      if (!node) continue;
      const sh = this.shoulders[h];
      const item = handItem(f, h);
      const act = f.action && (f.action.hand === h || item?.twoHanded) ? f.action : null;
      if (!item) continue;
      if (item.category === "focus" || item.category === "contraption") {
        const aiming = act && act.kind !== "melee";
        node.rotation.x = aiming ? -sh.rotation.x : -sh.rotation.x - 1.35;
      } else if (item.category === "shield") {
        node.rotation.x = -sh.rotation.x - Math.PI / 2;
      } else {
        let extend = 0;
        if (act && act.kind === "melee") {
          const ae = act.windup + act.active;
          if (act.t >= act.windup && act.t < ae) extend = ease((act.t - act.windup) / act.active);
          else if (act.t >= ae) extend = 1 - ease((act.t - ae) / act.recovery);
        }
        node.rotation.x = lerp(-0.55, 0.6, extend);
      }
    }

    for (const m of this.telegraphMats) {
      const glow = Math.max(0, telegraph) * (0.6 + 0.4 * Math.sin(this.time * 30));
      if (m.disableLighting) continue;
      m.emissiveColor.set(glow * 0.9, glow * 0.55, glow * 0.1);
    }

    // Rage: reddened skin and a little swole. Burning: flickering firelight across skin and armor.
    const raging = f.rageActive > 0;
    const burnFade = f.burn && f.burn.t > 0 && f.hp > 0 ? Math.min(1, f.burn.t / 0.25) : 0;
    const burnGlow = burnFade * (0.3 + 0.12 * Math.sin(this.time * 19 + f.id) + 0.06 * Math.sin(this.time * 37));
    const rageR = raging ? 0.45 + Math.sin(this.time * 9) * 0.1 : 0;
    this.skinMat.emissiveColor.set(
      Math.max(rageR, burnGlow * 0.95),
      Math.max(raging ? 0.05 : 0, burnGlow * 0.36),
      burnGlow * 0.05,
    );
    this.torsoMat.emissiveColor.set(burnGlow * 0.85, burnGlow * 0.3, burnGlow * 0.04);
    this.legMat.emissiveColor.set(burnGlow * 0.7, burnGlow * 0.24, burnGlow * 0.03);
    const s = (f.loadout.cls === "barbarian" ? 1.08 : 0.95) * (raging ? 1.07 : 1);
    this.root.scaling.setAll(s);
  }

  dispose(): void {
    this.root.dispose(false, true);
  }
}
