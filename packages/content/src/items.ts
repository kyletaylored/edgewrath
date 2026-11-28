/** MVP hand items (PRD §3.4 / §6.4). */
export type ItemId = "sword" | "axe" | "greataxe" | "shield" | "staff" | "pistol";
export type ItemCategory = "melee" | "shield" | "focus" | "contraption";

interface Timed {
  windup: number;
  recovery: number;
  stamina: number;
}

export interface MeleeAction extends Timed {
  kind: "melee";
  damage: number;
  poise: number;
  reach: number;
  active: number;
}

export interface ProjectileAction extends Timed {
  kind: "projectile";
  damage: number;
  poise: number;
  speed: number;
  range: number;
  radius: number;
}

export interface BeamAction extends Timed {
  kind: "beam";
  dps: number;
  poisePerSec: number;
  range: number;
  maxChannel: number;
}

export interface HitscanAction extends Timed {
  kind: "hitscan";
  damage: number;
  poise: number;
  range: number;
}

export interface FanAction extends Timed {
  kind: "fan";
  damage: number;
  poise: number;
  range: number;
  /** Time to empty the full magazine. */
  duration: number;
  /** Max spread angle each side (radians). */
  spread: number;
}

export type ItemAction = MeleeAction | ProjectileAction | BeamAction | HitscanAction | FanAction;

export interface ItemDef {
  id: ItemId;
  name: string;
  flavor: string;
  category: ItemCategory;
  twoHanded: boolean;
  tap: ItemAction;
  hold: ItemAction;
  /** Shields use shield block values; everything else uses weapon block values. */
  blocksAsShield: boolean;
  ammo?: { magazine: number; perRound: number; reload: number };
}

const L = { windup: 0.35, active: 0.15, recovery: 0.3, stamina: 12 };
const H = { windup: 0.7, active: 0.2, recovery: 0.5, stamina: 25 };

export const ITEMS: Record<ItemId, ItemDef> = {
  sword: {
    id: "sword",
    name: "Sword of Moderate Sharpness",
    flavor: "Baseline. Like vanilla, but stabbier.",
    category: "melee",
    twoHanded: false,
    blocksAsShield: false,
    tap: { kind: "melee", damage: 10, poise: 10, reach: 1.6, ...L },
    hold: { kind: "melee", damage: 20, poise: 25, reach: 1.6, ...H },
  },
  axe: {
    id: "axe",
    name: "Hatchet of Mild Inconvenience",
    flavor: "For firewood. And faces.",
    category: "melee",
    twoHanded: false,
    blocksAsShield: false,
    tap: { kind: "melee", damage: 12, poise: 12, reach: 1.4, ...L, windup: L.windup + 0.05 },
    hold: { kind: "melee", damage: 24, poise: 30, reach: 1.4, ...H, windup: H.windup + 0.05 },
  },
  greataxe: {
    id: "greataxe",
    name: "The Overcompensator",
    flavor: "Two hands. Zero subtlety.",
    category: "melee",
    twoHanded: true,
    blocksAsShield: false,
    tap: { kind: "melee", damage: 20, poise: 25, reach: 2.2, ...L, windup: L.windup + 0.15 },
    hold: { kind: "melee", damage: 38, poise: 50, reach: 2.2, ...H, windup: H.windup + 0.15 },
  },
  shield: {
    id: "shield",
    name: "Dinner Plate of Warding",
    flavor: "Dishwasher safe. Arrow safe-ish.",
    category: "shield",
    twoHanded: false,
    blocksAsShield: true,
    tap: { kind: "melee", damage: 4, poise: 20, reach: 1.0, ...L },
    // Hold = shield slam: a slower bash that hits poise hard (decision D-005).
    hold: { kind: "melee", damage: 8, poise: 35, reach: 1.1, ...H },
  },
  staff: {
    id: "staff",
    name: "Stick of Questionable Arcana",
    flavor: "Tap for bolt. Hold for beam. Lick for regret.",
    category: "focus",
    twoHanded: false,
    blocksAsShield: false,
    tap: {
      kind: "projectile",
      damage: 8,
      poise: 5,
      speed: 30,
      range: 25,
      radius: 0.25,
      windup: 0.3,
      recovery: 0.3,
      stamina: 12,
    },
    hold: {
      kind: "beam",
      dps: 18,
      poisePerSec: 10,
      range: 25,
      windup: 0.4,
      maxChannel: 2,
      recovery: 0.4,
      stamina: 25,
    },
  },
  pistol: {
    id: "pistol",
    name: "The Peacemaker's Accountant",
    flavor: "A Contraption. Nobody knows who invented it. Everybody blames gnomes.",
    category: "contraption",
    twoHanded: false,
    blocksAsShield: false,
    ammo: { magazine: 6, perRound: 18, reload: 2.5 },
    tap: { kind: "hitscan", damage: 9, poise: 8, range: 30, windup: 0.12, recovery: 0.25, stamina: 6 },
    hold: {
      kind: "fan",
      damage: 9,
      poise: 8,
      range: 30,
      windup: 0.15,
      duration: 0.8,
      spread: (14 * Math.PI) / 180,
      recovery: 0.45,
      stamina: 18,
    },
  },
};

export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];
