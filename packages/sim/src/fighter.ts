import {
  ARENA_RADIUS,
  ARMOR_WEIGHTS,
  BLESSINGS,
  type BlessingDef,
  BODY_RADIUS,
  CLASSES,
  combineSkillMods,
  DICE,
  ENEMIES,
  ITEMS,
  type ItemDef,
  type Keystone,
  MYTHIC,
  PALADIN,
  PROFICIENCY_PENALTY,
  type SkillMods,
  SORCERY,
  STAMINA,
  TIER_ARMOR_DR_BONUS,
  TIER_DAMAGE_BONUS,
  TRAITS,
  type TraitMods,
  UNARMORED_BARBARIAN_REDUCTION,
  type WeightProfile,
} from "@edgewrath/content";
import type { Fighter, FighterLoadout, Hand } from "./types.js";

export interface DerivedStats {
  weight: WeightProfile;
  damageReduction: number;
  staminaRegenMul: number;
  critChance: number;
  armorProficient: boolean;
  moveSpeedMul: number;
  dodgeDistanceMul: number;
  damageMul: number;
  poiseDamageTakenMul: number;
  maxPoise: number;
  maxStamina: number;
  maxHp: number;
  mods: TraitMods;
  blessings: BlessingDef[];
  burnImmune: boolean;
  skill: Required<SkillMods>;
  keystones: Set<Keystone>;
}

const skillCache = new Map<string, ReturnType<typeof combineSkillMods>>();
/** Skill-tree modifiers for a loadout (memoized by allocation). */
export function skillsOf(loadout: FighterLoadout): ReturnType<typeof combineSkillMods> {
  const key = loadout.skills?.join(",") ?? "";
  let v = skillCache.get(key);
  if (!v) {
    v = combineSkillMods(loadout.skills ?? []);
    if (skillCache.size > 500) skillCache.clear();
    skillCache.set(key, v);
  }
  return v;
}

/** Ranked normalizes every base stat to Steel tier (PRD §6.9). */
export function effectiveTier(loadout: FighterLoadout, tier: number | undefined): number {
  return loadout.ranked ? 1 : (tier ?? 0);
}

export function traitMods(loadout: FighterLoadout): TraitMods {
  return loadout.trait ? TRAITS[loadout.trait].mods : {};
}

/** Non-proficient armor: −20% stamina regen (decision D-006). */
const NON_PROFICIENT_ARMOR_REGEN = 0.8;

export function derivedStats(loadout: FighterLoadout): DerivedStats {
  if (loadout.enemy) return enemyStats(loadout);
  const cls = CLASSES[loadout.cls];
  const armorProficient = cls.proficientArmor.includes(loadout.armor);
  const weight = loadout.armor === "none" ? ARMOR_WEIGHTS.light : ARMOR_WEIGHTS[loadout.armor];
  let damageReduction = weight.damageReduction;
  if (loadout.armor === "none") {
    damageReduction = loadout.cls === "barbarian" ? UNARMORED_BARBARIAN_REDUCTION : 0;
  } else {
    damageReduction += effectiveTier(loadout, loadout.armorTier) * TIER_ARMOR_DR_BONUS;
  }
  const { mods: sk, keystones } = skillsOf(loadout);
  damageReduction += sk.damageReductionAdd;
  if (loadout.cls === "paladin") {
    damageReduction += keystones.has("bulwark") ? 0.25 : PALADIN.auraDamageReduction + sk.auraReductionAdd;
  }
  const mods = traitMods(loadout);
  const blessings = (loadout.blessings ?? []).map((b) => BLESSINGS[b]);
  const bless = (k: "damageMul" | "staminaRegenMul" | "maxHpMul" | "dodgeDistanceMul") =>
    blessings.reduce((m, b) => m * (b[k] ?? 1), 1);
  // Mythic armor: counts as tier 4 and halves the weight class's speed/regen penalties.
  const mythic = loadout.armor !== "none" && loadout.armorMythic ? MYTHIC[loadout.armorMythic] : null;
  let speedMul = weight.moveSpeedMul;
  let regenMul = weight.staminaRegenMul;
  if (mythic) {
    // Ranked keeps mythic set bonuses but not the mythic tier's base protection.
    if (!loadout.ranked) damageReduction += (mythic.tier - (loadout.armorTier ?? 0)) * TIER_ARMOR_DR_BONUS;
    speedMul = 1 - (1 - speedMul) * (1 - mythic.penaltyReduction);
    if (regenMul < 1) regenMul = 1 - (1 - regenMul) * (1 - mythic.penaltyReduction);
  }
  return {
    weight,
    damageReduction,
    staminaRegenMul:
      regenMul *
      (armorProficient ? 1 : NON_PROFICIENT_ARMOR_REGEN) *
      (mods.staminaRegenMul ?? 1) *
      bless("staminaRegenMul") *
      sk.staminaRegenMul,
    critChance: (mods.critChance ?? DICE.critChance) + sk.critChanceAdd,
    armorProficient,
    moveSpeedMul: speedMul * (mods.moveSpeedMul ?? 1) * sk.moveSpeedMul * (keystones.has("bulwark") ? 0.9 : 1),
    dodgeDistanceMul: (mods.dodgeDistanceMul ?? 1) * bless("dodgeDistanceMul") * sk.dodgeDistanceMul,
    damageMul: (mods.damageMul ?? 1) * bless("damageMul") * sk.damageMul,
    poiseDamageTakenMul: mods.poiseDamageTakenMul ?? 1,
    maxPoise: Math.round(weight.poise * (mods.poiseMul ?? 1) * sk.poiseMul),
    maxStamina: Math.round(STAMINA.max * (mods.maxStaminaMul ?? 1) + sk.maxStaminaAdd),
    maxHp: Math.round(
      (CLASSES[loadout.cls].maxHp + (mods.maxHpAdd ?? 0) + sk.maxHpAdd) *
        bless("maxHpMul") *
        (mythic ? mythic.setBonus.maxHpMul : 1) *
        (keystones.has("glassArcanist") ? 0.8 : 1),
    ),
    mods,
    blessings,
    burnImmune: !!mythic?.setBonus.burnImmune,
    skill: sk,
    keystones,
  };
}

function enemyStats(loadout: FighterLoadout): DerivedStats {
  const e = ENEMIES[loadout.enemy as keyof typeof ENEMIES];
  const weight = { ...ARMOR_WEIGHTS.medium, poise: e.poise };
  return {
    weight,
    damageReduction: e.damageReduction,
    staminaRegenMul: 1.5,
    critChance: DICE.critChance,
    armorProficient: true,
    moveSpeedMul: e.speed,
    dodgeDistanceMul: 1,
    damageMul: 1,
    poiseDamageTakenMul: 1,
    maxPoise: e.poise,
    maxStamina: STAMINA.max,
    maxHp: e.hp,
    mods: {},
    blessings: [],
    burnImmune: e.id === "dragon",
    skill: combineSkillMods([]).mods,
    keystones: new Set(),
  };
}

export function itemProficient(loadout: FighterLoadout, item: ItemDef): boolean {
  if (loadout.enemy) return true;
  if (item.category === "contraption") return true; // Contraptions are classless: no bonus, no penalty.
  return CLASSES[loadout.cls].proficientCategories.includes(item.category);
}

/** Damage/stamina multipliers for using an item: proficiency, metal tier and trait. */
export function proficiencyMuls(loadout: FighterLoadout, item: ItemDef): { dmg: number; stamina: number } {
  const tier = 1 + effectiveTier(loadout, loadout.tiers?.[item.id]) * TIER_DAMAGE_BONUS;
  const d = loadout.enemy ? null : derivedStats(loadout);
  // Glass Arcanist keystone: spells (focus items) +35%.
  const spell = d?.keystones.has("glassArcanist") && item.category === "focus" ? 1.35 : 1;
  const trait = (d?.damageMul ?? 1) * spell;
  return itemProficient(loadout, item)
    ? { dmg: tier * trait, stamina: 1 }
    : { dmg: PROFICIENCY_PENALTY.damageMul * tier * trait, stamina: PROFICIENCY_PENALTY.staminaMul };
}

/** The item a hand currently holds. Two-handed items occupy both hands. */
export function handItem(f: Fighter, hand: Hand): ItemDef | null {
  const set = f.loadout.sets[f.setIndex];
  if (!set) return null;
  const l = set[0] ? ITEMS[set[0]] : null;
  const r = set[1] ? ITEMS[set[1]] : null;
  if (l?.twoHanded) return l;
  if (r?.twoHanded) return r;
  return hand === 0 ? l : r;
}

export function hasShield(f: Fighter): boolean {
  return handItem(f, 0)?.blocksAsShield === true || handItem(f, 1)?.blocksAsShield === true;
}

export function hasContraption(f: Fighter): boolean {
  return f.loadout.sets.some((s) => s.some((id) => id !== null && ITEMS[id].ammo));
}

export function spawnPoint(id: number): { x: number; z: number; face: number } {
  const d = ARENA_RADIUS * 0.4;
  return id === 0 ? { x: 0, z: -d, face: 0 } : { x: 0, z: d, face: Math.PI };
}

export function createFighter(id: number, loadout: FighterLoadout, team = 0): Fighter {
  const f: Fighter = {
    id,
    team,
    active: true,
    radius: loadout.enemy ? ENEMIES[loadout.enemy].radius : BODY_RADIUS,
    scale: 1,
    spawn: 0,
    despawn: -1,
    burn: null,
    loadout: { ...loadout, sets: loadout.sets.map((s) => [s[0], s[1]] as const) },
    setIndex: 0,
    x: 0,
    z: 0,
    face: 0,
    vx: 0,
    vz: 0,
    hp: 0,
    maxHp: derivedStats(loadout).maxHp,
    stamina: 0,
    staminaDelay: 0,
    poise: 0,
    maxPoise: 0,
    poiseTimer: 0,
    action: null,
    buffered: null,
    stagger: 0,
    dodge: null,
    block: -1,
    hold: [-1, -1],
    lockTarget: -1,
    prevButtons: 0,
    prevSwap: 0,
    ammo: {},
    rage: 0,
    rageActive: 0,
    combatTimer: 0,
    sp: 0,
    spTimer: 0,
    metamagic: "none",
    maxStamina: STAMINA.max,
    insp: 0,
    anthem: 0,
    smite: 0,
    smiteArmed: false,
    layUsed: false,
    sneakT: 0,
    smokeCd: 0,
    poison: [],
    chill: 0,
    lockout: 0,
    abilityHold: -1,
    pulseT: 0,
    taunt: 0,
    tauntCd: 0,
    stats: { damageDealt: 0, hitsLanded: 0, parries: 0, crits: 0 },
  };
  resetFighterForRound(f);
  return f;
}

/** PRD §6.2: HP, stamina, poise, ammo and class resources all reset each round. */
export function resetFighterForRound(f: Fighter): void {
  const stats = derivedStats(f.loadout);
  const spawn = spawnPoint(f.id);
  f.x = spawn.x;
  f.z = spawn.z;
  f.face = spawn.face;
  f.vx = 0;
  f.vz = 0;
  f.hp = f.maxHp;
  f.maxStamina = stats.maxStamina;
  f.stamina = f.maxStamina;
  f.staminaDelay = 0;
  f.maxPoise = stats.maxPoise;
  f.poise = f.maxPoise;
  f.poiseTimer = 0;
  f.action = null;
  f.buffered = null;
  f.stagger = 0;
  f.dodge = null;
  f.block = -1;
  f.hold = [-1, -1];
  f.rage = 0;
  f.rageActive = 0;
  f.combatTimer = 99;
  const sk = skillsOf(f.loadout).mods;
  f.sp = f.loadout.cls === "sorcerer" ? Math.min(SORCERY.max, SORCERY.start + sk.spStartAdd) : 0;
  f.insp = 0;
  f.anthem = 0;
  f.smite = f.loadout.cls === "paladin" ? PALADIN.smiteCharges + sk.smiteChargesAdd : 0;
  f.smiteArmed = false;
  f.layUsed = false;
  f.sneakT = 0;
  f.smokeCd = 0;
  f.poison = [];
  f.chill = 0;
  f.lockout = 0;
  f.abilityHold = -1;
  f.pulseT = 0;
  f.spTimer = 0;
  f.metamagic = "none";
  f.taunt = 0;
  f.tauntCd = 0;
  f.burn = null;
  resetAmmo(f);
}

/** Fill every carried Contraption: a full magazine plus the rest of its per-round allowance in reserve. */
export function resetAmmo(f: Fighter): void {
  const ammo: Fighter["ammo"] = {};
  for (const set of f.loadout.sets) {
    for (const id of set) {
      const def = id ? ITEMS[id].ammo : undefined;
      if (id && def) ammo[id] = { mag: def.magazine, reserve: def.perRound - def.magazine, reload: 0 };
    }
  }
  f.ammo = ammo;
}

/** The Contraption in the current set (the HUD's ammo counter follows it), if any. */
export function heldContraption(f: Fighter): ItemDef | null {
  for (const h of [0, 1] as const) {
    const it = handItem(f, h);
    if (it?.ammo) return it;
  }
  return null;
}

export function spendStamina(f: Fighter, amount: number): void {
  f.stamina = Math.max(0, f.stamina - amount);
  f.staminaDelay = STAMINA.regenDelay;
}
