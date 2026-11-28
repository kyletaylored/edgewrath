/** MVP hand items (PRD §3.4 / §6.4). */
export type PlayerItemId =
  | "sword"
  | "axe"
  | "greataxe"
  | "shield"
  | "staff"
  | "pistol"
  | "blunderbuss"
  | "arquebus"
  | "repeater"
  | "flamethrower"
  | "bomb"
  | "dagger"
  | "lute";
/** Horde-only weapons (never sold, never equippable by players). */
export type EnemyItemId =
  | "boneBlade"
  | "boneBow"
  | "goblinClub"
  | "bossCleaver"
  | "boneStaff"
  | "dragonBite"
  | "dragonBreath";
export type ItemId = PlayerItemId | EnemyItemId;
export type ItemCategory = "melee" | "shield" | "focus" | "contraption" | "instrument";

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
  /** Explodes on impact or at the end of its flight, hitting every foe within this radius (m). */
  aoe?: number;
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

/** A shotgun blast: `pellets` rays at once across a cone; each target takes damage per pellet that lands. */
export interface ScatterAction extends Timed {
  kind: "scatter";
  /** Damage and poise per pellet. */
  damage: number;
  poise: number;
  pellets: number;
  /** Full cone width (radians). */
  spread: number;
  range: number;
}

export type ItemAction = MeleeAction | ProjectileAction | BeamAction | HitscanAction | FanAction | ScatterAction;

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
  /** Every hit from this item sets the target burning (the flamethrower). */
  burnOnHit?: { damage: number; duration: number };
  enemyOnly?: boolean;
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
      speed: 22,
      range: 25,
      radius: 0.25,
      windup: 0.36,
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
    // Wind-ups are long enough to read and parry (≥ 0.4 s to impact, see MIN_RANGED_REACTION).
    tap: { kind: "hitscan", damage: 9, poise: 8, range: 30, windup: 0.42, recovery: 0.2, stamina: 6 },
    hold: {
      kind: "fan",
      damage: 9,
      poise: 8,
      range: 30,
      windup: 0.45,
      duration: 0.8,
      spread: (14 * Math.PI) / 180,
      recovery: 0.45,
      stamina: 18,
    },
  },

  blunderbuss: {
    id: "blunderbuss",
    name: "The Thunder Bucket",
    flavor: "A Contraption that fires a fistful of scrap. Accuracy is a suggestion; the cone is a promise.",
    category: "contraption",
    twoHanded: true,
    blocksAsShield: false,
    ammo: { magazine: 2, perRound: 8, reload: 2.4 },
    // Wind-ups stay ≥ 0.4 s so the blast can be parried (MIN_RANGED_REACTION).
    tap: {
      kind: "scatter",
      damage: 4,
      poise: 5,
      pellets: 7,
      spread: (24 * Math.PI) / 180,
      range: 9,
      windup: 0.45,
      recovery: 0.55,
      stamina: 14,
    },
    hold: {
      kind: "scatter",
      damage: 4,
      poise: 6,
      pellets: 11,
      spread: (34 * Math.PI) / 180,
      range: 7,
      windup: 0.75,
      recovery: 0.8,
      stamina: 24,
    },
  },
  arquebus: {
    id: "arquebus",
    name: "The Long Argument",
    flavor: "A Contraption with a barrel longer than most conversations. Ends them, too.",
    category: "contraption",
    twoHanded: true,
    blocksAsShield: false,
    ammo: { magazine: 1, perRound: 6, reload: 2.8 },
    tap: { kind: "hitscan", damage: 20, poise: 26, range: 40, windup: 0.6, recovery: 0.4, stamina: 12 },
    hold: { kind: "hitscan", damage: 34, poise: 45, range: 45, windup: 1.1, recovery: 0.5, stamina: 22 },
  },

  repeater: {
    id: "repeater",
    name: "The Hand Crank",
    flavor: "A Contraption with six barrels and one handle. Turn the handle. Keep turning. Apologize later.",
    category: "contraption",
    twoHanded: true,
    blocksAsShield: false,
    ammo: { magazine: 12, perRound: 36, reload: 3 },
    tap: { kind: "hitscan", damage: 6, poise: 5, range: 28, windup: 0.42, recovery: 0.15, stamina: 5 },
    hold: {
      kind: "fan",
      damage: 5,
      poise: 4,
      range: 26,
      windup: 0.55,
      duration: 1.6,
      spread: (6 * Math.PI) / 180,
      recovery: 0.5,
      stamina: 20,
    },
  },
  flamethrower: {
    id: "flamethrower",
    name: "The Bad Idea",
    flavor: "A Contraption that turns lamp oil into a lifestyle. Short range, long regrets, everything on fire.",
    category: "contraption",
    twoHanded: true,
    blocksAsShield: false,
    ammo: { magazine: 1, perRound: 4, reload: 3 },
    burnOnHit: { damage: 4, duration: 2 },
    tap: {
      kind: "beam",
      dps: 14,
      poisePerSec: 8,
      range: 5.5,
      windup: 0.45,
      maxChannel: 0.6,
      recovery: 0.4,
      stamina: 12,
    },
    hold: {
      kind: "beam",
      dps: 18,
      poisePerSec: 10,
      range: 6.5,
      windup: 0.55,
      maxChannel: 2,
      recovery: 0.6,
      stamina: 24,
    },
  },
  bomb: {
    id: "bomb",
    name: "Boom Pot",
    flavor:
      "A clay pot, a fuse and a confident attitude. Thrown in an arc; explodes on whoever is nearby, including you if you're careless.",
    category: "contraption",
    twoHanded: false,
    blocksAsShield: false,
    ammo: { magazine: 1, perRound: 4, reload: 1.6 },
    tap: {
      kind: "projectile",
      damage: 16,
      poise: 28,
      speed: 13,
      range: 12,
      radius: 0.3,
      aoe: 2.2,
      windup: 0.5,
      recovery: 0.4,
      stamina: 14,
    },
    hold: {
      kind: "projectile",
      damage: 22,
      poise: 40,
      speed: 11,
      range: 15,
      radius: 0.3,
      aoe: 3,
      windup: 0.85,
      recovery: 0.5,
      stamina: 22,
    },
  },

  dagger: {
    id: "dagger",
    name: "Stabby McStabface",
    flavor: "Small, quick, and deeply personal.",
    category: "melee",
    twoHanded: false,
    blocksAsShield: false,
    tap: { kind: "melee", damage: 7, poise: 6, reach: 1.1, windup: 0.22, active: 0.12, recovery: 0.22, stamina: 8 },
    hold: { kind: "melee", damage: 15, poise: 14, reach: 1.2, windup: 0.5, active: 0.15, recovery: 0.4, stamina: 18 },
  },
  lute: {
    id: "lute",
    name: "The Lute of Emotional Damage",
    flavor: "Tap to bonk. Hold to play a chord so bad it hurts. Physically.",
    category: "instrument",
    twoHanded: false,
    blocksAsShield: false,
    tap: { kind: "melee", damage: 6, poise: 8, reach: 1.3, ...L, windup: 0.3 },
    hold: {
      kind: "projectile",
      damage: 11,
      poise: 12,
      speed: 18,
      range: 16,
      radius: 0.5,
      windup: 0.55,
      recovery: 0.4,
      stamina: 22,
    },
  },
  // ---------------------------------------------------------- horde (enemy-only)
  boneBlade: {
    id: "boneBlade",
    name: "Rusty Bone Blade",
    flavor: "Tetanus, but spooky.",
    category: "melee",
    twoHanded: false,
    blocksAsShield: false,
    enemyOnly: true,
    tap: { kind: "melee", damage: 7, poise: 8, reach: 1.4, ...L, windup: 0.45 },
    hold: { kind: "melee", damage: 14, poise: 18, reach: 1.4, ...H, windup: 0.8 },
  },
  boneBow: {
    id: "boneBow",
    name: "Creaky Crossbow",
    flavor: "Fires slowly. Complains constantly.",
    category: "focus",
    twoHanded: false,
    blocksAsShield: false,
    enemyOnly: true,
    tap: {
      kind: "projectile",
      damage: 6,
      poise: 5,
      speed: 20,
      range: 22,
      radius: 0.2,
      windup: 0.75,
      recovery: 0.6,
      stamina: 10,
    },
    hold: {
      kind: "projectile",
      damage: 10,
      poise: 10,
      speed: 24,
      range: 22,
      radius: 0.2,
      windup: 1.1,
      recovery: 0.7,
      stamina: 18,
    },
  },
  goblinClub: {
    id: "goblinClub",
    name: "Big Stick",
    flavor: "The goblin's entire philosophy.",
    category: "melee",
    twoHanded: true,
    blocksAsShield: false,
    enemyOnly: true,
    tap: { kind: "melee", damage: 12, poise: 30, reach: 1.9, ...L, windup: 0.7, recovery: 0.5 },
    hold: { kind: "melee", damage: 22, poise: 55, reach: 2.0, ...H, windup: 1.1, recovery: 0.7 },
  },
  bossCleaver: {
    id: "bossCleaver",
    name: "Cleaver of Unreasonable Size",
    flavor: "Compensating for something. Possibly a skeleton.",
    category: "melee",
    twoHanded: true,
    blocksAsShield: false,
    enemyOnly: true,
    tap: { kind: "melee", damage: 18, poise: 35, reach: 2.8, ...L, windup: 0.75, recovery: 0.55 },
    hold: { kind: "melee", damage: 32, poise: 60, reach: 3.0, ...H, windup: 1.2, recovery: 0.8 },
  },
  boneStaff: {
    id: "boneStaff",
    name: "Staff of Bad Ideas",
    flavor: "Mostly shoots skulls. Sometimes shoots more skulls.",
    category: "focus",
    twoHanded: false,
    blocksAsShield: false,
    enemyOnly: true,
    tap: {
      kind: "projectile",
      damage: 9,
      poise: 8,
      speed: 18,
      range: 24,
      radius: 0.35,
      windup: 0.6,
      recovery: 0.4,
      stamina: 10,
    },
    hold: {
      kind: "beam",
      dps: 14,
      poisePerSec: 10,
      range: 18,
      windup: 0.9,
      maxChannel: 2.2,
      recovery: 0.6,
      stamina: 20,
    },
  },
  dragonBite: {
    id: "dragonBite",
    name: "Dragon Jaws",
    flavor: "All teeth. No dental plan.",
    category: "melee",
    twoHanded: true,
    blocksAsShield: false,
    enemyOnly: true,
    tap: { kind: "melee", damage: 22, poise: 40, reach: 3.2, ...L, windup: 0.65, recovery: 0.6 },
    hold: { kind: "melee", damage: 38, poise: 70, reach: 3.6, ...H, windup: 1.1, recovery: 0.9 },
  },
  dragonBreath: {
    id: "dragonBreath",
    name: "Fire Breath",
    flavor: "Spicy. Very spicy.",
    category: "focus",
    twoHanded: false,
    blocksAsShield: false,
    enemyOnly: true,
    tap: {
      kind: "projectile",
      damage: 14,
      poise: 15,
      speed: 16,
      range: 26,
      radius: 0.6,
      windup: 0.8,
      recovery: 0.6,
      stamina: 10,
    },
    hold: {
      kind: "beam",
      dps: 22,
      poisePerSec: 12,
      range: 12,
      windup: 1.0,
      maxChannel: 2.5,
      recovery: 1.0,
      stamina: 25,
    },
  },
};

/** Items players can own and equip. */
export const ITEM_IDS = (Object.keys(ITEMS) as ItemId[]).filter((id) => !ITEMS[id].enemyOnly) as PlayerItemId[];

export function isPlayerItem(id: string): id is PlayerItemId {
  return id in ITEMS && !ITEMS[id as ItemId].enemyOnly;
}
