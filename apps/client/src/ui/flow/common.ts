import {
  ARMOR_NAMES,
  ARMOR_WEIGHTS,
  type ArmorChoice,
  CLASSES,
  type ClassId,
  ITEMS,
  type ItemAction,
  type ItemDef,
  PROFICIENCY_PENALTY,
  STAMINA,
  UNARMORED_BARBARIAN_REDUCTION,
} from "@edgewrath/content";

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

export function armorStats(cls: ClassId, armor: ArmorChoice) {
  const w = armor === "none" ? ARMOR_WEIGHTS.light : ARMOR_WEIGHTS[armor];
  const proficient = CLASSES[cls].proficientArmor.includes(armor);
  const dr = armor === "none" ? (cls === "barbarian" ? UNARMORED_BARBARIAN_REDUCTION : 0) : w.damageReduction;
  return {
    name: ARMOR_NAMES[armor],
    weight: armor === "none" ? "None" : w.name,
    speed: w.moveSpeedMul,
    regen: w.staminaRegenMul * (proficient ? 1 : 0.8),
    poise: w.poise,
    dr,
    dodge: w.dodge,
    dodgeDistance: w.dodgeDistance,
    proficient,
  };
}

/** Base stats panel for a class wearing a given armor. */
export function baseStatsHtml(cls: ClassId, armor: ArmorChoice): string {
  const c = CLASSES[cls];
  const a = armorStats(cls, armor);
  return [
    statBar("Health", c.maxHp, 130, `${c.maxHp}`),
    statBar("Stamina", STAMINA.max, 120, `${STAMINA.max} · ${Math.round(STAMINA.regenPerSec * a.regen)}/s`),
    statBar("Poise", a.poise, 80, `${a.poise}`),
    statBar("Speed", a.speed * 5, 5.2, `${(a.speed * 5).toFixed(1)} m/s`),
    statBar("Armor", a.dr * 100, 40, `${Math.round(a.dr * 100)}%`),
    `<div class="statrow"><span>Dodge</span><b class="wide">${a.dodge} · ${a.dodgeDistance} m</b></div>`,
  ].join("");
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
      return `<tr><th>${label}</th><td>Bolt ${d(a.damage)} dmg · ${a.speed} m/s</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "beam":
      return `<tr><th>${label}</th><td>Beam ${d(a.dps)} dmg/s · up to ${a.maxChannel} s</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "hitscan":
      return `<tr><th>${label}</th><td>Shot ${d(a.damage)} dmg · ${a.range} m</td><td>${ms(a.windup)} wind-up</td></tr>`;
    case "fan":
      return `<tr><th>${label}</th><td>Fan the hammer: whole mag in ${a.duration} s</td><td>${d(a.damage)} per shot</td></tr>`;
  }
}

const CATEGORY_LABEL = { melee: "Melee weapon", shield: "Shield", focus: "Focus", contraption: "Contraption" };

export function itemCardHtml(id: keyof typeof ITEMS, cls: ClassId): string {
  const it = ITEMS[id];
  const prof = itemProficient(cls, it);
  const mul = prof ? 1 : PROFICIENCY_PENALTY.damageMul;
  const tag =
    it.category === "contraption" ? "Classless" : prof ? "Proficient" : "Not proficient (−25% dmg, +20% stamina)";
  return `<div class="itemcard">
    <h3>${esc(it.name)}</h3>
    <div class="tags"><span>${CATEGORY_LABEL[it.category]}</span><span>${it.twoHanded ? "Two-handed" : "One-handed"}</span>
      <span class="${prof ? "good" : "bad"}">${tag}</span></div>
    <p class="flavor">${esc(it.flavor)}</p>
    <table>${actionLine("Tap", it.tap, mul)}${actionLine("Hold", it.hold, mul)}</table>
    ${it.ammo ? `<p class="note">${it.ammo.magazine}-round magazine · ${it.ammo.perRound} rounds per round · ${it.ammo.reload} s reload</p>` : ""}
    ${it.blocksAsShield ? `<p class="note">Blocks 90% of damage (weapons block 60%).</p>` : ""}
  </div>`;
}

export function armorCardHtml(armor: ArmorChoice, cls: ClassId): string {
  const a = armorStats(cls, armor);
  const desc: Record<ArmorChoice, string> = {
    none: "Nothing but confidence. Barbarians get unarmored defense; everyone else gets a draft.",
    light: "Comfortable, breathable, deeply unfashionable. Rolls are long and stamina flows freely.",
    medium: "Knitted by a grandmother who believes in you. Balanced poise and a crisp sidestep.",
    heavy: "Clanks loudly. Shrugs off hits and turns dodges into shoulder-checks.",
  };
  return `<div class="itemcard">
    <h3>${esc(a.name)}</h3>
    <div class="tags"><span>${a.weight} armor</span><span class="${a.proficient ? "good" : "bad"}">${a.proficient ? "Proficient" : "Not proficient (−20% stamina regen)"}</span></div>
    <p class="flavor">${desc[armor]}</p>
    <table>
      <tr><th>Speed</th><td>${Math.round(a.speed * 100)}%</td><th>Poise</th><td>${a.poise}</td></tr>
      <tr><th>Reduction</th><td>${Math.round(a.dr * 100)}%</td><th>Regen</th><td>${Math.round(a.regen * 100)}%</td></tr>
      <tr><th>Dodge</th><td colspan="3">${a.dodge}, ${a.dodgeDistance} m</td></tr>
    </table>
  </div>`;
}

/** Small inline glyphs per item so slots read at a glance (no third-party icon art). */
export const ITEM_ICON: Record<keyof typeof ITEMS, string> = {
  sword: "🗡️",
  axe: "🪓",
  greataxe: "⚒️",
  shield: "🛡️",
  staff: "🪄",
  pistol: "🔫",
};

export const ARMOR_ICON: Record<ArmorChoice, string> = { none: "🩲", light: "👖", medium: "🧶", heavy: "🥫" };
