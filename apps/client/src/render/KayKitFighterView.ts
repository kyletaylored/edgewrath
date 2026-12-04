import {
  type AbstractMesh,
  type AnimationGroup,
  Color3,
  type InstantiatedEntries,
  Matrix,
  type Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  type Scene,
  type ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import { ITEMS, type ItemId } from "@edgewrath/content";
import { type Fighter, handItem } from "@edgewrath/sim";
import { type AssetCache, ITEM_MODELS, type ItemModelKey } from "./assets.js";
import type { Pose } from "./CameraRig.js";

/** Contract shared by the procedural rig and GLB-based views. */
export interface FighterViewLike {
  readonly kind: "procedural" | "kaykit";
  readonly fighter: Fighter;
  update(dt: number, f: Fighter, pose: Pose): void;
  playFumble(): void;
  flinch(): void;
  /** World position of a hand, for spell and muzzle origins. */
  handPosition(hand: 0 | 1): Vector3;
  dispose(): void;
}

const ITEM_MODEL_FOR: Partial<Record<ItemId, ItemModelKey>> = {
  sword: "sword",
  axe: "axe",
  greataxe: "greataxe",
  shield: "shield",
  staff: "staff",
  dagger: "dagger",
  boneBlade: "skeletonBlade",
  boneBow: "skeletonCrossbow",
  goblinClub: "skeletonAxe",
  bossCleaver: "skeletonAxe",
  boneStaff: "skeletonStaff",
};

/**
 * Grip orientation. KayKit's two hand slots are 180° rotations of each other about the grip (measured: the
 * slot's local X points up in the left hand and down in the right). Item models are authored for the left
 * slot, so anything with a front and back along X (an axe head, a cleaver) points backwards at the wielder
 * in the right hand unless it is turned around the grip. Shields are the exception: their face should mirror
 * outward, which the slots already do. When adding a weapon model, check it in BOTH hands and add it here
 * if its right-hand pose is backwards (see CLAUDE.md, "Weapons").
 */
const FLIP_IN_RIGHT_HAND = new Set<ItemModelKey>(["axe", "greataxe", "skeletonAxe"]);

/** Procedural Contraptions, oriented every frame by aimGuns(). */
const GUNS = new Set<ItemId>(["pistol", "blunderbuss", "arquebus", "repeater", "flamethrower", "bomb"]);
/** Barrel pitch at rest (low ready, radians), raised to level over the wind-up. */
const GUN_REST_PITCH = -0.6;

/** Height the KayKit rigs are scaled to (meters). */
const TARGET_HEIGHT = 1.85;
/** Height of the roll's hub above the ground (about the hips). */
const ROLL_HUB = 0.85;

interface Playing {
  name: string;
  group: AnimationGroup;
}

/**
 * KayKit rig (Adventurers / Skeletons share one skeleton and animation set).
 * Sim state picks the clip; attack clips are scrubbed by the sim's own action timer, so
 * wind-up, active and recovery line up with the authoritative timings exactly.
 */
export class KayKitFighterView implements FighterViewLike {
  readonly kind = "kaykit";
  private inst: InstantiatedEntries;
  private root: TransformNode;
  /** Parent of the model at hip height, so a dodge roll can tumble the whole body around its middle. */
  private pivot: TransformNode;
  /** The rig's head bone node; Big Head Mode scales it after animations run. */
  private headBone: TransformNode | null = null;
  private bigHead = false;
  private groups = new Map<string, AnimationGroup>();
  private current: Playing | null = null;
  private handslots: [TransformNode | null, TransformNode | null] = [null, null];
  private itemKey = "";
  private items: [InstantiatedEntries | TransformNode | null, InstantiatedEntries | TransformNode | null] = [
    null,
    null,
  ];
  private materials: PBRMaterial[] = [];
  private itemMaterials: (PBRMaterial | StandardMaterial)[] = [];
  private accentMeshes: AbstractMesh[] = [];
  private fumbleT = 0;
  private flinchT = 0;
  private time = 0;
  private baseScale = 1;
  private armorKey = "";
  private deadT = 0;
  private disposers: (() => void)[] = [];
  /** Procedural gun nodes per hand, and their current barrel pitch (radians, 0 = level). */
  private gunNodes: [TransformNode | null, TransformNode | null] = [null, null];
  private gunPitch: [number, number] = [GUN_REST_PITCH, GUN_REST_PITCH];
  private face = 0;

  constructor(
    private scene: Scene,
    private shadows: ShadowGenerator,
    readonly fighter: Fighter,
    private assets: AssetCache,
    url: string,
    private tint: Color3,
    private opts: { scale?: number; hideMeshes?: RegExp; bodyTint?: Color3 } = {},
  ) {
    const container = assets.get(url);
    if (!container) throw new Error(`model not loaded: ${url}`);
    const prefix = `f${fighter.id}_${Math.random().toString(36).slice(2, 7)}_`;
    this.inst = container.instantiateModelsToScene((n) => `${prefix}${n}`, true, { doNotInstantiate: true });
    const root = this.inst.rootNodes[0] as TransformNode;
    this.root = root;
    this.pivot = new TransformNode(`${prefix}pivot`, scene);
    root.parent = this.pivot;
    for (const g of this.inst.animationGroups) {
      g.stop();
      this.groups.set(g.name.replace(prefix, ""), g);
      for (const ta of g.targetedAnimations) {
        ta.animation.enableBlending = true;
        ta.animation.blendingSpeed = 0.12;
      }
    }
    const descendants = root.getDescendants(false);
    const find = (n: string) => descendants.find((d) => d.name === `${prefix}${n}`) as TransformNode | undefined;
    this.handslots = [find("handslot.l") ?? null, find("handslot.r") ?? null];
    this.headBone = find("head") ?? null;
    // Animation clips write bone transforms every frame, so the Big Head scale goes on afterwards.
    const obs = scene.onAfterAnimationsObservable.add(() => {
      if (this.headBone) this.headBone.scaling.setAll(this.bigHead ? 1.9 : 1);
      this.aimGuns();
    });
    this.disposers.push(() => scene.onAfterAnimationsObservable.remove(obs));

    // Hide the props baked into the character file (we attach our own items) and collect body materials.
    const builtInProps = /(_Axe|Axe_|Shield|Mug|Spellbook|Wand|Staff|Crossbow|Blade|Quiver|Sword|Knife|Throwable)/i;
    for (const m of root.getChildMeshes(false)) {
      const local = m.name.replace(prefix, "");
      if (builtInProps.test(local) || opts.hideMeshes?.test(local)) {
        m.setEnabled(false);
        continue;
      }
      m.isPickable = false;
      shadows.addShadowCaster(m);
      if (/Cape|Cloak/i.test(local)) this.accentMeshes.push(m);
      const mat = m.material;
      if (mat instanceof PBRMaterial && !this.materials.includes(mat)) this.materials.push(mat);
    }

    // Normalize height.
    root.computeWorldMatrix(true);
    const { min, max } = root.getHierarchyBoundingVectors(true);
    const h = Math.max(0.1, max.y - min.y);
    this.baseScale = (TARGET_HEIGHT / h) * (opts.scale ?? 1);
    root.scaling.setAll(this.baseScale);
    this.applyLook();
    this.play("Idle", true);
  }

  /** Team color on capes/hats; armor weight as a material swap on the body (PRD §3.4 shared meshes). */
  private applyLook(): void {
    const armor = this.fighter.loadout.armor;
    const mythic = this.fighter.loadout.armorMythic;
    const key = `${armor}:${this.fighter.loadout.tint ?? -1}:${this.fighter.loadout.armorTier ?? 0}:${mythic ?? ""}`;
    if (key === this.armorKey) return;
    this.armorKey = key;
    const steel = new Color3(0.72, 0.76, 0.82);
    const knit = new Color3(0.9, 0.78, 0.55);
    const scale = new Color3(0.75, 0.22, 0.18); // Dragonscale
    for (const mat of this.materials) {
      mat.albedoColor =
        this.opts.bodyTint ??
        (mythic && armor !== "none" ? scale : armor === "heavy" ? steel : armor === "medium" ? knit : Color3.White());
      mat.metallic = mythic ? 0.45 : armor === "heavy" ? 0.6 : 0;
      mat.roughness = mythic ? 0.4 : armor === "heavy" ? 0.35 : 0.85;
    }
    for (const m of this.accentMeshes) {
      const mat = m.material;
      if (mat instanceof PBRMaterial) {
        const own = mat.clone(`${mat.name}_accent_${this.fighter.id}`);
        own.albedoColor = this.tint;
        m.material = own;
      }
    }
  }

  private play(name: string, loop: boolean, speed = 1): AnimationGroup | null {
    const g = this.groups.get(name) ?? this.groups.get("Idle") ?? null;
    if (!g) return null;
    if (this.current?.group === g) {
      g.speedRatio = speed;
      return g;
    }
    this.current?.group.stop();
    g.start(loop, speed, g.from, g.to, false);
    this.current = { name, group: g };
    return g;
  }

  /** Scrub a clip to a 0..1 progress (driven by the sim's own timers). */
  private scrub(name: string, progress: number): void {
    const g = this.play(name, false, 0);
    if (!g) return;
    g.pause();
    g.goToFrame(g.from + (g.to - g.from) * Math.max(0, Math.min(0.999, progress)));
  }

  private syncItems(f: Fighter): void {
    const l = handItem(f, 0);
    const r = handItem(f, 1);
    const ready = (it: typeof l) => {
      const mk = it ? ITEM_MODEL_FOR[it.id] : undefined;
      return mk ? this.assets.ready(ITEM_MODELS[mk]) : false;
    };
    const key = `${l?.id}:${ready(l)}:${r?.id}:${ready(r)}`;
    if (key === this.itemKey) return;
    this.itemKey = key;
    for (const it of this.items) it?.dispose();
    this.items = [null, null];
    this.itemMaterials = [];
    this.gunNodes = [null, null];
    const attach = (hand: 0 | 1, id: ItemId) => {
      const slot = this.handslots[hand];
      if (!slot) return;
      const mk = ITEM_MODEL_FOR[id];
      const c = mk ? this.assets.get(ITEM_MODELS[mk]) : null;
      if (c) {
        const inst = c.instantiateModelsToScene((n) => `${slot.name}_${id}_${n}`, true, { doNotInstantiate: true });
        const node = inst.rootNodes[0] as TransformNode | undefined;
        if (node) {
          node.parent = slot; // item models are authored in rig units; the slot carries the rig scale
          if (hand === 1 && mk && FLIP_IN_RIGHT_HAND.has(mk)) {
            // glTF __root__ starts with a 180° Y rotationQuaternion; compose with it so the right hand actually flips.
            node.rotationQuaternion = (node.rotationQuaternion ?? Quaternion.Identity()).multiply(
              Quaternion.RotationAxis(Vector3.Up(), Math.PI),
            );
          }
          for (const m of node.getChildMeshes(false)) {
            m.isPickable = false;
            this.shadows.addShadowCaster(m);
            if (m.material instanceof PBRMaterial) this.itemMaterials.push(m.material);
          }
        }
        this.items[hand] = inst;
      } else {
        this.items[hand] = this.proceduralItem(slot, id, hand);
      }
    };
    if (l?.twoHanded) {
      attach(1, l.id);
      return;
    }
    if (l) attach(0, l.id);
    if (r) attach(1, r.id);
  }

  /** Items with no KayKit model (the pistol Contraption) are built from primitives. */
  /**
   * Items with no KayKit model, built from primitives in hand-slot space. Slot +Y points forward in every pose
   * (measured in Idle and the ranged Aiming/Shoot clips), so barrels and necks run along +Y. Slot X is up in the
   * left hand and down in the right, so "up" is mirrored per hand.
   */
  private proceduralItem(slot: TransformNode, id: ItemId, hand: 0 | 1): TransformNode {
    const scene = this.scene;
    const node = MeshBuilder.CreateBox(`${slot.name}_${id}`, { size: 0.001 }, scene);
    node.isVisible = false;
    node.parent = slot;
    const dark = new StandardMaterial(`${node.name}_m`, scene);
    dark.diffuseColor = new Color3(0.15, 0.15, 0.17);
    dark.specularColor = new Color3(0.5, 0.5, 0.5);
    const wood = new StandardMaterial(`${node.name}_w`, scene);
    wood.diffuseColor = new Color3(0.45, 0.3, 0.16);
    const s = 1 / Math.max(0.01, this.root.scaling.x);
    const add = (m: Mesh, mat: StandardMaterial, x: number, y: number, z: number) => {
      m.parent = node;
      m.material = mat;
      m.position.set(x * s, y * s, z * s);
      m.scaling.setAll(s);
      m.isPickable = false;
      this.shadows.addShadowCaster(m);
    };
    if (id === "lute") {
      const body = MeshBuilder.CreateSphere(
        `${node.name}_body`,
        { diameterX: 0.26, diameterY: 0.08, diameterZ: 0.32, segments: 6 },
        scene,
      );
      add(body, wood, 0, 0.05, 0.1);
      add(
        MeshBuilder.CreateBox(`${node.name}_neck`, { width: 0.05, height: 0.03, depth: 0.42 }, scene),
        dark,
        0,
        0.06,
        0.42,
      );
    } else if (GUNS.has(id)) {
      // Guns are built barrel-along-+X, up-along-+Y (the right hand's aiming frame). aimGuns() orients them each
      // frame, so the same model works in either hand and in every clip.
      const bar = (name: string, len: number, dia: number, y: number, z: number, mat: StandardMaterial) => {
        const c = MeshBuilder.CreateCylinder(
          `${node.name}_${name}`,
          { height: len, diameter: dia, tessellation: 10 },
          scene,
        );
        c.rotation.z = -Math.PI / 2; // cylinder axis Y -> X
        add(c, mat, len / 2 + 0.04, y, z);
        return c;
      };
      if (id === "bomb") {
        add(MeshBuilder.CreateSphere(`${node.name}_pot`, { diameter: 0.22, segments: 8 }, scene), wood, 0.08, 0.04, 0);
        add(
          MeshBuilder.CreateCylinder(`${node.name}_fuse`, { height: 0.08, diameter: 0.02, tessellation: 6 }, scene),
          dark,
          0.08,
          0.18,
          0,
        );
      } else if (id === "repeater") {
        for (const [y, z] of [
          [0.09, 0.03],
          [0.09, -0.03],
          [0.14, 0],
        ] as const)
          bar(`b${y}${z}`, 0.75, 0.035, y, z, dark);
        add(
          MeshBuilder.CreateCylinder(`${node.name}_drum`, { height: 0.16, diameter: 0.14, tessellation: 10 }, scene),
          dark,
          0.12,
          0.11,
          0,
        );
        add(
          MeshBuilder.CreateBox(`${node.name}_crank`, { width: 0.03, height: 0.12, depth: 0.03 }, scene),
          wood,
          0.05,
          0.11,
          0.1,
        );
        add(
          MeshBuilder.CreateBox(`${node.name}_stock`, { width: 0.32, height: 0.1, depth: 0.07 }, scene),
          wood,
          -0.14,
          0.04,
          0,
        );
      } else if (id === "flamethrower") {
        add(
          MeshBuilder.CreateCylinder(`${node.name}_tank`, { height: 0.32, diameter: 0.14, tessellation: 12 }, scene),
          dark,
          -0.08,
          0.12,
          -0.08,
        );
        bar("pipe", 0.55, 0.05, 0.08, 0, dark);
        const tip = MeshBuilder.CreateCylinder(
          `${node.name}_tip`,
          { height: 0.08, diameterTop: 0.04, diameterBottom: 0.09, tessellation: 10 },
          scene,
        );
        tip.rotation.z = -Math.PI / 2;
        add(tip, wood, 0.63, 0.08, 0);
      } else {
        const long = id === "arquebus";
        const len = id === "pistol" ? 0.32 : long ? 0.95 : 0.58;
        bar("barrel", len, id === "pistol" ? 0.06 : long ? 0.05 : 0.07, 0.07, 0, dark);
        if (id === "blunderbuss") {
          const bell = MeshBuilder.CreateCylinder(
            `${node.name}_bell`,
            { height: 0.14, diameterTop: 0.17, diameterBottom: 0.07, tessellation: 12 },
            scene,
          );
          bell.rotation.z = -Math.PI / 2;
          add(bell, dark, len + 0.1, 0.07, 0);
        }
        if (id === "pistol") {
          const drum = MeshBuilder.CreateCylinder(
            `${node.name}_drum`,
            { height: 0.08, diameter: 0.1, tessellation: 6 },
            scene,
          );
          drum.rotation.z = -Math.PI / 2;
          add(drum, dark, 0.08, 0.07, 0);
        } else {
          add(
            MeshBuilder.CreateBox(`${node.name}_stock`, { width: long ? 0.45 : 0.34, height: 0.1, depth: 0.07 }, scene),
            wood,
            long ? -0.18 : -0.12,
            0.02,
            0,
          );
        }
      }
      // Grip in the fist.
      add(
        MeshBuilder.CreateBox(`${node.name}_grip`, { width: 0.06, height: 0.13, depth: 0.05 }, scene),
        wood,
        0,
        -0.01,
        0,
      );
      this.gunNodes[hand] = node;
    } else {
      add(
        MeshBuilder.CreateBox(`${node.name}_blade`, { width: 0.06, height: 0.9, depth: 0.03 }, scene),
        dark,
        0,
        0.45,
        0,
      );
    }
    this.itemMaterials.push(dark);
    return node;
  }

  playFumble(): void {
    this.fumbleT = 0.7;
  }

  handPosition(hand: 0 | 1): Vector3 {
    const slot = this.handslots[hand] ?? this.handslots[1] ?? this.handslots[0];
    return slot ? slot.getAbsolutePosition().clone() : this.root.getAbsolutePosition().add(new Vector3(0, 0.8, 0));
  }

  flinch(): void {
    this.flinchT = 0.3;
  }

  /**
   * Point each gun along the fighter's facing, pitched by gunPitch: low ready at rest, level while firing. Done
   * after the animation pass, in world space, so it is right in either hand and in any clip.
   */
  private aimGuns(): void {
    for (const h of [0, 1] as const) {
      const node = this.gunNodes[h];
      const slot = this.handslots[h];
      if (!node || !slot) continue;
      const pitch = this.gunPitch[h];
      const fwd = new Vector3(Math.sin(this.face), 0, Math.cos(this.face));
      const right = new Vector3(Math.cos(this.face), 0, -Math.sin(this.face));
      const barrel = fwd.scale(Math.cos(pitch)).add(Vector3.Up().scale(Math.sin(pitch)));
      const up = Vector3.Up()
        .scale(Math.cos(pitch))
        .subtract(fwd.scale(Math.sin(pitch)));
      // Row-vector convention: M_local = R_world * R_parent^-1.
      const world = Matrix.Identity();
      Matrix.FromXYZAxesToRef(barrel, up, right.scale(-1), world);
      slot.computeWorldMatrix(true);
      const parent = slot.getWorldMatrix().getRotationMatrix();
      const local = world.multiply(parent.invert());
      node.rotationQuaternion = Quaternion.FromRotationMatrix(local);
    }
  }

  update(dt: number, f: Fighter, pose: Pose): void {
    this.bigHead = !!f.loadout.blessings?.includes("bigHead");
    this.face = pose.face;
    // Gun raise: from low ready to level over the first 70% of this hand's gun wind-up.
    for (const h of [0, 1] as const) {
      const act = f.action;
      const mine = !!act && (act.hand === h || ITEMS[act.item].twoHanded) && GUNS.has(act.item);
      const target =
        act && mine ? GUN_REST_PITCH * Math.max(0, 1 - act.t / Math.max(0.01, act.windup * 0.7)) : GUN_REST_PITCH;
      this.gunPitch[h] += (target - this.gunPitch[h]) * Math.min(1, dt * 14);
    }
    (this as { fighter: Fighter }).fighter = f;
    this.time += dt;
    this.syncItems(f);
    this.applyLook();
    this.pivot.position.set(pose.x, ROLL_HUB, pose.z);
    this.pivot.rotationQuaternion = null;
    this.root.position.set(0, -ROLL_HUB, 0);
    // KayKit rigs face +Z after the glTF loader's handedness conversion, like our facing 0.
    this.root.rotationQuaternion = null;
    this.root.rotation.set(0, pose.face, 0);

    const speed = Math.hypot(f.vx, f.vz);
    const a = f.action;
    let telegraph = 0;

    if (f.hp > 0) this.deadT = 0;
    if (f.hp <= 0) {
      this.deadT += dt;
      this.scrub("Death_A", Math.min(1, this.deadT / 1.2));
    } else if (this.fumbleT > 0) {
      this.fumbleT -= dt;
      this.scrub("Hit_B", 1 - this.fumbleT / 0.7);
    } else if (f.stagger > 0) {
      this.scrub("Hit_A", 1 - f.stagger / 0.6);
    } else if (f.dodge) {
      const d = f.dodge;
      const fx = Math.sin(pose.face);
      const fz = Math.cos(pose.face);
      const fwd = d.dx * fx + d.dz * fz;
      const side = d.dx * fz - d.dz * fx;
      const clip =
        f.loadout.armor === "heavy"
          ? "Dodge_Forward"
          : Math.abs(fwd) >= Math.abs(side)
            ? fwd >= 0
              ? "Dodge_Forward"
              : "Dodge_Backward"
            : side > 0
              ? "Dodge_Right"
              : "Dodge_Left";
      const p = d.t / d.duration;
      if (f.loadout.armor === "light") {
        // Light armor rolls (PRD §3.4): KayKit's dodge clips are a hop, so tuck into the forward dodge pose and
        // tumble the whole body once around its middle, in the direction of travel.
        this.scrub("Dodge_Forward", 0.35);
        const len = Math.hypot(d.dx, d.dz) || 1;
        const axis = new Vector3(d.dz / len, 0, -d.dx / len);
        const ease = p * p * (3 - 2 * p);
        this.pivot.rotationQuaternion = Quaternion.RotationAxis(axis, ease * Math.PI * 2);
        // Drop the hub mid-roll so the head clears the floor when upside down.
        this.pivot.position.y = ROLL_HUB - Math.sin(p * Math.PI) * 0.3;
      } else {
        this.scrub(clip, p);
      }
    } else if (a) {
      const total = a.windup + a.active + a.recovery;
      const p = a.t / total;
      const item = ITEMS[a.item];
      telegraph = a.t < a.windup ? a.t / a.windup : 0;
      if (a.kind === "melee") {
        const two = item.twoHanded;
        const clip =
          item.category === "shield"
            ? "Block_Attack"
            : two
              ? a.heavy
                ? "2H_Melee_Attack_Chop"
                : "2H_Melee_Attack_Slice"
              : a.hand === 0
                ? a.heavy
                  ? "Dualwield_Melee_Attack_Chop"
                  : "Dualwield_Melee_Attack_Slice"
                : a.heavy
                  ? "1H_Melee_Attack_Chop"
                  : "1H_Melee_Attack_Slice_Horizontal";
        this.scrub(clip, p);
      } else if (item.category === "contraption") {
        // Guns: shoulder the weapon over the wind-up (the barrel rises in aimGuns), then fire.
        // KayKit only animates one-handed aiming with the right arm, so left-hand guns use the two-handed raise.
        const pre = item.twoHanded || a.hand === 0 ? "2H_Ranged_" : "1H_Ranged_";
        if (a.kind === "projectile") this.scrub("Throw", p);
        else if (a.t < a.windup) this.play(`${pre}Aiming`, true);
        else if (a.kind === "fan" || a.kind === "beam") this.play(`${pre}Shooting`, true, 1.6);
        else this.scrub(`${pre}Shoot`, (a.t - a.windup) / Math.max(0.01, a.active + a.recovery));
      } else if (a.kind === "beam") {
        if (a.t < a.windup) this.scrub("Spellcast_Raise", a.t / a.windup);
        else this.play("Spellcasting", true);
      } else if (a.kind === "projectile") {
        this.scrub("Spellcast_Shoot", p);
      } else if (a.kind === "fan") {
        this.play("1H_Ranged_Shooting", true, 1.6);
      } else {
        this.scrub("1H_Ranged_Shoot", p);
      }
    } else if (f.block >= 0) {
      if (f.block < 0.25) this.scrub("Block", f.block / 0.5);
      else this.play("Blocking", true);
    } else if (f.taunt > 0) {
      this.play(this.groups.has("Taunt") ? "Taunt" : "Cheer", true);
    } else if ([handItem(f, 0), handItem(f, 1)].some((it) => it?.ammo && (f.ammo[it.id]?.reload ?? 0) > 0)) {
      this.play("1H_Ranged_Reload", true);
    } else if (speed > 0.4) {
      const locked = f.lockTarget >= 0;
      const fx = Math.sin(pose.face);
      const fz = Math.cos(pose.face);
      const fwd = (f.vx * fx + f.vz * fz) / speed;
      const side = (f.vx * fz - f.vz * fx) / speed;
      let clip = speed > 3 ? "Running_A" : "Walking_A";
      if (locked && Math.abs(side) > 0.7) clip = side > 0 ? "Running_Strafe_Right" : "Running_Strafe_Left";
      else if (locked && fwd < -0.5) clip = "Walking_Backwards";
      this.play(clip, true, Math.max(0.6, Math.min(1.4, speed / 4.5)));
    } else {
      // Two-handed melee weapons use the 2H stance; two-handed guns are held at low ready from a normal idle.
      const two2h = [handItem(f, 0), handItem(f, 1)].some((it) => it?.twoHanded && it.category !== "contraption");
      this.play(two2h ? "2H_Melee_Idle" : this.flinchT > 0 ? "Hit_A" : "Idle", true);
    }
    if (this.flinchT > 0) this.flinchT -= dt;

    // Wind-up telegraph glow on the held item; rage reddens and bulks up the fighter.
    const glow = telegraph * (0.6 + 0.4 * Math.sin(this.time * 30));
    for (const m of this.itemMaterials) {
      if (m instanceof PBRMaterial) m.emissiveColor.set(glow * 0.9, glow * 0.5, glow * 0.1);
      else m.emissiveColor.set(glow * 0.9, glow * 0.5, glow * 0.1);
    }
    const raging = f.rageActive > 0;
    const burnFade = f.burn && f.burn.t > 0 && f.hp > 0 ? Math.min(1, f.burn.t / 0.25) : 0;
    const burnGlow = burnFade * (0.3 + 0.12 * Math.sin(this.time * 19 + f.id) + 0.06 * Math.sin(this.time * 37));
    const rageR = raging ? 0.35 + Math.sin(this.time * 9) * 0.1 : 0;
    for (const m of this.materials) {
      m.emissiveColor.set(Math.max(rageR, burnGlow * 0.95), burnGlow * 0.36, burnGlow * 0.05);
    }
    this.root.scaling.setAll(this.baseScale * (raging ? 1.07 : 1));
  }

  dispose(): void {
    for (const it of this.items) it?.dispose();
    this.inst.dispose();
    this.pivot.dispose();
    for (const d of this.disposers) d();
  }
}
