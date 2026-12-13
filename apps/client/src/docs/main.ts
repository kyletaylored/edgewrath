// The EdgeWrath field guide (/docs). Every number and list here is read from @edgewrath/content, the same
// tables the sim and server use, so the guide can't drift from the game. Prose with no other home lives in
// content/src/lore.ts. When you add, change or remove a class, item, ability, blessing or enemy, check the
// matching section renders it (CLAUDE.md, "Docs").
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/jetbrains-mono";
import "../style.css";
import "./docs.css";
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
  type ClassId,
  DICE,
  DODGE,
  ENEMIES,
  HOLD_THRESHOLD,
  HORDE,
  INSPIRATION,
  ITEMS,
  type ItemAction,
  type ItemDef,
  type ItemId,
  MATCH,
  MIN_RANGED_REACTION,
  MOVE,
  MYTHIC,
  PALADIN,
  POISE,
  PROFICIENCY_PENALTY,
  RAGE,
  ROGUE,
  SCHOOL_TUNING,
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
import { BUILD, versionLabel } from "../build.js";
import { type PromptAction, prompt } from "../input/prompts.js";
import { ARMOR_ICON, ITEM_ICON } from "../ui/flow/common.js";
import { BLESSING_ICON } from "../ui/Hud.js";
import { icon } from "../ui/icons.js";

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
const pct = (m: number) => `${Math.round((m - 1) * 100) >= 0 ? "+" : ""}${Math.round((m - 1) * 100)}%`;
const s = (n: number) => `${Math.round(n * 1000) / 1000} s`;
const deg = (r: number) => `${Math.round((r * 180) / Math.PI)}°`;

const CATEGORY_NAME: Record<ItemDef["category"], string> = {
  melee: "Melee weapons",
  shield: "Shields",
  focus: "Foci (spellcasting)",
  contraption: "Contraptions (guns)",
  instrument: "Instruments",
};

function action(a: ItemAction): string {
  switch (a.kind) {
    case "melee":
      return `Swing: ${a.damage} dmg, ${a.poise} poise, ${a.reach} m reach`;
    case "projectile":
      return a.aoe
        ? `Thrown bomb: ${a.damage} dmg and ${a.poise} poise to everyone within ${a.aoe} m of where it lands, up to ${a.range} m`
        : `Bolt: ${a.damage} dmg, ${a.poise} poise, ${a.speed} m/s, ${a.range} m`;
    case "beam":
      return `Beam: ${a.dps} dmg/s, ${a.poisePerSec} poise/s, up to ${a.maxChannel} s, ${a.range} m`;
    case "hitscan":
      return `Shot: ${a.damage} dmg, ${a.poise} poise, ${a.range} m`;
    case "fan":
      return `Fan the hammer: the whole magazine over ${a.duration} s, ${a.damage} dmg each, ±${deg(a.spread)}`;
    case "scatter":
      return `Blast: ${a.pellets} pellets × ${a.damage} dmg in a ${deg(a.spread)} cone, ${a.range} m`;
  }
}

function itemRow(id: ItemId): string {
  const it = ITEMS[id];
  const burn = it.burnOnHit
    ? `<p class="meta">Every hit sets the target burning: ${it.burnOnHit.damage} damage over ${it.burnOnHit.duration} s</p>`
    : "";
  const ammo = it.ammo
    ? `<p class="meta">${it.ammo.magazine}-round magazine · ${it.ammo.perRound} rounds per round · ${it.ammo.reload} s reload</p>`
    : "";
  return `<article class="card item" id="item-${id}">
    <header><span class="glyph">${ITEM_ICON[id]}</span><div><h4>${esc(it.name)}</h4>
      <p class="meta">${it.twoHanded ? "Two-handed" : "One-handed"}${it.blocksAsShield ? " · blocks as a shield" : ""}</p></div></header>
    <p class="flavor">${esc(it.flavor)}</p>
    <dl>
      <dt>Tap</dt><dd>${action(it.tap)} · ${s(it.tap.windup)} wind-up · ${it.tap.stamina} stamina</dd>
      <dt>Hold</dt><dd>${action(it.hold)} · ${s(it.hold.windup)} wind-up · ${it.hold.stamina} stamina</dd>
    </dl>${ammo}${burn}
  </article>`;
}

function classSection(id: ClassId): string {
  const c = CLASSES[id];
  const lore = CLASS_LORE[id];
  const tree = SKILL_TREES[id]
    .map(
      (b) =>
        `<div class="branch"><h5>${esc(b.name)}</h5><ol>${b.nodes
          .map(
            (n) =>
              `<li class="${n.keystone ? "keystone" : ""}"><b>${esc(n.name)}</b> <span>${esc(n.text)}</span> <small>Lv ${n.level}</small></li>`,
          )
          .join("")}</ol></div>`,
    )
    .join("");
  const sets = c.defaultSets
    .map(
      (set, i) =>
        `<li><b>Set ${i + 1}</b> ${set.map((it) => (it ? esc(ITEMS[it].name) : "Empty hand")).join(" + ")}</li>`,
    )
    .join("");
  const extra =
    id === "sorcerer"
      ? `<h5>Magic schools</h5><p>Chosen at character creation. Every school colors the Sorcerer's bolts and beams; each adds one rider to spell hits.</p><ul class="schools">${SPELL_SCHOOL_IDS.map(
          (sc) =>
            `<li><i class="dot" style="--c:${SPELL_SCHOOLS[sc].color}"></i><b>${SPELL_SCHOOLS[sc].name}</b> ${esc(SPELL_SCHOOLS[sc].text)}</li>`,
        ).join(
          "",
        )}</ul><h5>Metamagic</h5><p>Cycle with the ability button; applies to the next staff spell. Quicken (${SORCERY.cost.quicken} SP) halves the wind-up, Twin (${SORCERY.cost.twin} SP) fires two bolts or a doubled beam, Empower (${SORCERY.cost.empower} SP) adds ${pct(SORCERY.empowerDamageMul)} damage.</p>`
      : "";
  return `<section class="class" id="class-${id}">
    <header><span class="mono cls ${id}">${c.name[0]}</span><div><h3>${c.name}</h3><p class="tagline">${esc(c.tagline)}</p></div></header>
    <p>${esc(lore.description)}</p>
    <div class="facts">
      <div><small>Health</small><b>${c.maxHp}</b></div>
      <div><small>Armor</small><b>${c.proficientArmor.map((a) => ARMOR_NAMES[a]).join(", ")}</b></div>
      <div><small>Trained with</small><b>${c.proficientCategories.map((k) => CATEGORY_NAME[k].replace(/ \(.*\)/, "")).join(", ")}</b></div>
      <div><small>Starting armor</small><b>${ARMOR_NAMES[c.defaultArmor]}</b></div>
    </div>
    <h4>${esc(lore.resource.name)}</h4>
    <p>${esc(lore.resource.text)}</p>
    <ul>${lore.playstyle.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>
    ${extra}
    <h4>Starting quick-swap sets</h4><ul class="sets">${sets}</ul>
    <h4>Skill tree</h4><p class="meta">One point per level (cap 20). Each branch ends in a keystone.</p>
    <div class="tree">${tree}</div>
  </section>`;
}

function controlsTable(): string {
  const rows: [PromptAction | "mute" | "help", string][] = [
    ["move", "Move (camera-relative)"],
    ["camera", "Turn the camera; your fighter faces where it points, so moving sideways strafes"],
    ["left", "Left-hand item: tap for the light action, hold for the heavy one"],
    ["right", "Right-hand item: tap or hold"],
    ["block", `Block; the first ${s(BLOCK.parryWindow)} is a parry`],
    ["dodge", "Dodge (roll, sidestep or shoulder check, by armor)"],
    ["ability", "Class ability"],
    ["lock", "Lock on to the nearest foe"],
    ["swap", "Swap quick-swap set"],
    ["taunt", "Taunt"],
    ["pause", "Pause"],
    ["mute", "Mute (M)"],
    ["help", "Show or hide the controls list in a match (H)"],
  ];
  const k = (d: "kbm" | "xbox" | "playstation", a: PromptAction | "mute" | "help") =>
    a === "mute" ? (d === "kbm" ? "M" : "") : a === "help" ? (d === "kbm" ? "H" : "") : prompt(d, a);
  return `<table class="controls"><thead><tr><th>Action</th><th>Mouse and keyboard</th><th>Xbox</th><th>PlayStation</th></tr></thead><tbody>${rows
    .map(
      ([a, t]) =>
        `<tr><td>${t}</td><td><kbd>${k("kbm", a)}</kbd></td><td>${k("xbox", a) ? `<kbd>${k("xbox", a)}</kbd>` : ""}</td><td>${k("playstation", a) ? `<kbd>${k("playstation", a)}</kbd>` : ""}</td></tr>`,
    )
    .join("")}</tbody></table>`;
}

function render(): string {
  const playerItems = (Object.keys(ITEMS) as ItemId[]).filter((id) => !ITEMS[id].enemyOnly);
  const byCat = (Object.keys(CATEGORY_NAME) as ItemDef["category"][])
    .map((cat) => {
      const ids = playerItems.filter((id) => ITEMS[id].category === cat);
      return ids.length ? `<h3>${CATEGORY_NAME[cat]}</h3><div class="grid">${ids.map(itemRow).join("")}</div>` : "";
    })
    .join("");
  const armor = ARMOR_CHOICES.map((a) => {
    const w = a === "none" ? null : ARMOR_WEIGHTS[a];
    return `<article class="card"><header><span class="glyph">${ARMOR_ICON[a]}</span><h4>${ARMOR_NAMES[a]}</h4></header>${
      w
        ? `<dl><dt>Speed</dt><dd>${pct(w.moveSpeedMul)}</dd><dt>Stamina regen</dt><dd>${pct(w.staminaRegenMul)}</dd><dt>Poise</dt><dd>${w.poise}</dd><dt>Damage reduction</dt><dd>${Math.round(w.damageReduction * 100)}%</dd><dt>Dodge</dt><dd>${w.dodge}, ${w.dodgeDistance} m in ${s(w.dodgeDuration)}</dd></dl>`
        : `<p>No armor at all. Fastest, frailest; Barbarians get unarmored defense.</p>`
    }</article>`;
  }).join("");
  const traits = TRAIT_IDS.map(
    (t) =>
      `<article class="card"><h4>${TRAITS[t].name}</h4><p class="good">${esc(TRAITS[t].perk)}</p><p class="bad">${esc(TRAITS[t].flaw)}</p></article>`,
  ).join("");
  const blessings = Object.values(BLESSINGS)
    .map(
      (b) =>
        `<article class="card blessing"><header><span class="glyph gold">${icon(BLESSING_ICON[b.id] ?? "star")}</span><h4>${b.name}</h4></header><p>${esc(b.text)}</p>${b.repeatable ? `<p class="meta">Can be picked again</p>` : ""}</article>`,
    )
    .join("");
  const enemies = Object.values(ENEMIES)
    .map((e) => {
      const drops = BOSS_DROPS[e.id];
      const weapons = e.items.filter(Boolean).map((i) => ITEMS[i as ItemId].name);
      return `<tr><td><b>${e.name}</b>${e.boss ? ' <span class="tag">Boss</span>' : ""}<br /><small>${esc(e.flavor)}</small></td><td>${e.hp}</td><td>${e.poise}</td><td>${pct(e.speed)}</td><td>${esc(weapons.join(", "))}</td><td>${drops ? [drops.gems ? `${drops.gems} gem${drops.gems > 1 ? "s" : ""}` : "", drops.dragonscale ? `${drops.dragonscale} Dragonscale` : ""].filter(Boolean).join(", ") : ""}</td></tr>`;
    })
    .join("");
  const nav = [
    ["world", "The world"],
    ["rules", "How a fight works"],
    ["controls", "Controls"],
    ["classes", "Classes"],
    ["items", "Items"],
    ["armor", "Armor"],
    ["traits", "Traits"],
    ["horde", "Horde and blessings"],
    ["gear", "Gear tiers and the shop"],
  ];
  return `
  <aside class="side">
    <a class="logo" href="/"><span>Edge</span>Wrath</a>
    <p class="meta">Field guide · ${versionLabel()} · ${BUILD.sha}</p>
    <nav>${nav.map(([id, t]) => `<a href="#${id}">${t}</a>`).join("")}</nav>
    <nav class="classes">${CLASS_IDS.map((c) => `<a href="#class-${c}">${CLASSES[c].name}</a>`).join("")}</nav>
    <a class="play" href="/">Play</a>
    <p class="meta llms"><a href="/llms.txt">llms.txt</a> · <a href="/llms-full.txt">llms-full.txt</a> · <a href="https://github.com/kyletaylored/edgewrath/issues/new?template=bug_report.yml">Report a bug</a></p>
  </aside>
  <main>
    <section id="world">
      <p class="kicker">Field guide</p>
      <h1>${WORLD.title}</h1>
      ${WORLD.intro.map((p) => `<p class="lead">${esc(p)}</p>`).join("")}
      <div class="grid two">${WORLD.sections.map((x) => `<article class="card"><h4>${x.title}</h4><p>${esc(x.text)}</p></article>`).join("")}</div>
    </section>

    <section id="rules">
      <h2>How a fight works</h2>
      <ul class="rules">
        <li><b>Rounds.</b> Duels are best of ${MATCH.roundsToWin * 2 - 1}: first to ${MATCH.roundsToWin} rounds, ${MATCH.roundTime} s each. HP, stamina, poise, ammo and class resources reset every round.</li>
        <li><b>Hands.</b> Each hand holds one item and any item fits either hand; two-handed items fill both. Tap a hand for its light action; hold past ${s(HOLD_THRESHOLD)} for the heavy one.</li>
        <li><b>Stamina.</b> ${STAMINA.max} max, regenerating ${STAMINA.regenPerSec}/s after ${s(STAMINA.regenDelay)}. Attacks, blocks and dodges spend it.</li>
        <li><b>Blocking and parrying.</b> Weapons block ${Math.round(BLOCK.weapon.reduction * 100)}% of a hit, shields ${Math.round(BLOCK.shield.reduction * 100)}%. A block raised within ${s(BLOCK.parryWindow)} of the hit is a parry: no damage, and melee attackers stagger for ${s(BLOCK.parryStagger)}. Every ranged attack gives at least ${s(MIN_RANGED_REACTION)} from wind-up to impact at mid range, so it can be parried too.</li>
        <li><b>Poise.</b> Hits wear poise down; at zero you stagger for ${s(POISE.staggerDuration)}. Heavier armor means more poise.</li>
        <li><b>Dodging.</b> Costs ${STAMINA.costDodge} stamina with ${s(DODGE.iframes)} of invulnerability. Light armor rolls, medium sidesteps, heavy shoulder-checks.</li>
        <li><b>The dice.</b> Every hit rolls a d20. A natural 20 (${Math.round(DICE.critChance * 100)}%) is a critical hit for ×${DICE.critMultiplier} damage. A natural 1 is a fumble: cosmetic only.</li>
        <li><b>Proficiency.</b> Classes are trained with some item categories. Untrained items deal ${pct(PROFICIENCY_PENALTY.damageMul)} damage and cost ${pct(PROFICIENCY_PENALTY.staminaMul)} stamina. Contraptions are classless: no bonus, no penalty.</li>
        <li><b>Movement.</b> ${MOVE.baseSpeed} m/s, ${MOVE.lockedStrafeSpeed} m/s while locked on, slower while attacking or blocking. Your fighter faces the camera, so the crosshair shows where ranged attacks go.</li>
      </ul>
    </section>

    <section id="controls"><h2>Controls</h2>${controlsTable()}</section>

    <section id="classes"><h2>Classes</h2>
      <p>Five classes, each with its own resource. Class numbers: Barbarian Rage lasts ${RAGE.duration} s; Bard Inspiration (max ${INSPIRATION.max}) builds on the ${INSPIRATION.bpm} BPM beat; Paladins carry ${PALADIN.smiteCharges} Smite charges; the Rogue's smoke bomb recharges in ${ROGUE.smokeCooldown} s.</p>
      ${CLASS_IDS.map(classSection).join("")}
    </section>

    <section id="items"><h2>Items</h2>
      <p>Every item has a tap and a hold action. Metal tiers add ${Math.round(TIER_DAMAGE_BONUS * 100)}% damage each. Frost chill lasts ${s(SCHOOL_TUNING.frostChill.duration)}.</p>
      ${byCat}
    </section>

    <section id="armor"><h2>Armor</h2><div class="grid">${armor}</div>
      <p class="meta">Mythic armor (${MYTHIC.dragonscale.name}) is forged, never sold: ${esc(MYTHIC.dragonscale.setBonusText)}. It halves the weight class's speed and stamina penalties.</p>
    </section>

    <section id="traits"><h2>Traits</h2><p>Pick one at character creation. Every trait has a perk and a flaw, and it's permanent.</p><div class="grid">${traits}</div></section>

    <section id="horde"><h2>Horde and blessings</h2>
      <p>Survive waves of the cellar's residents. Bosses arrive on milestone waves. Clearing a wave restores ${Math.round(HORDE.waveHealPct * 100)}% of max HP (up to max HP), while stamina, poise and ammo refill in full. After each wave, pick one of three blessings within ${HORDE.blessingTimeout} s (or one is picked for you). Blessings last for the run.</p>
      <h3>Blessings</h3><div class="grid">${blessings}</div>
      <h3>Enemies</h3>
      <table class="enemies"><thead><tr><th>Enemy</th><th>HP</th><th>Poise</th><th>Speed</th><th>Weapons</th><th>Boss drop</th></tr></thead><tbody>${enemies}</tbody></table>
    </section>

    <section id="gear"><h2>Gear tiers and the shop</h2>
      <p>Tiers: ${TIERS.join(" → ")}. Weapon prices by tier: ${WEAPON_PRICES.map((p, i) => `${TIERS[i]} ${p} gold`).join(", ")}. The shop sells Iron and Steel every day plus four rotating rare pieces; mythic gear is forged at the blacksmith from boss drops.</p>
    </section>
    <footer class="meta">Built ${new Date(BUILD.time).toUTCString()}. Numbers are read from the game's own data tables.</footer>
  </main>`;
}

const root = document.getElementById("docs");
if (root) root.innerHTML = render();
