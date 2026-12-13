// Plain-markdown versions of the field guide for LLMs: /llms.txt (an index, per llmstxt.org) and /llms-full.txt
// (the whole guide). Generated at build time from @edgewrath/content, like the HTML guide, so they never drift.
// Also the context the GitHub issue-triage bot reads.
import {
  ARMOR_CHOICES,
  ARMOR_NAMES,
  ARMOR_WEIGHTS,
  BLESSINGS,
  BLOCK,
  BOSS_DROPS,
  CLASS_IDS,
  CLASS_LORE,
  CLASSES,
  DICE,
  DODGE,
  ENEMIES,
  HOLD_THRESHOLD,
  HORDE,
  ITEMS,
  type ItemAction,
  type ItemDef,
  type ItemId,
  MATCH,
  MIN_RANGED_REACTION,
  MOVE,
  MYTHIC,
  PROFICIENCY_PENALTY,
  SKILL_TREES,
  SORCERY,
  SPELL_SCHOOL_IDS,
  SPELL_SCHOOLS,
  STAMINA,
  TIER_DAMAGE_BONUS,
  TIERS,
  TRAIT_IDS,
  TRAITS,
  WEAPON_PRICES,
  WORLD,
} from "@edgewrath/content";

const s = (n: number) => `${Math.round(n * 1000) / 1000} s`;
const pct = (m: number) => `${m >= 1 ? "+" : ""}${Math.round((m - 1) * 100)}%`;
const deg = (r: number) => `${Math.round((r * 180) / Math.PI)}°`;

const CATEGORY: Record<ItemDef["category"], string> = {
  melee: "Melee weapons",
  shield: "Shields",
  focus: "Foci (spellcasting)",
  contraption: "Contraptions (guns and bombs)",
  instrument: "Instruments",
};

function action(a: ItemAction): string {
  switch (a.kind) {
    case "melee":
      return `swing, ${a.damage} damage, ${a.poise} poise, ${a.reach} m reach`;
    case "projectile":
      return a.aoe
        ? `thrown bomb, ${a.damage} damage to everyone within ${a.aoe} m of where it lands, up to ${a.range} m`
        : `bolt, ${a.damage} damage, ${a.speed} m/s, ${a.range} m`;
    case "beam":
      return `beam, ${a.dps} damage/s for up to ${a.maxChannel} s, ${a.range} m`;
    case "hitscan":
      return `shot, ${a.damage} damage, ${a.range} m`;
    case "fan":
      return `fan the hammer, the whole magazine over ${a.duration} s, ${a.damage} damage each, ±${deg(a.spread)}`;
    case "scatter":
      return `blast, ${a.pellets} pellets × ${a.damage} damage in a ${deg(a.spread)} cone, ${a.range} m`;
  }
}

function item(id: ItemId): string {
  const it = ITEMS[id];
  const lines = [
    `### ${it.name} (\`${id}\`)`,
    "",
    it.flavor,
    "",
    `- ${it.twoHanded ? "Two-handed" : "One-handed"}${it.blocksAsShield ? ", blocks as a shield" : ""}`,
    `- Tap: ${action(it.tap)}; ${s(it.tap.windup)} wind-up; ${it.tap.stamina} stamina`,
    `- Hold: ${action(it.hold)}; ${s(it.hold.windup)} wind-up; ${it.hold.stamina} stamina`,
  ];
  if (it.ammo) {
    lines.push(
      `- Ammo: ${it.ammo.magazine}-round magazine, ${it.ammo.perRound} rounds per round, ${it.ammo.reload} s reload`,
    );
  }
  if (it.burnOnHit) lines.push(`- Every hit burns for ${it.burnOnHit.damage} damage over ${it.burnOnHit.duration} s`);
  return lines.join("\n");
}

function cls(id: (typeof CLASS_IDS)[number]): string {
  const c = CLASSES[id];
  const lore = CLASS_LORE[id];
  const out = [
    `### ${c.name}`,
    "",
    `*${c.tagline}*`,
    "",
    lore.description,
    "",
    `- Health: ${c.maxHp}`,
    `- Armor proficiency: ${c.proficientArmor.map((a) => ARMOR_NAMES[a]).join(", ")}`,
    `- Trained with: ${c.proficientCategories.map((k) => CATEGORY[k]).join(", ")}`,
    `- ${lore.resource.name}: ${lore.resource.text}`,
    ...lore.playstyle.map((p) => `- ${p}`),
    `- Starting sets: ${c.defaultSets.map((set, i) => `${i + 1}) ${set.map((it) => (it ? ITEMS[it].name : "empty hand")).join(" + ")}`).join("; ")}`,
  ];
  if (id === "sorcerer") {
    out.push(
      "",
      "Magic schools (chosen at character creation):",
      ...SPELL_SCHOOL_IDS.map((sc) => `- ${SPELL_SCHOOLS[sc].name}: ${SPELL_SCHOOLS[sc].text}`),
      `- Metamagic: Quicken (${SORCERY.cost.quicken} SP) halves the wind-up; Twin (${SORCERY.cost.twin} SP) fires two bolts or a doubled beam; Empower (${SORCERY.cost.empower} SP) adds ${pct(SORCERY.empowerDamageMul)} damage.`,
    );
  }
  out.push("", "Skill tree (one point per level, cap 20; each branch ends in a keystone):");
  for (const b of SKILL_TREES[id]) {
    out.push(`- ${b.name}: ${b.nodes.map((n) => `${n.name} (${n.text}${n.keystone ? ", keystone" : ""})`).join("; ")}`);
  }
  return out.join("\n");
}

export function llmsFull(version: string): string {
  const playerItems = (Object.keys(ITEMS) as ItemId[]).filter((id) => !ITEMS[id].enemyOnly);
  const parts = [
    `# EdgeWrath field guide (${version})`,
    "",
    "> EdgeWrath is a tongue-in-cheek browser 1v1 fighting game: tabletop-style classes, a d20 on every hit, any item in either hand (including gnomish guns), PvP duels and PvE horde waves, played with mouse and keyboard or a gamepad.",
    "",
    `## ${WORLD.title}`,
    "",
    ...WORLD.intro.flatMap((p) => [p, ""]),
    ...WORLD.sections.map((x) => `- **${x.title}.** ${x.text}`),
    "",
    "## How a fight works",
    "",
    `- Duels are first to ${MATCH.roundsToWin} rounds, ${MATCH.roundTime} s each. HP, stamina, poise, ammo and class resources reset every round.`,
    `- Each hand holds one item; any item fits either hand; two-handed items fill both. Tap a hand for the light action, hold past ${s(HOLD_THRESHOLD)} for the heavy one.`,
    `- Stamina: ${STAMINA.max} max, regenerating ${STAMINA.regenPerSec}/s after ${s(STAMINA.regenDelay)}.`,
    `- Blocking: weapons block ${Math.round(BLOCK.weapon.reduction * 100)}%, shields ${Math.round(BLOCK.shield.reduction * 100)}%. A block raised within ${s(BLOCK.parryWindow)} of the hit is a parry. Every ranged attack takes at least ${s(MIN_RANGED_REACTION)} from wind-up to impact at mid range.`,
    `- Dodging costs ${STAMINA.costDodge} stamina with ${s(DODGE.iframes)} of invulnerability: light armor rolls, medium sidesteps, heavy shoulder-checks.`,
    `- Every hit rolls a d20: a natural 20 (${Math.round(DICE.critChance * 100)}%) crits for ×${DICE.critMultiplier}; a natural 1 is a cosmetic fumble.`,
    `- Untrained items deal ${pct(PROFICIENCY_PENALTY.damageMul)} damage and cost ${pct(PROFICIENCY_PENALTY.staminaMul)} stamina. Contraptions are classless.`,
    `- Movement: ${MOVE.baseSpeed} m/s (${MOVE.lockedStrafeSpeed} m/s locked on). The fighter faces where the camera points; a crosshair shows where ranged attacks go.`,
    "",
    "## Controls",
    "",
    "- Mouse and keyboard: WASD move, mouse camera, left/right mouse buttons use the left/right hand (tap or hold), Q block, Space dodge, E class ability, Tab or middle mouse lock-on, 1–4 swap sets, T taunt, Esc pause, M mute, H show or hide the controls list.",
    "- Xbox: left stick move, right stick camera, LT/RT hands, LB block, B dodge, RB ability, R3 lock-on, D-pad sets, Y taunt, Menu pause.",
    "- PlayStation: the same layout with L2/R2, L1, ○, R1, R3, D-pad, △ and Options.",
    "",
    "## Classes",
    "",
    ...CLASS_IDS.map(cls).flatMap((x) => [x, ""]),
    "## Items",
    "",
    `Metal tiers add ${Math.round(TIER_DAMAGE_BONUS * 100)}% damage each.`,
    "",
  ];
  for (const cat of Object.keys(CATEGORY) as ItemDef["category"][]) {
    const ids = playerItems.filter((id) => ITEMS[id].category === cat);
    if (ids.length) parts.push(`## ${CATEGORY[cat]}`, "", ...ids.map(item).flatMap((x) => [x, ""]));
  }
  parts.push("## Armor", "");
  for (const a of ARMOR_CHOICES) {
    const w = a === "none" ? null : ARMOR_WEIGHTS[a];
    parts.push(
      w
        ? `- ${ARMOR_NAMES[a]}: speed ${pct(w.moveSpeedMul)}, stamina regen ${pct(w.staminaRegenMul)}, poise ${w.poise}, damage reduction ${Math.round(w.damageReduction * 100)}%, dodge ${w.dodge}`
        : `- ${ARMOR_NAMES[a]}: no armor; Barbarians get unarmored defense`,
    );
  }
  parts.push(`- Mythic (${MYTHIC.dragonscale.name}): forged from boss drops. ${MYTHIC.dragonscale.setBonusText}.`, "");
  parts.push(
    "## Traits",
    "",
    ...TRAIT_IDS.map((t) => `- ${TRAITS[t].name}: ${TRAITS[t].perk} Flaw: ${TRAITS[t].flaw}`),
    "",
  );
  parts.push(
    "## Horde mode and blessings",
    "",
    `Survive waves; bosses arrive on milestone waves. Clearing a wave restores ${Math.round(HORDE.waveHealPct * 100)}% of max HP (up to max HP); stamina, poise and ammo refill in full. After each wave pick one of three blessings within ${HORDE.blessingTimeout} s; they last for the run.`,
    "",
    ...Object.values(BLESSINGS).map((b) => `- ${b.name}: ${b.text}${b.repeatable ? " (can be picked again)" : ""}`),
    "",
    "Enemies:",
    "",
    ...Object.values(ENEMIES).map((e) => {
      const d = BOSS_DROPS[e.id];
      const drop = d
        ? ` Drops: ${[d.gems ? `${d.gems} gems` : "", d.dragonscale ? `${d.dragonscale} Dragonscale` : ""].filter(Boolean).join(", ")}.`
        : "";
      return `- ${e.name}${e.boss ? " (boss)" : ""}: ${e.hp} HP. ${e.flavor}${drop}`;
    }),
    "",
    "## Gear tiers and the shop",
    "",
    `Tiers: ${TIERS.join(" → ")}. Weapon prices: ${WEAPON_PRICES.map((p, i) => `${TIERS[i]} ${p} gold`).join(", ")}. The shop sells Iron and Steel daily plus four rotating rare pieces; mythic gear comes from the blacksmith.`,
    "",
  );
  return parts.join("\n");
}

export function llmsIndex(version: string, origin = ""): string {
  return [
    "# EdgeWrath",
    "",
    "> A tongue-in-cheek browser 1v1 fighting game with tabletop-style classes, a d20 on every hit, gnomish guns, PvP duels and PvE horde waves.",
    "",
    `Field guide version ${version}. Every number in these files is generated from the game's own data tables.`,
    "",
    "## Docs",
    "",
    `- [Full field guide (markdown)](${origin}/llms-full.txt): world, rules, controls, classes and skill trees, items, armor, traits, blessings, enemies, shop`,
    `- [Field guide (HTML)](${origin}/docs/): the same guide for people`,
    "",
    "## Optional",
    "",
    "- [Play](/): the game itself",
    "- [Report a bug](https://github.com/kyletaylored/edgewrath/issues/new?template=bug_report.yml): GitHub issue form. In the game, Report a problem (main and pause menus) files the issue itself, labelled from: player, from: dev or from: admin, with an optional screenshot and log",
    "",
  ].join("\n");
}
