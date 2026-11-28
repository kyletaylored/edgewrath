import type { ClassId } from "./classes.js";

/**
 * Skill trees (PRD §3.3): every class has 3 branches of 8 nodes. Each branch is a chain —
 * node k needs the k nodes before it in that branch — ending in a keystone that changes
 * how the class plays. Casual: one point per level (cap 20). Ranked: a flat 20 points,
 * spent on nodes the character has unlocked (node k unlocks at level 1 + 2k).
 */

export interface SkillMods {
  damageMul?: number;
  maxHpAdd?: number;
  maxStaminaAdd?: number;
  staminaRegenMul?: number;
  poiseMul?: number;
  moveSpeedMul?: number;
  dodgeDistanceMul?: number;
  critChanceAdd?: number;
  damageReductionAdd?: number;
  parryWindowAdd?: number;
  blockReductionAdd?: number;
  // class resources
  rageGainMul?: number;
  rageDurationAdd?: number;
  rageDamageAdd?: number;
  spStartAdd?: number;
  spRegenMul?: number;
  empowerAdd?: number;
  inspirationWindowAdd?: number;
  anthemDurationAdd?: number;
  mockeryRangeAdd?: number;
  smiteChargesAdd?: number;
  smiteDamageAdd?: number;
  layOnHandsAdd?: number;
  auraReductionAdd?: number;
  sneakDamageAdd?: number;
  sneakWindowAdd?: number;
  poisonDamageAdd?: number;
  smokeCooldownMul?: number;
}

export type Keystone =
  | "berserker"
  | "juggernaut"
  | "totem"
  | "glassArcanist"
  | "metamagicMaster"
  | "arcaneWard"
  | "metronome"
  | "viciousMockery"
  | "encore"
  | "radiantSmite"
  | "avenger"
  | "bulwark"
  | "assassinate"
  | "shadowstep"
  | "toxicologist";

export interface SkillNode {
  id: string;
  cls: ClassId;
  branch: number;
  index: number;
  name: string;
  text: string;
  mods: SkillMods;
  keystone?: Keystone;
  /** Character level required to unlock (ranked can only use unlocked nodes). */
  level: number;
}

export interface SkillBranch {
  name: string;
  nodes: SkillNode[];
}

export const SKILL_POINTS_CAP = 20;
export const RANKED_SKILL_BUDGET = 20;
export const NODES_PER_BRANCH = 8;

type Row = [name: string, text: string, mods: SkillMods];
type Spec = { name: string; rows: Row[]; keystone: [Keystone, string, string, SkillMods?] };

const TREES: Record<ClassId, [Spec, Spec, Spec]> = {
  barbarian: [
    {
      name: "Berserker",
      rows: [
        ["Hot Blooded", "+10% rage gained", { rageGainMul: 1.1 }],
        ["Knuckle Dragger", "+4% damage", { damageMul: 1.04 }],
        ["Short Fuse", "+10% rage gained", { rageGainMul: 1.1 }],
        ["Bloodlust", "+1 s rage duration", { rageDurationAdd: 1 }],
        ["Unhinged", "+4% damage", { damageMul: 1.04 }],
        ["Seeing Red", "+5% rage damage", { rageDamageAdd: 0.05 }],
        ["No Brakes", "+5% move speed", { moveSpeedMul: 1.05 }],
      ],
      keystone: ["berserker", "Berserker", "Rage never runs out — but it drains 3 HP per second while active."],
    },
    {
      name: "Juggernaut",
      rows: [
        ["Thick Hide", "+8 max HP", { maxHpAdd: 8 }],
        ["Planted", "+10% poise", { poiseMul: 1.1 }],
        ["Scar Tissue", "+2% damage reduction", { damageReductionAdd: 0.02 }],
        ["Thick Hide II", "+8 max HP", { maxHpAdd: 8 }],
        ["Immovable", "+10% poise", { poiseMul: 1.1 }],
        ["Second Wind", "+10% stamina regen", { staminaRegenMul: 1.1 }],
        ["Iron Gut", "+2% damage reduction", { damageReductionAdd: 0.02 }],
      ],
      keystone: [
        "juggernaut",
        "Juggernaut",
        "Rage grants poise instead of damage: no damage bonus, but double poise and no staggers while raging.",
      ],
    },
    {
      name: "Totem",
      rows: [
        ["Ancestral Shout", "+10 max stamina", { maxStaminaAdd: 10 }],
        ["Spirit Step", "+10% dodge distance", { dodgeDistanceMul: 1.1 }],
        ["Wolf Spirit", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Bear Spirit", "+8 max HP", { maxHpAdd: 8 }],
        ["Eagle Spirit", "+10% stamina regen", { staminaRegenMul: 1.1 }],
        ["Long Rage", "+1 s rage duration", { rageDurationAdd: 1 }],
        ["Spirit Fury", "+4% damage", { damageMul: 1.04 }],
      ],
      keystone: [
        "totem",
        "Totem",
        "While raging, pulse a shockwave every 2 s: 6 damage and 20 poise to foes within 3 m.",
      ],
    },
  ],
  sorcerer: [
    {
      name: "Evocation",
      rows: [
        ["Hot Hands", "+4% damage", { damageMul: 1.04 }],
        ["Overcharge", "+10% Empower bonus", { empowerAdd: 0.1 }],
        ["Spark Plug", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Hot Hands II", "+4% damage", { damageMul: 1.04 }],
        ["Overcharge II", "+10% Empower bonus", { empowerAdd: 0.1 }],
        ["Pyromaniac", "+4% damage", { damageMul: 1.04 }],
        ["Spark Plug II", "+2% crit chance", { critChanceAdd: 0.02 }],
      ],
      keystone: ["glassArcanist", "Glass Arcanist", "Spells deal +35% damage, but your max HP is reduced by 20%."],
    },
    {
      name: "Metamagic",
      rows: [
        ["Deep Pockets", "+1 starting Sorcery Point", { spStartAdd: 1 }],
        ["Quick Study", "Sorcery Points regenerate 10% faster", { spRegenMul: 0.9 }],
        ["Focus", "+10 max stamina", { maxStaminaAdd: 10 }],
        ["Quick Study II", "Sorcery Points regenerate 10% faster", { spRegenMul: 0.9 }],
        ["Deeper Pockets", "+1 starting Sorcery Point", { spStartAdd: 1 }],
        ["Flow State", "+10% stamina regen", { staminaRegenMul: 1.1 }],
        ["Quick Study III", "Sorcery Points regenerate 10% faster", { spRegenMul: 0.9 }],
      ],
      keystone: ["metamagicMaster", "Metamagic Master", "All metamagic costs 1 less Sorcery Point."],
    },
    {
      name: "Arcane Ward",
      rows: [
        ["Shimmer", "+8 max HP", { maxHpAdd: 8 }],
        ["Blink", "+10% dodge distance", { dodgeDistanceMul: 1.1 }],
        ["Warding", "+3% damage reduction", { damageReductionAdd: 0.03 }],
        ["Steady Mind", "+10% poise", { poiseMul: 1.1 }],
        ["Blink II", "+10% dodge distance", { dodgeDistanceMul: 1.1 }],
        ["Counterspell", "+50 ms parry window", { parryWindowAdd: 0.05 }],
        ["Shimmer II", "+8 max HP", { maxHpAdd: 8 }],
      ],
      keystone: [
        "arcaneWard",
        "Arcane Ward",
        "While you hold 3+ Sorcery Points, any block counts as a shield block (90%).",
      ],
    },
  ],
  bard: [
    {
      name: "Melody",
      rows: [
        ["Good Ear", "+20 ms beat window", { inspirationWindowAdd: 0.02 }],
        ["Crowd Pleaser", "+4% damage", { damageMul: 1.04 }],
        ["Perfect Pitch", "+20 ms beat window", { inspirationWindowAdd: 0.02 }],
        ["Encore Ready", "+1 s Anthem", { anthemDurationAdd: 1 }],
        ["Rhythm Section", "+10% stamina regen", { staminaRegenMul: 1.1 }],
        ["Power Chord", "+4% damage", { damageMul: 1.04 }],
        ["Long Notes", "+1 s Anthem", { anthemDurationAdd: 1 }],
      ],
      keystone: ["metronome", "Metronome", "Your beat window doubles (±200 ms)."],
    },
    {
      name: "Mockery",
      rows: [
        ["Loud Voice", "+3 m Mockery range", { mockeryRangeAdd: 3 }],
        ["Sharp Tongue", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Projection", "+3 m Mockery range", { mockeryRangeAdd: 3 }],
        ["Hecklers' Footwork", "+10% dodge distance", { dodgeDistanceMul: 1.1 }],
        ["Cutting Remarks", "+4% damage", { damageMul: 1.04 }],
        ["Thick Skin", "+8 max HP", { maxHpAdd: 8 }],
        ["Sharp Tongue II", "+2% crit chance", { critChanceAdd: 0.02 }],
      ],
      keystone: ["viciousMockery", "Vicious Mockery", "Mockery also deals 8 damage and staggers the target."],
    },
    {
      name: "Showstopper",
      rows: [
        ["Stage Presence", "+8 max HP", { maxHpAdd: 8 }],
        ["Stamina for Days", "+10 max stamina", { maxStaminaAdd: 10 }],
        ["Bow to the Crowd", "+50 ms parry window", { parryWindowAdd: 0.05 }],
        ["Stage Presence II", "+8 max HP", { maxHpAdd: 8 }],
        ["Costume Armor", "+3% damage reduction", { damageReductionAdd: 0.03 }],
        ["Steady Feet", "+10% poise", { poiseMul: 1.1 }],
        ["Second Act", "+10% stamina regen", { staminaRegenMul: 1.1 }],
      ],
      keystone: ["encore", "Encore", "Anthem also heals you 2 HP per second while it plays."],
    },
  ],
  paladin: [
    {
      name: "Devotion",
      rows: [
        ["Zeal", "+3 Smite damage", { smiteDamageAdd: 3 }],
        ["Faith", "+4% damage", { damageMul: 1.04 }],
        ["Extra Prayer", "+1 Smite charge", { smiteChargesAdd: 1 }],
        ["Zeal II", "+3 Smite damage", { smiteDamageAdd: 3 }],
        ["Conviction", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Zeal III", "+3 Smite damage", { smiteDamageAdd: 3 }],
        ["Righteous", "+4% damage", { damageMul: 1.04 }],
      ],
      keystone: ["radiantSmite", "Radiant Smite", "Parrying restores a Smite charge."],
    },
    {
      name: "Vengeance",
      rows: [
        ["Grudge", "+4% damage", { damageMul: 1.04 }],
        ["Pursuit", "+5% move speed", { moveSpeedMul: 1.05 }],
        ["Grudge II", "+4% damage", { damageMul: 1.04 }],
        ["Relentless", "+10% stamina regen", { staminaRegenMul: 1.1 }],
        ["Retribution", "+50 ms parry window", { parryWindowAdd: 0.05 }],
        ["Hunter's Mark", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Grudge III", "+4% damage", { damageMul: 1.04 }],
      ],
      keystone: ["avenger", "Avenger", "+30% damage while below 50% HP."],
    },
    {
      name: "Bulwark",
      rows: [
        ["Blessed Plate", "+8 max HP", { maxHpAdd: 8 }],
        ["Healing Hands", "+5 Lay on Hands healing", { layOnHandsAdd: 5 }],
        ["Steadfast", "+10% poise", { poiseMul: 1.1 }],
        ["Aura of Protection", "+3% aura reduction", { auraReductionAdd: 0.03 }],
        ["Healing Hands II", "+5 Lay on Hands healing", { layOnHandsAdd: 5 }],
        ["Shield Wall", "+5% block reduction", { blockReductionAdd: 0.05 }],
        ["Blessed Plate II", "+8 max HP", { maxHpAdd: 8 }],
      ],
      keystone: ["bulwark", "Bulwark", "Your aura gives 25% damage reduction, but you move 10% slower."],
    },
  ],
  rogue: [
    {
      name: "Assassin",
      rows: [
        ["Opportunist", "+10% sneak attack damage", { sneakDamageAdd: 0.1 }],
        ["Keen Edge", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Patience", "+0.25 s sneak window", { sneakWindowAdd: 0.25 }],
        ["Opportunist II", "+10% sneak attack damage", { sneakDamageAdd: 0.1 }],
        ["Keen Edge II", "+2% crit chance", { critChanceAdd: 0.02 }],
        ["Cold Blood", "+4% damage", { damageMul: 1.04 }],
        ["Patience II", "+0.25 s sneak window", { sneakWindowAdd: 0.25 }],
      ],
      keystone: ["assassinate", "Assassinate", "Sneak attacks deal +100% damage instead of +50%."],
    },
    {
      name: "Shadow",
      rows: [
        ["Light Feet", "+10% dodge distance", { dodgeDistanceMul: 1.1 }],
        ["Slippery", "+10% stamina regen", { staminaRegenMul: 1.1 }],
        ["Smoke Screen", "Smoke Bomb cooldown −15%", { smokeCooldownMul: 0.85 }],
        ["Light Feet II", "+10% dodge distance", { dodgeDistanceMul: 1.1 }],
        ["Quick", "+5% move speed", { moveSpeedMul: 1.05 }],
        ["Smoke Screen II", "Smoke Bomb cooldown −15%", { smokeCooldownMul: 0.85 }],
        ["Endurance", "+10 max stamina", { maxStaminaAdd: 10 }],
      ],
      keystone: ["shadowstep", "Shadowstep", "Dodges are invulnerable for 350 ms instead of 200 ms."],
    },
    {
      name: "Alchemist",
      rows: [
        ["Nasty Brew", "+2 poison damage", { poisonDamageAdd: 2 }],
        ["Antidote Habit", "+8 max HP", { maxHpAdd: 8 }],
        ["Nasty Brew II", "+2 poison damage", { poisonDamageAdd: 2 }],
        ["Steady Hands", "+50 ms parry window", { parryWindowAdd: 0.05 }],
        ["Nasty Brew III", "+2 poison damage", { poisonDamageAdd: 2 }],
        ["Thick Gloves", "+3% damage reduction", { damageReductionAdd: 0.03 }],
        ["Venom Edge", "+4% damage", { damageMul: 1.04 }],
      ],
      keystone: ["toxicologist", "Toxicologist", "Poison stacks up to 3 times and lasts 5 s."],
    },
  ],
};

function build(cls: ClassId): SkillBranch[] {
  return TREES[cls].map((spec, b) => {
    const nodes: SkillNode[] = spec.rows.map(([name, text, mods], i) => ({
      id: `${cls}.${b}.${i}`,
      cls,
      branch: b,
      index: i,
      name,
      text,
      mods,
      level: 1 + i * 2,
    }));
    const [k, name, text, mods] = spec.keystone;
    nodes.push({ id: `${cls}.${b}.7`, cls, branch: b, index: 7, name, text, mods: mods ?? {}, keystone: k, level: 15 });
    return { name: spec.name, nodes };
  });
}

export const SKILL_TREES: Record<ClassId, SkillBranch[]> = {
  barbarian: build("barbarian"),
  sorcerer: build("sorcerer"),
  bard: build("bard"),
  paladin: build("paladin"),
  rogue: build("rogue"),
};

export const SKILL_NODES: Record<string, SkillNode> = Object.fromEntries(
  Object.values(SKILL_TREES).flatMap((t) => t.flatMap((b) => b.nodes.map((n) => [n.id, n]))),
);

/** Casual skill points: one per level, capped at 20. */
export function skillPoints(level: number): number {
  return Math.min(SKILL_POINTS_CAP, Math.max(0, level));
}

/**
 * Validate an allocation. Returns the normalized node list, or an error message.
 * Rules: nodes belong to the class, no duplicates, each branch is a prefix chain,
 * every node is unlocked by level, and the total fits the budget.
 */
export function validateSkills(
  cls: ClassId,
  nodes: readonly string[],
  level: number,
  budget: number,
): { ok: true; nodes: string[] } | { ok: false; error: string } {
  const seen = new Set<string>();
  const perBranch = [0, 0, 0];
  for (const id of nodes) {
    const n = SKILL_NODES[id];
    if (!n || n.cls !== cls) return { ok: false, error: `Unknown skill ${id}.` };
    if (seen.has(id)) return { ok: false, error: "Duplicate skill." };
    if (n.level > level) return { ok: false, error: `${n.name} unlocks at level ${n.level}.` };
    seen.add(id);
  }
  for (const id of seen) perBranch[SKILL_NODES[id]?.branch ?? 0] = (perBranch[SKILL_NODES[id]?.branch ?? 0] ?? 0) + 1;
  for (const id of seen) {
    const n = SKILL_NODES[id] as SkillNode;
    for (let i = 0; i < n.index; i++) {
      if (!seen.has(`${cls}.${n.branch}.${i}`))
        return { ok: false, error: `${n.name} needs the earlier ${TREES[cls][n.branch]?.name} nodes.` };
    }
  }
  if (seen.size > budget) return { ok: false, error: `Only ${budget} skill points available.` };
  return { ok: true, nodes: [...seen].sort() };
}

/** Combine node modifiers (multipliers multiply, additions add). */
export function combineSkillMods(nodes: readonly string[]): { mods: Required<SkillMods>; keystones: Set<Keystone> } {
  const mods: Required<SkillMods> = {
    damageMul: 1,
    maxHpAdd: 0,
    maxStaminaAdd: 0,
    staminaRegenMul: 1,
    poiseMul: 1,
    moveSpeedMul: 1,
    dodgeDistanceMul: 1,
    critChanceAdd: 0,
    damageReductionAdd: 0,
    parryWindowAdd: 0,
    blockReductionAdd: 0,
    rageGainMul: 1,
    rageDurationAdd: 0,
    rageDamageAdd: 0,
    spStartAdd: 0,
    spRegenMul: 1,
    empowerAdd: 0,
    inspirationWindowAdd: 0,
    anthemDurationAdd: 0,
    mockeryRangeAdd: 0,
    smiteChargesAdd: 0,
    smiteDamageAdd: 0,
    layOnHandsAdd: 0,
    auraReductionAdd: 0,
    sneakDamageAdd: 0,
    sneakWindowAdd: 0,
    poisonDamageAdd: 0,
    smokeCooldownMul: 1,
  };
  const keystones = new Set<Keystone>();
  for (const id of nodes) {
    const n = SKILL_NODES[id];
    if (!n) continue;
    if (n.keystone) keystones.add(n.keystone);
    for (const [k, v] of Object.entries(n.mods) as [keyof SkillMods, number][]) {
      if (k.endsWith("Mul")) mods[k] = (mods[k] as number) * v;
      else mods[k] = (mods[k] as number) + v;
    }
  }
  return { mods, keystones };
}

/** Respec cost (PRD §6.7). */
export const respecGold = (level: number): number => 50 * level;
