import type {
  ArmorChoice,
  BlessingId,
  ClassId,
  EnemyId,
  HandSet,
  ItemId,
  MaterialId,
  Metamagic,
  MythicId,
  SpellSchool,
  TraitId,
} from "@edgewrath/content";

export type Hand = 0 | 1; // 0 = left, 1 = right

export interface AmmoState {
  mag: number;
  reserve: number;
  reload: number;
}

export interface FighterLoadout {
  cls: ClassId;
  armor: ArmorChoice;
  /** Quick-swap sets 1-4, each [left, right]. */
  sets: HandSet[];
  /** Character trait (perk + flaw). */
  trait?: TraitId;
  /** Metal tier per equipped item type (0 Iron … 3 Starmetal). Resolved server-side from the stash. */
  tiers?: Partial<Record<ItemId, number>>;
  /** Metal tier of the worn armor set. */
  armorTier?: number;
  /** Cosmetic team color index (0-7). Ignored by the sim. */
  tint?: number;
  /** Mythic material of the worn armor (e.g. Dragonscale). */
  armorMythic?: MythicId;
  /** Sorcerer magic school (focus items only). Defaults to Arcane. */
  school?: SpellSchool;
  /** Horde run blessings (temporary, this run only). */
  blessings?: BlessingId[];
  /** Horde enemies: stats come from the enemy definition instead of the class. */
  enemy?: EnemyId;
  /** Allocated skill-tree node ids (PRD §3.3). */
  skills?: string[];
  /** Ranked: item and armor base stats are normalized to Steel tier (gems/mythic bonuses stay). */
  ranked?: boolean;
}

export type ActionKind = "melee" | "projectile" | "beam" | "hitscan" | "fan" | "scatter";

export interface ActionState {
  hand: Hand;
  item: ItemId;
  heavy: boolean;
  kind: ActionKind;
  /** Seconds since the action started. */
  t: number;
  windup: number;
  /** Active duration. For beams this grows while the button is held. */
  active: number;
  recovery: number;
  /** Bitmask of fighter ids already hit by this swing. */
  hitMask: number;
  meta: Metamagic;
  dmgMul: number;
  /** Fan: shots fired so far. Beam: pulses applied so far. */
  count: number;
  /** Fan: shots this action will fire. */
  shots: number;
  /** Beam: true while the button is still held. */
  channeling: boolean;
}

export interface DodgeState {
  t: number;
  duration: number;
  dx: number;
  dz: number;
  speed: number;
  checked: boolean;
}

export interface FighterStats {
  damageDealt: number;
  hitsLanded: number;
  parries: number;
  crits: number;
}

export interface Fighter {
  id: number;
  /** 0 = players, 1 = horde enemies. Fighters never hurt their own team. */
  team: number;
  /** Inactive slots are recycled for new horde spawns (ids stay equal to array indices). */
  active: boolean;
  /** Body radius (m). */
  radius: number;
  /** Horde wave scaling applied to damage (HP is scaled at spawn). */
  scale: number;
  /** Increments each time this slot is (re)spawned; lets controllers reset per-enemy AI. */
  spawn: number;
  /** Seconds until a dead enemy's slot is freed (-1 = not dying). */
  despawn: number;
  /** Burning damage over time (Spicy blessing). */
  burn: { dps: number; t: number; source: number } | null;
  loadout: FighterLoadout;
  setIndex: number;
  x: number;
  z: number;
  /** Facing angle in radians; direction = (sin, cos). 0 faces +z. */
  face: number;
  /** Last frame's velocity (m/s), for animation. */
  vx: number;
  vz: number;
  hp: number;
  maxHp: number;
  stamina: number;
  staminaDelay: number;
  poise: number;
  maxPoise: number;
  poiseTimer: number;
  action: ActionState | null;
  /** Buffered attack to start once the current action ends. */
  buffered: { hand: Hand; heavy: boolean; ttl: number } | null;
  stagger: number;
  dodge: DodgeState | null;
  /** Seconds since block started, or -1 when not blocking. */
  block: number;
  /** Per-hand hold timers: -1 idle, >= 0 seconds held, -2 hold already consumed. */
  hold: [number, number];
  lockTarget: number;
  prevButtons: number;
  prevSwap: number;
  /** Ammo per Contraption carried (each gun has its own magazine and reserve). */
  ammo: Partial<Record<ItemId, AmmoState>>;
  rage: number;
  rageActive: number;
  combatTimer: number;
  sp: number;
  spTimer: number;
  metamagic: Metamagic;
  maxStamina: number;
  /** Bard: Inspiration (0–5) and Anthem time left. */
  insp: number;
  anthem: number;
  /** Paladin: Smite charges, whether one is armed for the next hit, Lay on Hands used this round. */
  smite: number;
  smiteArmed: boolean;
  layUsed: boolean;
  /** Rogue: sneak-attack window after dodging/parrying, smoke cooldown, poison stacks on this fighter. */
  sneakT: number;
  smokeCd: number;
  poison: { dps: number; t: number }[];
  /** Frost: seconds of chill left (slower movement). */
  chill: number;
  /** Seconds this fighter can't lock on (smoke bomb). */
  lockout: number;
  /** Ability-button hold timer (-1 idle, -2 consumed) for tap/hold class abilities. */
  abilityHold: number;
  /** Barbarian Totem keystone pulse timer. */
  pulseT: number;
  /** Seconds left in a taunt emote (no attacking or blocking). */
  taunt: number;
  tauntCd: number;
  stats: FighterStats;
}

export interface Projectile {
  id: number;
  owner: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  traveled: number;
  range: number;
  radius: number;
  damage: number;
  poise: number;
  dmgMul: number;
  /** Magic school of a spell bolt, for its on-hit rider. */
  school?: SpellSchool;
  /** Bombs: explode on impact or at the end of their flight, hitting every foe in this radius. */
  aoe?: number;
}

export type MatchPhase = "countdown" | "fighting" | "roundEnd" | "matchEnd";

export interface MatchState {
  phase: MatchPhase;
  /** Seconds remaining in the current phase. */
  timer: number;
  round: number;
  wins: number[];
  /** -1 none yet, 2 = draw. */
  roundWinner: number;
  matchWinner: number;
  /** Per-round flawless flags per fighter (1 until they take damage this round). */
  flawless: number[];
  /** Rounds each fighter won without taking damage (PvP reward bonus). */
  flawlessRounds: number[];
}

export interface SimConfig {
  /** When false the match never ends (training). */
  matchRules: boolean;
  mode?: "duel" | "horde";
}

export type HordePhase = "intro" | "fighting" | "blessing" | "over";

export interface HordeState {
  wave: number;
  startWave: number;
  phase: HordePhase;
  /** Seconds left in intro / blessing phases. */
  timer: number;
  /** Enemies still to spawn this wave. */
  toSpawn: number;
  spawnTimer: number;
  killed: number;
  bossId: number;
  /** Blessing choices currently offered (blessing phase). */
  choices: BlessingId[];
  chosen: BlessingId[];
  /** Materials dropped by bosses this run. */
  drops: Partial<Record<MaterialId, number>>;
}

export type SimEvent =
  | {
      type: "hit";
      attacker: number;
      target: number;
      damage: number;
      roll: number;
      crit: boolean;
      fumble: boolean;
      blocked: boolean;
      x: number;
      z: number;
    }
  | { type: "parry"; attacker: number; target: number; x: number; z: number }
  | { type: "evade"; target: number }
  | { type: "stagger"; target: number }
  | { type: "guardBreak"; target: number }
  | { type: "fire"; fighter: number; item: ItemId; x: number; z: number; tx: number; tz: number; hit: boolean }
  | { type: "swing"; fighter: number; hand: Hand; heavy: boolean; item: ItemId }
  | { type: "dodge"; fighter: number }
  | { type: "rage"; fighter: number }
  | { type: "metamagic"; fighter: number; meta: Metamagic }
  | { type: "reload"; fighter: number }
  | { type: "ko"; fighter: number }
  | { type: "taunt"; fighter: number; stamina: number }
  | { type: "spawn"; fighter: number; enemy: EnemyId; boss: boolean }
  | { type: "waveStart"; wave: number; boss: EnemyId | null; count: number }
  | { type: "waveCleared"; wave: number }
  | { type: "blessingOffer"; choices: BlessingId[] }
  | { type: "blessing"; id: BlessingId }
  | { type: "drop"; material: MaterialId; count: number }
  | { type: "heal"; fighter: number; amount: number }
  | { type: "runEnd"; wave: number }
  | { type: "onBeat"; fighter: number; insp: number }
  | { type: "mockery"; fighter: number; target: number; interrupted: boolean }
  | { type: "anthem"; fighter: number }
  | { type: "smiteArmed"; fighter: number; armed: boolean }
  | { type: "smite"; fighter: number; target: number; damage: number }
  | { type: "layOnHands"; fighter: number; amount: number }
  | { type: "smoke"; fighter: number; x: number; z: number }
  | { type: "sneak"; fighter: number; target: number }
  | { type: "shockwave"; fighter: number; x: number; z: number }
  | { type: "explode"; fighter: number; x: number; z: number; radius: number }
  | { type: "roundStart"; round: number }
  | { type: "roundEnd"; winner: number }
  | { type: "matchEnd"; winner: number };

export interface SimState {
  tick: number;
  rng: number;
  nextId: number;
  fighters: Fighter[];
  projectiles: Projectile[];
  match: MatchState;
  config: SimConfig;
  /** Events produced by the most recent step only. */
  events: SimEvent[];
  horde?: HordeState;
}
