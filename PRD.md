# PRD: EdgeWrath

## 1. Summary

**EdgeWrath** is an online, browser-based, third-person 1v1 fighting game with progression. Players create characters from tabletop-RPG-style classes, fight in PvP duels and PvE horde waves, earn gold and materials, and spend them on equipment and skill-tree upgrades. Each hand holds one item, and any item can go in either hand, including modern "Contraptions" like a handgun. The tone is tongue-in-cheek. It must play equally well with mouse/keyboard and a gamepad.

## 2. Locked decisions

| Area | Decision |
|---|---|
| Camera | Third-person with lock-on. No first-person. |
| Modes | 1v1 PvP (casual, later ranked) and a PvE horde wave mode (solo first) |
| Online | Required. Server-authoritative for all combat and all rewards. |
| Characters | Multiple per account, 5 slots |
| Tone | Tongue-in-cheek and comedic |
| Client | Babylon.js + TypeScript + Vite |
| Simulation | Shared, pure-TypeScript combat simulation used by both client and server |
| Realtime server | Cloudflare Durable Objects using PartyServer, with PartySocket on the client |
| API | Cloudflare Workers |
| Database | Cloudflare D1 |
| Assets | Cloudflare R2 behind a custom domain. Client build served by Workers Static Assets. |
| Art | Open-source low-poly packs only (CC0 preferred) |
| Not used | Postgres, Colyseus, Godot. Fly.io is a fallback only (see §8.4). |

## 3. Game design

### 3.1 Combat core
- **Hands:** each hand has one slot. Left input uses the left-hand item, right input uses the right-hand item. Two-handed items fill both slots.
- **Tap and hold:** every item has a tap action (light attack) and a hold action (heavy or charged version).
- **Defense:** block (with a timed parry at the start of the block), dodge, and lock-on.
- **Stamina:** attacks, blocks and dodges cost stamina. It regenerates after a short delay.
- **Poise:** each hit reduces poise, and the character is staggered when it hits zero. Heavier armor gives more poise.
- **Telegraphs:** attacks have clear wind-ups so combat stays readable and tolerates network latency.
- **Dice crits:**
  - A d20 visual appears on each hit.
  - A **Nat 20** is a critical hit, decided on the server.
  - A **Nat 1** is a cosmetic fumble animation only, with no gameplay penalty in any mode.
- **Hit detection:** simple shapes only, with no physics engine. Weapon sweeps are checked against body capsules during each attack's active frames. Arenas are flat with wall bounds.

### 3.2 Controls

| Action | Mouse/Keyboard | Gamepad (standard mapping) |
|---|---|---|
| Move | WASD | Left stick |
| Camera | Mouse | Right stick |
| Left-hand item (tap/hold) | LMB | LT |
| Right-hand item (tap/hold) | RMB | RT |
| Block / parry | Q | LB |
| Class ability | E | RB |
| Dodge | Space | B / Circle |
| Lock-on toggle / switch target | Tab / MMB | R3 |
| Item swap | 1–4 | D-pad |

- Implement a single action-based input layer that both devices map onto.
- Button prompts in the UI switch automatically to match the last device used.
- Input must be injectable, so tests and bots can drive the game.

### 3.3 Classes

| Class | Resource | Identity | Proficient armor | Milestone |
|---|---|---|---|---|
| Barbarian | **Rage**: builds when dealing or taking damage. When full: more damage, damage reduction, and no blocking. | Aggressive brawler with comeback potential | Light or none (gets unarmored defense) | M1 |
| Sorcerer | **Sorcery points**, spent on metamagic: Twin, Quicken, Empower | Ranged kiter, weak up close | Light | M1 |
| Bard | **Inspiration**, built by landing hits on the music's beat. Spent on buffs and on debuffs such as a mockery that interrupts. | Control and tricks, high skill ceiling | Light | M5 |
| Paladin | **Smite charges** for burst damage on hit, plus a self-heal and an aura | Tank that punishes mistakes | Heavy | M5 |
| Rogue | **Sneak attack**: bonus damage after a dodge, after a parry, or when hitting from behind. Also has smoke and poison. | Counter-puncher with high mobility | Light | M5 |

- **Proficiency:** any class can equip any item. Items outside the class's proficiency take an effectiveness penalty.
- **Skill trees:** each class has 3 branches of 8–10 nodes, with 1–2 keystone nodes per branch that change how the class plays. One skill point per level, level cap 20. Respec costs gold.
- **Example keystones (Barbarian):**
  - Berserker: rage never runs out but drains health.
  - Juggernaut: rage grants poise instead of damage.
  - Totem: rage pulses an area-of-effect shockwave.

### 3.4 Equipment

**Armor** is built from three independent layers.

1. **Weight** sets the movement profile. Starting values (all tunable):

| Weight | Move speed | Stamina regen | Poise | Damage reduction | Dodge type |
|---|---|---|---|---|---|
| Light | 1.00× | 1.20× | Low | 10% | Roll |
| Medium | 0.90× | 1.00× | Medium | 20% | Sidestep |
| Heavy | 0.80× | 0.85× | High | 35% | Shoulder-check |

2. **Metal tier** sets base protection. Tiers in order: Hide/Iron → Steel → Silversteel → Starmetal.
3. **Gem sockets** add modifiers. Examples: Ruby gives fire resistance, Sapphire gives stamina regen, Onyx gives lifesteal on a successful parry.

**Mythic materials** (e.g. Dragonscale) also apply to armor:
- They drop only from horde bosses and are crafted into gear at the blacksmith.
- They grant set bonuses and reduce the penalties of their weight class.
- They exist for every weight, so Dragonscale light armor is valid.

**Visuals:** tiers and materials are shown with **material and shader swaps on shared meshes**, not unique models.

**Hand items:**
- **Types:** one-handed weapons, two-handed weapons, shields, staffs and foci, instruments, and **Contraptions** (modern items).
- **Contraption rule:** high damage and no class-resource cost, but ammo is limited per round, reloads are long, and they get no class synergies.
- **MVP item set (M1):** sword, axe, greataxe (two-handed), shield, staff (tap fires a bolt, hold fires a beam), pistol (Contraption: tap fires, hold fans the hammer).

### 3.5 Progression and economy

**Account-wide (shared by all characters):**
- Gold
- Materials
- Item stash

**Per character:**
- Class
- Level and XP
- Skill tree allocation
- Equipped loadout

**Rewards:**
- Fight rewards are granted **only by the server** when a match or run ends.
- **PvP:** a win pays gold and XP; a loss pays reduced gold and XP. Bonuses for parries and flawless rounds.
- **Horde:** gold, XP and materials scale with the wave reached, so a failed run still pays.

**Spending:**
- **Shop:** a fixed core stock plus rotating rare items. Items sell back for 50% of their price.
- **Blacksmith:** crafts mythic gear from materials plus gold.

### 3.6 Modes

**1v1 PvP**
- **Casual:** gear counts fully. Matchmaking uses Gear Score and region.
- **Ranked (M5):**
  - Item stats are clamped to a normalized level.
  - Every player gets the same skill budget: 20 points, spent on any nodes they have unlocked.
  - Progression adds options, not power.
  - Rating is per account, with stats tracked per class.

**Horde (PvE, solo first)**
- Waves escalate in difficulty, with a boss every 5th wave. Bosses drop mythic materials; for example, the dragon at wave 20 drops Dragonscale.
- Between waves, the player picks 1 of 3 temporary blessings that last for that run only (e.g. "Your fireballs are now bees").
- Runs are simulated in a Durable Object so rewards can't be faked.

### 3.7 Tone guidelines
- **Comedy:** item names, descriptions, emotes, taunts and victory poses carry the humor. Examples: *Dad Jeans of Fortitude*, *Dragonscale Cardigan*, *The Lute of Emotional Damage*.
- **Characters:** the shopkeeper and blacksmith have distinct comedic personalities.
- **IP:** never use "Dungeons & Dragons" or any D&D-specific names (monsters, spells, settings, or brand materials like Mithral). Generic class names are fine.

## 4. Technical architecture

### 4.1 Repository layout (pnpm workspace monorepo `edgewrath`, package scope `@edgewrath/*`)
```
apps/client/        Babylon.js + Vite game client
packages/sim/       Pure TS combat simulation (no DOM, Node, or Workers APIs)
packages/content/   Data definitions: classes, items, armor, enemies, blessings, tunables
packages/protocol/  Shared message types and serialization
workers/api/        Worker: auth, characters, shop, blacksmith, loadouts (D1)
workers/realtime/   Worker + Durable Objects: Matchmaker, MatchRoom, HordeRun
CREDITS.md          Source and license for every third-party asset
```

### 4.2 Simulation rules (`packages/sim`)
- **Fixed timestep:** the core function is `step(state, inputs, dt) → state`. It is deterministic given a seeded RNG.
- **Data-driven timing:** attack phases (wind-up / active / recovery, in ms) come from `packages/content`. Client animations are visual only and are time-scaled to match the sim's timings.
- **Portability:** no engine or platform imports. It must run in the browser, in a Durable Object, and in Node (for tests and the Fly.io fallback).
- **Units:** meters and seconds. Server RNG decides crits.

### 4.3 Netcode
- **Tick rates:** server at 30 Hz (fall back to 20 Hz if tick timing is unstable); client renders at 60 fps.
- **Inputs:** the client sends sequence-numbered inputs every tick.
- **Authority:** the server is authoritative. It resolves all hits and sends state snapshots.
- **Own character:** the client predicts locally and reconciles against server snapshots.
- **Opponent:** rendered about 100 ms in the past, interpolated between snapshots.
- **Lag compensation:** start without hit rewind. Add up to 200 ms of rewind only if hits feel unfair at 100 ms+ RTT.
- **Transport:** WebSockets via PartySocket, with auto-reconnect. Menus, queues and lobbies use the WebSocket Hibernation API.

### 4.4 Durable Objects
- **Matchmaker** (a single instance):
  - Holds the 1v1 queue and pairs players by rating or Gear Score, and by region.
  - Creates a MatchRoom with a `locationHint` near both players.
- **MatchRoom** (one per match):
  - Runs the sim loop and enforces round and match rules.
  - When the match ends, writes results and rewards to D1, then shuts down.
- **HordeRun** (one per run):
  - Runs the sim, enemy AI, the wave spawner and the blessing choices.
  - When the run ends, writes rewards to D1.

### 4.5 D1 data (initial tables)
- **Tables:**
  - `accounts`, `sessions`
  - `characters` (class, level, XP, skill allocation, loadout)
  - `wallet` (gold and materials per account)
  - `stash_items`
  - `shop_rotation`
  - `matches`, `horde_runs`
  - `ratings`
- **Purchases and crafting:** use a single atomic `batch()` with conditional statements (e.g. deduct only `WHERE gold >= price`) so gold can never be double-spent.
- **Writes:** no endpoint lets the client report a fight's outcome. Only Durable Objects write rewards.

### 4.6 Auth
- **Sign-in:** Discord OAuth, handled in `workers/api`, with an HTTP-only session cookie. No passwords are stored.
- **Required before M3:** a Discord OAuth app (client ID and secret stored as Worker secrets).

### 4.7 Assets
- **Sources:** KayKit (primary: the Adventurers pack plus its matching animation pack), Quaternius (monsters), Kenney (props, UI, SFX), Poly Haven and ambientCG (textures and HDRIs).
- **Rig:** use a single rig family so animations need no retargeting.
- **Hand items:** attach to hand bones.
- **Format:** glTF/GLB, compressed (Draco or Meshopt with KTX2 textures), served from R2.
- **Licensing:** every asset is recorded in `CREDITS.md` with its source URL and license. CC-BY assets require the attribution shown in-game.

## 5. Milestones and acceptance criteria

**Scope for the first session: M1, then M2.** Do not start M3 until the M2 go/no-go is recorded in `docs/decisions.md`.

### M1: Offline combat prototype (no server)
- [ ] A Barbarian (KayKit) and a Sorcerer, each playable against an AI dummy in one arena. The camera is third-person with lock-on.
- [ ] Both hands work with tap and hold actions. Block, parry, dodge, stamina, poise/stagger and health all work. Rage and Sorcery points work.
- [ ] Sword, axe, greataxe, shield, staff and pistol (Contraption with ammo and reload) are equippable in either hand.
- [ ] All three armor weights are selectable and produce the speed, stamina, poise and dodge differences from §3.4.
- [ ] The d20 crit and fumble visuals work.
- [ ] Fully playable with an Xbox or PlayStation controller and with mouse/keyboard. Prompts switch with the device.
- [ ] Holds 60 fps in desktop Chrome on a mid-range laptop.
- [ ] `packages/sim` runs headless in Vitest. A recorded input sequence replays to an identical final state.
- [ ] A Playwright smoke test loads the client, injects input, and checks that the console has no errors.

### M2: Networked 1v1 spike
- [ ] Two browsers fight each other through a MatchRoom Durable Object, deployed to Cloudflare.
- [ ] The server is authoritative with client prediction and interpolation, as in §4.3.
- [ ] A debug overlay shows RTT, server tick interval (mean and p95), snapshot rate and reconciliation corrections.
- [ ] Combat stays playable with 150 ms simulated RTT and 2% packet loss.
- [ ] Results recorded in `docs/decisions.md`: whether DO tick stability holds (target p95 tick interval within ±10 ms of nominal), and a go/no-go on Durable Objects. If no-go, run the same `packages/sim` code in a Node server on Fly.io.

### M3: Accounts and economy
- [ ] Discord login, 5 character slots, and character creation (class, a trait with a perk and a flaw, starting armor weight, appearance).
- [ ] D1 schema from §4.5 in place. Casual PvP pays out rewards from the server.
- [ ] Shop (core stock plus rotation, sell-back) and stash work. Loadouts are saved per character.
- [ ] Purchases can't double-spend gold, even under concurrent requests (covered by a test).

### M4: Horde mode
- [ ] A HordeRun Durable Object with a wave spawner, 3 enemy types, and a boss every 5th wave.
- [ ] The blessing choice (1 of 3) between waves works. Rewards scale with the wave reached.
- [ ] The first mythic material drops from a boss, and the blacksmith can craft with it.

### M5: Roster and ranked
- [ ] Bard, Paladin and Rogue are playable. All five classes have 3-branch skill trees and respec.
- [ ] The Matchmaker uses rating and region. Casual matches by Gear Score.
- [ ] Ranked mode enforces normalized stats and the fixed 20-point skill budget.

## 6. Defaults

These are starting values. Gameplay numbers live in `packages/content` and are expected to change during tuning. Where this PRD is silent, choose the simplest option consistent with these defaults and record it in `docs/decisions.md`.

### 6.1 Naming and resources

| Item | Default |
|---|---|
| Workers | `edgewrath-api`, `edgewrath-realtime` |
| D1 | `edgewrath-db` (production), `edgewrath-db-dev` (dev) |
| R2 | `edgewrath-assets` (production), `edgewrath-assets-dev` (dev) |
| Environments | `dev` and `production`, as Wrangler environments |
| URLs | `*.workers.dev` until a custom domain is chosen |
| Tooling | TypeScript (`strict`), Biome (lint + format), Vitest, Playwright, `@cloudflare/vitest-pool-workers` |
| CI | GitHub Actions runs typecheck, lint and tests on every PR. Deploys are manual (`wrangler deploy --env <env>`). |
| Browsers | Latest desktop Chrome, Edge and Firefox. Safari is best-effort. Mobile is out of scope. |
| Auth before M3 | Anonymous guest IDs (M1–M2). In the `dev` environment only, `?devUser=<name>` logs in as a test user. |

### 6.2 Match rules (1v1)
- **Format:** best of 3 rounds, 90 s per round. If time runs out, the player with the higher HP percentage wins the round.
- **Per round:** HP, stamina, poise, ammo and class resources all reset.
- **Arena:** a circle with a 12 m radius, flat floor and a wall boundary.
- **Disconnects:** a disconnected player has 20 s to reconnect, or the match is forfeited.

### 6.3 Base stats

| Stat | Value |
|---|---|
| Max HP | Barbarian 120, Paladin 110, Bard 95, Rogue 90, Sorcerer 85 |
| Max stamina | 100 |
| Stamina regen | 25/s after a 0.8 s delay |
| Base move speed | 5 m/s (4 m/s while strafing locked-on) |
| Poise | Light armor 30, Medium 50, Heavy 75. Regenerates fully 2 s after the last hit. Stagger lasts 600 ms. |
| Light attack: wind-up / active / recovery | 350 / 150 / 300 ms |
| Heavy attack: wind-up / active / recovery | 700 / 200 / 500 ms |
| Stamina cost | Light 12, heavy 25, dodge 20 |
| Weapon block | Blocks 60% of damage. Stamina cost equals the damage blocked. |
| Shield block | Blocks 90% of damage. Stamina cost is 0.6× the damage blocked. |
| Parry | 250 ms window from the start of the block. A parry negates the damage and staggers the attacker for 600 ms. |
| Dodge | 200 ms of invulnerability. Distance: roll 4 m, sidestep 2.5 m, shoulder-check 2 m (shoulder-check deals 15 poise damage) |
| Crit (Nat 20) | 5% chance, 2× damage |
| Fumble (Nat 1) | 5% chance, cosmetic only |
| Non-proficient item | −25% damage, +20% stamina cost |
| Armor slot | One slot that holds a full set (MVP) |

### 6.4 MVP items

| Item | Hands | Light / heavy damage | Poise damage (light / heavy) | Reach | Notes |
|---|---|---|---|---|---|
| Sword | 1H | 10 / 20 | 10 / 25 | 1.6 m | Baseline weapon |
| Axe | 1H | 12 / 24 | 12 / 30 | 1.4 m | +50 ms wind-up |
| Greataxe | 2H | 20 / 38 | 25 / 50 | 2.2 m | +150 ms wind-up |
| Shield | Off-hand | Bash 4 | 20 | 1.0 m | Uses the shield block values from §6.3 |
| Staff | 1H focus | Bolt 8 / Beam 18 per s | 5 / 10 per s | 25 m | Bolt is a projectile at 30 m/s. Beam channels for up to 2 s. |
| Pistol (Contraption) | 1H | 9 per shot | 8 | 30 m hitscan | 6-round magazine, 2.5 s reload, 18 rounds per round. Hold fans the hammer: the full magazine in 0.8 s with spread. |

### 6.5 Class resources
- **Barbarian, Rage (0–100):**
  - Gains +1 per point of damage dealt and +1.5 per point of damage taken.
  - Can be activated when full. Lasts 8 s: +25% damage and 20% damage reduction, but no blocking.
  - Decays at 5/s after 5 s out of combat.
  - Unarmored defense: with the armor slot empty, the Barbarian gets 15% damage reduction and Light-weight mobility.
- **Sorcerer, Sorcery points (0–6):** starts each round with 3 and regenerates 1 point every 5 s. Metamagic applies to the next spell cast:
  - Quicken (1 SP): halves the wind-up.
  - Twin (2 SP): fires two projectiles.
  - Empower (2 SP): +50% damage.
- **Bard (M5), Inspiration (0–5):**
  - Gains +1 when a hit lands within ±100 ms of the beat (120 BPM).
  - Mockery (2): interrupts the target's current attack.
  - Anthem (3): +20% damage for 6 s.
- **Paladin (M5):** 3 Smite charges per round, each adding +15 damage to a hit. Lay on Hands heals 25 HP once per round. A 3 m aura gives 10% damage reduction.
- **Rogue (M5):** Sneak attack deals +50% damage within 1 s after a dodge or parry, or when hitting from behind. Smoke bomb (12 s cooldown) breaks the enemy's lock-on. Poisoned hits deal 6 damage over 3 s.

### 6.6 Character creation traits (pick 1, perk + flaw)

| Trait | Perk | Flaw |
|---|---|---|
| Glass Jaw | +15% max stamina | +25% poise damage taken |
| Gym Rat | +10 max HP | −10% stamina regen |
| Cowardly Legs | +20% dodge distance | −10% damage |
| Thick Skull | +20% poise | −8% move speed |
| Lucky | Crit chance 8% | Fumble animation plays 3× as often (cosmetic) |
| Loudmouth | Taunting restores 10 stamina (6 s cooldown) | The opponent sees your resource meter |

### 6.7 Economy and progression

| Item | Default |
|---|---|
| Starting gold | 100 (account-wide) |
| Starter kit | Free per character: Iron armor at the chosen weight, plus 2 class-appropriate items |
| PvP rewards | Win: 50 gold + 100 XP. Loss: 20 gold + 40 XP. +2 gold per parry (max 10). +10 per flawless round. |
| Horde rewards | 10 gold and 20 XP per wave reached. Boss drops as in §6.8. |
| XP to next level | 100 × current level (≈19,000 XP total to reach level 20) |
| Armor prices | Steel 200, Silversteel 600, Starmetal 1,500 |
| Weapon prices | Steel 100, Silversteel 300, Starmetal 800 |
| Gem price | 150 |
| Gem sockets | Iron 0, Steel 1, Silversteel 2, Starmetal 3, Mythic 3 |
| Tier scaling | Each metal tier above Iron gives +10% item damage or +5% armor damage reduction |
| Mythic crafting | Dragonscale gear: 10 Dragonscale + 2,000 gold |
| Shop rotation | 4 rare items, refreshed daily at 00:00 UTC |
| Sell-back | 50% of the purchase price |
| Respec | 50 gold × character level |

### 6.8 Horde mode
- **Enemy count:** wave *n* spawns 3 + 2n enemies, with at most 25 alive at once.
- **Scaling:** enemy HP and damage increase 8% per wave.
- **Enemy types:**
  - Skeleton Grunt (melee)
  - Skeleton Archer (ranged)
  - Goblin Brute (slow, heavy poise damage)
- **Bosses:**

| Wave | Boss | Drop |
|---|---|---|
| 5 | Giant Skeleton | 1 random gem |
| 10 | Goblin King | 2 random gems |
| 15 | Bone Sorcerer | 3 random gems |
| 20 | Dragon | 5 Dragonscale |

- **After wave 20:** the waves repeat from wave 1 with the scaling carried over. The Dragon returns every 20 waves.
- **Blessings:** offered as 3 random choices after each wave. The starting pool:
  - Bee Bolts: projectiles become slightly homing bees.
  - Big Head Mode: +20% damage, and your head is huge (hitbox unchanged).
  - Caffeinated: +30% stamina regen.
  - Glass Cannon: +40% damage, −30% max HP.
  - Vampire Lite: heal 3 HP per hit.
  - Bouncy Castle: +50% dodge distance.
  - Spicy: hits burn for 4 damage over 2 s.
  - Snack Break: heal 30% of max HP immediately.
- **Dev tooling:** a dev-only flag starts a run at any wave.

### 6.9 Matchmaking and ratings
- **Ranked rating:** Glicko-2 starting at 1500. The match window starts at ±100 and widens by 50 every 10 s.
- **Gear Score (casual):** average item tier across the equipped slots (Iron 1, Steel 2, Silversteel 3, Starmetal 4, Mythic 5). The match window starts at ±0.5 and widens by 0.5 every 10 s.
- **Ranked normalization:** all item base stats use Steel-tier values. Gems and mythic set bonuses stay active.
- **Region:** the Matchmaker reads the latitude and longitude from each player's `request.cf`. It creates the MatchRoom with the `locationHint` nearest the midpoint between the two players.

## 7. Prerequisites and tooling setup (before starting)

### 7.1 Accounts and secrets
- **Cloudflare account** on the Workers Paid plan.
- **For non-interactive environments,** set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The token needs Workers Scripts, Durable Objects, D1, R2 and Workers Routes permissions.
- **Node.js 22 LTS** and **pnpm**.
- **Discord OAuth app:** needed from M3 onward.

### 7.2 Claude Code plugins and MCP servers

| Tool | Why | Install |
|---|---|---|
| **Cloudflare plugin** (skills + Cloudflare MCP server) | Guidance for Durable Objects, Wrangler and Workers, plus direct D1/R2/Workers access | In Claude Code run `/plugin`, search "Cloudflare" in the Anthropic directory (source: `github.com/cloudflare/skills`) |
| **Cloudflare API MCP** (if not using the plugin) | Create and inspect D1 databases, R2 buckets and Workers | `claude mcp add --transport http cloudflare https://mcp.cloudflare.com/mcp` |
| **Cloudflare Docs MCP** | Current docs for Durable Objects, D1, R2 and Wrangler | `claude mcp add --transport http cloudflare-docs https://docs.mcp.cloudflare.com/mcp` |
| **Playwright MCP** | Load the game, inject input, screenshot, and read console errors | `/plugin` → "playwright", or `claude mcp add playwright -- npx @playwright/mcp@latest` |
| **Context7 MCP** | Current API docs for Babylon.js, PartyServer/PartySocket and Vite | `claude mcp add --transport http context7 https://mcp.context7.com/mcp` |
| **Chrome DevTools MCP** (optional) | Performance traces for the 60 fps target | `claude mcp add chrome-devtools -- npx chrome-devtools-mcp@latest` |

If you run in a Claude Code cloud session, the environment's network policy must allow the MCP hosts above (`mcp.cloudflare.com`, `docs.mcp.cloudflare.com`, `mcp.context7.com`), and the API token must be stored as a credential for `api.cloudflare.com`.

## 8. Constraints
1. **All authority on the server.** Combat outcomes, crits, rewards, purchases and crafting are decided by Durable Objects or the API Worker, never by the client.
2. **`packages/sim` stays pure:** no imports from Babylon, the DOM, Node or Workers.
3. **Pin exact dependency versions.**
4. **Fly.io fallback:** used only if the M2 go/no-go fails. It would run `packages/sim` in a Node WebSocket server with the same protocol.
5. **No paid or proprietary assets.** No D&D trademarks or D&D-specific IP.
