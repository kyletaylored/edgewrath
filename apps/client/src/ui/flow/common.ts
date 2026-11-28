import {
  ARMOR_NAMES,
  type ArmorChoice,
  CLASSES,
  type ClassId,
  ITEMS,
  type ItemAction,
  type ItemDef,
  type ItemId,
  PROFICIENCY_PENALTY,
  STAMINA,
  TIER_ARMOR_DR_BONUS,
  TIER_DAMAGE_BONUS,
  TIERS,
  type TraitId,
} from "@edgewrath/content";
import { derivedStats, type FighterLoadout } from "@edgewrath/sim";
import { icon } from "../icons.js";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function pips(n: number, max = 5): string {
  return `<span class="pips">${Array.from({ length: max }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</span>`;
}

export function statBar(label: string, value: number, max: number, text: string): string {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `<div class="statrow"><span>${label}</span><div class="sbar"><i style="width:${pct}%"></i></div><b>${text}</b></div>`;
}

/** The signature: a number in a boxed field with its label under it, like a character-sheet score. */
export function score(value: string | number, label: string, cls = ""): string {
  return `<span class="score ${cls}"><b>${value}</b><small>${label}</small></span>`;
}

/** Gold as an inline figure (coin glyph + tabular number). */
export function gold(n: number): string {
  return `<span class="coin">${icon("coins")}<b>${n.toLocaleString("en-US")}</b></span>`;
}

/** Team colors (appearance tint). */
export const TINTS = ["#3373e6", "#e64d33", "#3fae5a", "#c9a227", "#8a4fd8", "#2bb3b3", "#e0609e", "#6b6b6b"];

export const TIER_CLASS = ["iron", "steel", "silver", "star"];

export function tierLabel(tier: number): string {
  return `<span class="tier t${tier}">${TIERS[tier] ?? "Iron"}</span>`;
}

/** Loot-card art tile: the item's line glyph on a raised square. */
export function art(glyph: string, cls = ""): string {
  return `<i class="art ${cls}">${glyph}</i>`;
}

/** Base stats panel, computed with the sim's own derivedStats so it always matches gameplay. */
export function baseStatsHtml(loadout: FighterLoadout): string {
  const d = derivedStats(loadout);
  return `<div class="sheet">${[
    score(d.maxHp, "Health"),
    score(d.maxStamina, `Stamina · ${Math.round(STAMINA.regenPerSec * d.staminaRegenMul)}/s`),
    score(d.maxPoise, "Poise"),
    score(`${Math.round(d.damageReduction * 100)}%`, "Armor"),
    score((d.moveSpeedMul * 5).toFixed(1), "Speed · m/s"),
    score(`${(d.weight.dodgeDistance * d.dodgeDistanceMul).toFixed(1)} m`, `Dodge · ${d.weight.dodge}`),
    score(`${Math.round(d.critChance * 100)}%`, "Crit · Nat 20", "crit"),
  ].join("")}</div>`;
}

export function baseLoadout(cls: ClassId, armor: ArmorChoice, trait?: TraitId): FighterLoadout {
  return { cls, armor, sets: [...CLASSES[cls].defaultSets], trait };
}

export function itemProficient(cls: ClassId, item: ItemDef): boolean {
  return item.category === "contraption" || CLASSES[cls].proficientCategories.includes(item.category);
}

function actionLine(label: string, a: ItemAction, mul: number): string {
  const ms = (s: number) => `${Math.round(s * 1000)} ms`;
  const d = (n: number) => Math.round(n * mul * 10) / 10;
  switch (a.kind) {
    case "melee":
      return `<tr><th>${label}</th><td>${d(a.damage)} dmg · ${a.poise} poise · ${a.reach} m</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "projectile":
      return a.aoe
        ? `<tr><th>${label}</th><td>Thrown bomb ${d(a.damage)} dmg in ${a.aoe} m · ${a.range} m</td><td>${ms(a.windup)} wind-up</td></tr>`
        : `<tr><th>${label}</th><td>Bolt ${d(a.damage)} dmg · ${a.speed} m/s</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "beam":
      return `<tr><th>${label}</th><td>Beam ${d(a.dps)} dmg/s · up to ${a.maxChannel} s</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "hitscan":
      return `<tr><th>${label}</th><td>Shot ${d(a.damage)} dmg · ${a.range} m</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "fan":
      return `<tr><th>${label}</th><td>Fan the hammer: whole mag in ${a.duration} s</td><td>${d(a.damage)} per shot</td></tr>`;
    case "scatter":
      return `<tr><th>${label}</th><td>Blast ${a.pellets} × ${d(a.damage)} dmg · ${a.range} m cone</td><td>${ms(a.windup)} wind-up</td></tr>`;
  }
}

const CATEGORY_LABEL = {
  melee: "Melee weapon",
  shield: "Shield",
  focus: "Focus",
  contraption: "Contraption",
  instrument: "Instrument",
};

export function itemName(id: ItemId, tier = 0): string {
  return `${TIERS[tier] ?? "Iron"} ${ITEMS[id].name}`;
}

export function itemCardHtml(id: ItemId, cls: ClassId, tier = 0, extra = ""): string {
  const it = ITEMS[id];
  const prof = itemProficient(cls, it);
  const mul = (prof ? 1 : PROFICIENCY_PENALTY.damageMul) * (1 + tier * TIER_DAMAGE_BONUS);
  const tag =
    it.category === "contraption" ? "Classless" : prof ? "Proficient" : "Not proficient (−25% dmg, +20% stamina)";
  return `<div class="itemcard">
    <header>${art(ITEM_ICON[id], "lg")}<h3>${esc(it.name)}</h3></header>
    <div class="tags">${tierLabel(tier)}<span>${CATEGORY_LABEL[it.category]}</span><span>${it.twoHanded ? "Two-handed" : "One-handed"}</span>
      <span class="${prof ? "good" : "bad"}">${tag}</span></div>
    <p class="flavor">${esc(it.flavor)}</p>
    <table>${actionLine("Tap", it.tap, mul)}${actionLine("Hold", it.hold, mul)}</table>
    ${tier > 0 ? `<p class="note">${TIERS[tier]}: +${tier * 10}% damage.</p>` : ""}
    ${it.ammo ? `<p class="note">${it.ammo.magazine}-round magazine · ${it.ammo.perRound} rounds per round · ${it.ammo.reload} s reload</p>` : ""}
    ${it.blocksAsShield ? `<p class="note">Blocks 90% of damage (weapons block 60%).</p>` : ""}
    ${extra}
  </div>`;
}

export function armorCardHtml(armor: ArmorChoice, cls: ClassId, tier = 0, extra = ""): string {
  const d = derivedStats({ cls, armor, sets: [], armorTier: tier });
  const proficient = CLASSES[cls].proficientArmor.includes(armor);
  const desc: Record<ArmorChoice, string> = {
    none: "Nothing but confidence. Barbarians get unarmored defense; everyone else gets a draft.",
    light: "Comfortable, breathable, deeply unfashionable. Rolls are long and stamina flows freely.",
    medium: "Knitted by a grandmother who believes in you. Balanced poise and a crisp sidestep.",
    heavy: "Clanks loudly. Shrugs off hits and turns dodges into shoulder-checks.",
  };
  return `<div class="itemcard">
    <header>${art(ARMOR_ICON[armor], "lg")}<h3>${esc(ARMOR_NAMES[armor].replace(/^Iron /, ""))}</h3></header>
    <div class="tags">${armor === "none" ? "" : tierLabel(tier)}<span>${armor === "none" ? "No" : d.weight.name} armor</span><span class="${proficient ? "good" : "bad"}">${proficient ? "Proficient" : "Not proficient (−20% stamina regen)"}</span></div>
    <p class="flavor">${desc[armor]}</p>
    <table>
      <tr><th>Speed</th><td>${Math.round(d.moveSpeedMul * 100)}%</td><th>Poise</th><td>${d.maxPoise}</td></tr>
      <tr><th>Reduction</th><td>${Math.round(d.damageReduction * 100)}%</td><th>Regen</th><td>${Math.round(d.staminaRegenMul * 100)}%</td></tr>
      <tr><th>Dodge</th><td colspan="3">${d.weight.dodge}, ${d.weight.dodgeDistance} m</td></tr>
    </table>
    ${tier > 0 ? `<p class="note">${TIERS[tier]}: +${Math.round(tier * TIER_ARMOR_DR_BONUS * 100)}% damage reduction.</p>` : ""}
    ${extra}
  </div>`;
}

/** One line glyph per item (see ui/icons.ts), shared by every list, slot and card. */
export const ITEM_ICON: Record<ItemId, string> = {
  boneBlade: icon("bone"),
  boneBow: icon("bow"),
  goblinClub: icon("club"),
  bossCleaver: icon("cleaver"),
  boneStaff: icon("skull"),
  dragonBite: icon("fang"),
  dragonBreath: icon("flame"),
  sword: icon("sword"),
  axe: icon("axe"),
  greataxe: icon("greataxe"),
  shield: icon("shield"),
  staff: icon("wand"),
  pistol: icon("pistol"),
  blunderbuss: icon("blunderbuss"),
  arquebus: icon("arquebus"),
  repeater: icon("repeater"),
  flamethrower: icon("flamethrower"),
  bomb: icon("bomb"),
  dagger: icon("dagger"),
  lute: icon("lute"),
};

export const ARMOR_ICON: Record<ArmorChoice, string> = {
  none: icon("briefs"),
  light: icon("shirt"),
  medium: icon("vest"),
  heavy: icon("cuirass"),
};

export const EMPTY_HAND = icon("hand");
