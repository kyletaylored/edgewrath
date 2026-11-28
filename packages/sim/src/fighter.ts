import {
  ARENA_RADIUS,
  ARMOR_WEIGHTS,
  CLASSES,
  DICE,
  ITEMS,
  type ItemDef,
  PROFICIENCY_PENALTY,
  SORCERY,
  STAMINA,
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
}

/** Non-proficient armor: −20% stamina regen (decision D-006). */
const NON_PROFICIENT_ARMOR_REGEN = 0.8;

export function derivedStats(loadout: FighterLoadout): DerivedStats {
  const cls = CLASSES[loadout.cls];
  const armorProficient = cls.proficientArmor.includes(loadout.armor);
  const weight = loadout.armor === "none" ? ARMOR_WEIGHTS.light : ARMOR_WEIGHTS[loadout.armor];
  let damageReduction = weight.damageReduction;
  if (loadout.armor === "none") {
    damageReduction = loadout.cls === "barbarian" ? UNARMORED_BARBARIAN_REDUCTION : 0;
  }
  return {
    weight,
    damageReduction,
    staminaRegenMul: weight.staminaRegenMul * (armorProficient ? 1 : NON_PROFICIENT_ARMOR_REGEN),
    critChance: loadout.critChance ?? DICE.critChance,
    armorProficient,
  };
}

export function itemProficient(loadout: FighterLoadout, item: ItemDef): boolean {
  if (item.category === "contraption") return true; // Contraptions are classless: no bonus, no penalty.
  return CLASSES[loadout.cls].proficientCategories.includes(item.category);
}

export function proficiencyMuls(loadout: FighterLoadout, item: ItemDef): { dmg: number; stamina: number } {
  return itemProficient(loadout, item)
    ? { dmg: 1, stamina: 1 }
    : { dmg: PROFICIENCY_PENALTY.damageMul, stamina: PROFICIENCY_PENALTY.staminaMul };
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

export function createFighter(id: number, loadout: FighterLoadout): Fighter {
  const f: Fighter = {
    id,
    loadout: { ...loadout, sets: loadout.sets.map((s) => [s[0], s[1]] as const) },
    setIndex: 0,
    x: 0,
    z: 0,
    face: 0,
    vx: 0,
    vz: 0,
    hp: 0,
    maxHp: CLASSES[loadout.cls].maxHp,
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
    ammo: { mag: 0, reserve: 0, reload: 0 },
    rage: 0,
    rageActive: 0,
    combatTimer: 0,
    sp: 0,
    spTimer: 0,
    metamagic: "none",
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
  f.stamina = STAMINA.max;
  f.staminaDelay = 0;
  f.maxPoise = stats.weight.poise;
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
  f.sp = f.loadout.cls === "sorcerer" ? SORCERY.start : 0;
  f.spTimer = 0;
  f.metamagic = "none";
  const pistol = ITEMS.pistol.ammo;
  if (pistol) {
    f.ammo.mag = pistol.magazine;
    f.ammo.reserve = pistol.perRound - pistol.magazine;
    f.ammo.reload = 0;
  }
}

export function spendStamina(f: Fighter, amount: number): void {
  f.stamina = Math.max(0, f.stamina - amount);
  f.staminaDelay = STAMINA.regenDelay;
}
