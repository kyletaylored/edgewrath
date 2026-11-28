# Decisions

Where the PRD is silent, the simplest option consistent with its defaults was chosen and recorded here (PRD §6).
Gameplay numbers live in `packages/content` and are expected to change during tuning.

## M2 go/no-go: Durable Objects — **GO** (2026-11-28)

Measured on the deployed `edgewrath-realtime-dev` Worker (`*.workers.dev`), two headless Chrome clients on one
Windows desktop, one `MatchRoom` per run, 300-tick window (10 s), via `GET /parties/match-room/<room>` and the
in-game debug overlay.

| Run                                               | RTT        | Server tick mean | Tick p95 | p95 \|interval − 33.3 ms\| | Snapshots/s | Reconciliation corrections | Starved ticks |
| ------------------------------------------------- | ---------- | ---------------- | -------- | -------------------------- | ----------- | -------------------------- | ------------- |
| No added lag                                      | 14–16 ms   | 33.33 ms         | 34 ms    | **0.67 ms**                | 30          | 0                          | 21 / 389      |
| 150 ms simulated RTT, 2% loss (before clock sync) | 184–186 ms | 33.33 ms         | 34 ms    | 0.67 ms                    | 30          | 0                          | 194 / 511     |
| 150 ms simulated RTT, 2% loss (with clock sync)   | 173–176 ms | 33.33 ms         | 34 ms    | 0.67 ms                    | 27–29       | 0                          | 30 / 386      |

- **Target was p95 tick interval within ±10 ms of nominal. Measured 0.67 ms.** The 30 Hz rate holds; no need for the
  20 Hz fallback. **Decision: stay on Durable Objects; the Fly.io fallback is not needed.**
- In the lagged runs both clients agreed on authoritative HP after 7–8 landed hits, with zero reconciliation corrections
  over 5 cm.
- For comparison, local `wrangler dev` on Windows shows p95 ≈ 46 ms. That is Windows' ~15.6 ms timer granularity, not
  a property of Durable Objects. Don't use local numbers for this decision.
- Caveats: one location and one short session each. Both clients were near the Durable Object. Re-measure with
  players in two distant regions when the Matchmaker's `locationHint` placement gets exercised (M3/M5). "Playable"
  above was verified by automated hits landing and state agreeing. A human playtest at 150 ms is still owed.

## Toolchain

- **D-001** Exact versions are pinned (`.npmrc save-exact`). TypeScript 7.0.2, Vite 8.4.0, Babylon.js 9.38.0,
  Biome 2.6.9, Playwright 1.65.1, PartyServer 0.5.10, PartySocket 1.3.0, Wrangler 4.169.0, pnpm 12.23.0.
  **Vitest is 4.1.12 (not 5.x)** because `@cloudflare/vitest-pool-workers@0.23` peers on Vitest 4.
- **D-002** Node: PRD says 22 LTS. `engines` is `>=22`, CI uses 22, and local development has run on Node 26.13.
- **D-003** pnpm build scripts are allow-listed for `esbuild` and `workerd` only (`pnpm-workspace.yaml`).
- **D-004** The realtime logic that does not need Workers APIs (`ServerMatch`: input buffering, ticking, forfeits,
  stats) is pure TS in `workers/realtime/src/server-match.ts`. It is unit-tested in plain Vitest and can be reused
  unchanged by the Node/Fly.io fallback. `@cloudflare/vitest-pool-workers` is not wired up yet. Add it when D1 lands
  (M3), where it pays off.

## Simulation

- **D-010** The sim runs at a fixed **30 Hz everywhere**, including offline. The client renders at display rate and
  interpolates between sim states. Offline and online therefore feel identical, and prediction uses the server's
  `dt`.
- **D-011** Tap vs hold: pressing starts a timer. Releasing before **220 ms** fires the tap action; reaching 220 ms
  fires the hold action while the button is still held. Attacks requested during another action are buffered for
  350 ms.
- **D-012** Hit detection: the arena is flat, so a vertical body capsule is a circle (r = 0.45 m) in 2D. Melee sweeps a
  segment from the body out to `reach` across ±65° (heavy: ±39°) during the active frames, sampled 5× per tick.
  Hitscan and beams are ray vs circle. Bolts are swept segment vs circle. There is no physics engine.
- **D-013** Blocking works only against attacks from the front half-plane. If stamina can't pay the block cost, the
  guard breaks: full damage plus a stagger. Blocked hits deal poise damage × (1 − block reduction).
- **D-014** A parry negates any hit. Only melee parries stagger the attacker; parrying a bullet just looks cool.
- **D-015** Stamina: you can act while stamina > 0, and it may hit 0. There is no regen while attacking, blocking or
  dodging. Dodge can cancel an attack's recovery phase, not its wind-up or active frames.
- **D-016** Movement is ×0.3 while attacking and ×0.5 while blocking. Turning slows during an attack (aim-steering
  only).
- **D-017** Dodging with no direction rolls or sidesteps backwards. The heavy shoulder-check charges forward, and its
  15 poise hits on contact.
- **D-018** Two-handed items answer both hand buttons. Empty hands do nothing (no unarmed attacks in M1).
- **D-019** Rounds: a double KO or equal HP% on time-out is a draw, and nobody gets a win. Training mode
  (`matchRules: false`) has no timer and never ends the match.
- **D-020** The d20 roll is uniform over the remaining outcomes: P(20) = crit chance (5%, Lucky 8%), P(1) = 5%,
  and 2–19 share the rest. The server's seeded RNG (part of `SimState`) decides it. The AI uses its own RNG outside
  `SimState`, so the sim stays deterministic given inputs.

## Items and classes

- **D-005** The shield's hold action is **Shield Slam**: 8 damage, 35 poise, using heavy timings.
- **D-006** Non-proficient **armor** costs −20% stamina regen. Non-proficient items follow PRD §6.3. **Contraptions
  are never penalized or boosted by class** ("no class synergies").
- **D-021** Pistol ammo is one pool per fighter: a 6-round magazine plus 12 reserve, 18 per round. Emptying the
  magazine auto-reloads (2.5 s). Reloading only locks the pistol, not the other hand. To keep it from being free,
  the pistol costs stamina: 6 per tap, 18 per fan. Fanning fires the whole remaining magazine over 0.8 s with
  ±14° random spread from the sim RNG.
- **D-022** Sorcerer metamagic: the class-ability button cycles none → Quicken → Twin → Empower. The armed option
  applies to the next **staff** spell and is paid at cast time. Without enough SP it stays armed for later. Twin on a
  beam doubles its DPS.
- **D-023** Barbarian unarmored defense: with no armor, 15% damage reduction and Light mobility and poise. Unarmored
  non-Barbarians get Light mobility and 0% reduction.
- **D-024** Default quick-swap sets per class are in `packages/content/src/classes.ts`. They are editable in the menu
  and saved to localStorage until M3 loadouts exist.

## Netcode (M2)

- **D-030** Snapshots carry the full authoritative `SimState` as JSON every tick, with floats rounded to 3 decimals
  (≈1.5 KB). Each snapshot also carries the events from the last 4 ticks; clients dedupe them by tick. A dropped
  snapshot therefore never loses a hit popup.
- **D-031** Clients resend all unacked inputs, up to 12 per message, so a lost message costs nothing. The server
  dedupes by `seq` and buffers at most 4 inputs per player, dropping the oldest. That bounds latency and blocks
  speed-hacks. If the buffer runs dry, the server repeats the player's last input.
- **D-032** Clock sync: each snapshot reports how many inputs the server has buffered for that player. The client
  runs its tick clock up to ±5% faster or slower to keep about 1.5 buffered. This cut starved ticks ~6× at
  150 ms / 2% loss.
- **D-033** Prediction replays unacked inputs on top of each snapshot. The opponent's input is assumed neutral
  during replay. Only the local fighter's position, facing and action are taken from the prediction. HP and every
  hit, crit and event come from the server. Corrections over 5 cm are counted and smoothed visually over ~100 ms;
  corrections over 2 m snap.
- **D-034** The opponent is rendered 3 ticks (100 ms) behind the newest snapshot, interpolated, with a render clock
  steered toward that target. Projectiles are drawn from the same interpolated snapshots. There is no hit rewind
  (PRD §4.3).
- **D-035** The client is served by `edgewrath-realtime` via Workers Static Assets (`run_worker_first` for
  `/parties/*` and `/api/*`), so game WebSockets are same-origin. `edgewrath-api` is a stub until M3.
- **D-036** Guest IDs are per browser tab (sessionStorage), so two tabs can fight and a reload reconnects to the
  same slot. `?devUser=<name>` overrides the guest ID. It is only a client-side name until M3 auth exists. When auth
  lands, the server must honour it only in `dev`.
- **D-037** The Matchmaker pairs first-come-first-served for M2. It already creates the room with the `locationHint`
  nearest the two players' midpoint (from `request.cf`). Rating and Gear Score windows come in M5.
- **D-038** The network conditioner is client-side (`?lag=<rttMs>&loss=<pct>`). It delays both directions by RTT/2
  ± jitter and drops messages, preserving order.

## Art

- **D-043** **KayKit models are integrated** (CC0; see CREDITS.md). `KayKitFighterView` instantiates the shared
  rig per fighter and hides the props baked into the model. Our item models attach to the `handslot.l` and
  `handslot.r` bones. Attack, dodge, block, hit and death clips are scrubbed by the sim's own action timers, so
  wind-up, active and recovery line up exactly with the authoritative timing (PRD §4.2). Locomotion and idle
  clips loop with blending. Armor weight is shown as a material swap on the shared meshes (steel or knit
  albedo, metalness), and the team color goes on the cape. The pistol stays procedural because KayKit has no
  gun. If a model fails or hasn't loaded, the procedural rig is used, and the views swap once it arrives.
- **D-044** **Asset delivery:** the Worker serves models at `/cdn/*` from R2 (`edgewrath-assets[-dev]`, per PRD
  §2). There's no custom domain yet. In dev and preview, a Vite plugin serves the same paths from
  `apps/client/.assets` (gitignored, filled by `pnpm assets:fetch`). `/cdn/manifest.json` always answers with
  JSON, so clients can probe without 404s. Not done: Meshopt/KTX2 compression. The GLBs are 3.6–4.8 MB, mostly
  animation data, and KTX2 needs the `toktx` toolchain in CI. Revisit when load time matters.
- **D-040** (superseded by D-043) M1 shipped **procedural low-poly characters, items and arena built from Babylon primitives**. Armor weight
  and class are shown with material swaps and part toggles on one shared rig. Hand items attach to hand nodes.
  KayKit GLBs are **not integrated yet**: downloading the asset packs needs the owner's go-ahead. `FighterView`'s
  `update(dt, fighter, pose)` is the contract a GLB-based view must implement. Until then the M1 item "A Barbarian
  (KayKit)" is only partly met, and `CREDITS.md` lists no third-party art.

## Front-end

- **D-041** Characters are saved locally (localStorage, 5 slots) until M3 moves them to D1 with Discord accounts.
  All MVP items are available to every character for now: the stash and shop arrive with the M3 economy. The
  win/loss record stored locally is cosmetic and never feeds rewards.
- **D-042** Menus draw a live 3D backdrop. The create and gear screens show a character turntable (drag to spin)
  with an idle stance and periodic showcase swings. The splash, main menu and mode wizard run an AI-vs-AI
  attract-mode demo using the same sim. All screens share one spatial focus-navigation layer, so they work with
  mouse, keyboard (arrows / Enter / Esc) and gamepad (D-pad or stick / A / B).

## M3: accounts and economy

- **D-050** Iron is the starter tier and is sold in the core stock (weapons 40, armor 80). The PRD prices only
  Steel and up. Core stock is Iron and Steel of every item and armor weight. The daily rotation is 4 Silversteel or
  Starmetal items, seeded by UTC day number, so every Worker agrees without coordination. `shop_rotation` is
  reserved for hand-curated overrides.
- **D-051** The stash holds item *instances* (kind, base, tier, price paid). Loadouts reference stash ids. The sim
  receives a resolved loadout: item ids, the best tier per equipped item type, the armor weight and tier, the
  trait and the tint. Clients can never claim tiers or traits (`sanitizeLoadout` strips them). The `MatchRoom`
  resolves gear from D1 for signed-in players.
- **D-052** Selling deletes the instance and credits `floor(price_paid × 50%)` in one atomic batch. Starter kits
  cost 0, so they sell for 0 (no gold from deleting characters). A sold item that was equipped just drops out of
  that loadout.
- **D-053** Rewards are paid only by the `MatchRoom`, through `@edgewrath/db.recordMatch`. It is idempotent per
  (match, account) via `match_rewards`. A forfeiting player gets nothing. If both slots are the same account,
  nothing is paid. Guests can play online but earn nothing. Level-ups apply `100 × level` XP per level, capped
  at 20.
- **D-054** `/api/*` reaches `edgewrath-api` through a service binding from `edgewrath-realtime`, so the client,
  API and WebSockets share one origin and one HttpOnly `SameSite=Lax` session cookie. State-changing requests
  must have a same-origin `Origin` header. Sessions are random 256-bit tokens, stored only as SHA-256 hashes,
  valid for 30 days.
- **D-055** Dev login (`?devUser=<name>` or the main-menu field) is enabled only when `ENVIRONMENT` is `dev`,
  `local` or `test`. Discord OAuth (`identify` scope) is fully implemented. It turns on once
  `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` are set as secrets on `edgewrath-api`.
- **D-056** **Guest mode needs no sign-in.** The first time the main menu loads online, the client calls
  `POST /api/auth/guest`. That creates a real server account (`kind = 'guest'`, "Guest ABCD") with a 365-day
  HttpOnly session cookie and the full economy: wallet, stash, shop, server-paid rewards. "Forget guest" asks
  for confirmation because the account can't be recovered. When the API can't be reached, the client falls back
  to local saves: every item at Iron, offline modes, unrewarded online play. Not yet done: rate-limiting guest
  creation (Turnstile or Workers Rate Limiting) before production, and linking a guest to Discord later.
- **D-057** New code is shared server logic in `packages/db` (not in the PRD's layout). It is used by both
  Workers, so the economy rules exist once.
- **D-058** All Workers use compatibility date `2026-08-15`. That is the newest date the
  `@cloudflare/vitest-pool-workers@0.23` runtime supports, so tests and production run the same way.
- **D-059** Traits are part of the sim: HP, stamina, regen, poise, poise damage taken, speed, dodge distance,
  damage, crit chance, and the Loudmouth taunt. Their cosmetic halves are client-side: Lucky's fumble animation
  also plays on rolls of 2–3, and a Loudmouth's opponent sees their resource bar. Taunting (T / Y / △) is a 1.2 s
  emote anyone can do.

## M4: Horde

- **D-060** The horde rules live in the shared sim (`packages/sim/src/horde.ts`). `HordeRunner` adds one AI per
  enemy slot. The `HordeRun` Durable Object, offline guest play and tests all run identical, deterministic waves.
  Fighters gained `team`; same-team hits are ignored. Duelists each get their own team; in Horde, players are
  team 0 and enemies team 1. Dead enemies keep their slot for a 2.5 s corpse, then the slot is recycled, so
  fighter ids always equal array indices.
- **D-061** Waves follow PRD §6.8. Wave n spawns 3 + 2n enemies (n within the 20-wave cycle), at most 25 alive,
  spawning every 0.55 s at the arena edge away from the player. HP and damage grow ×1.08 per wave, compounding
  and carried past wave 20. Archers appear from wave 2, brutes from wave 3. A boss wave spawns its boss plus
  half the usual adds. HP carries over between waves; stamina, poise and ammo reset.
- **D-062** Between waves, 3 blessings are offered: random, no repeats except Snack Break. The pick is made with
  the 1–3 keys through the normal input stream, so it stays authoritative and replayable. There's a 20 s
  auto-pick. Taps of the 1–4 keys are now latched until the next tick.
- **D-063** Rewards: 10 gold + 20 XP per wave reached (the wave you were on when the run ended) plus boss drops.
  Drops: 1, 2 or 3 random gems at waves 5, 10 and 15, and 5 Dragonscale from the Dragon. They're paid once per
  run by the `HordeRun` (`recordHordeRun`, idempotent via `horde_runs`). An abandoned run (disconnected over
  20 s) pays nothing. `startWave` is honoured only in dev, local and test.
- **D-064** Dragonscale armor costs 10 Dragonscale + 2,000 gold at the blacksmith, in one atomic batch. It's a
  stash armor item at tier 3 with `material = 'dragonscale'`. It counts as tier 4 for damage reduction, halves the
  weight class's speed and regen penalties, and its set bonus is +10% max HP and immunity to burning. It sells
  back for 1,000 gold. Gems are stored as materials; socketing them comes later.
- **D-065** Snapshots pack loadouts into a deduplicated table (lossless). Horde runs send them at 15 Hz once
  there are more than 4 fighters. Measured locally: a wave 20 run peaks at about 10 fighters. A later
  optimisation is delta compression for late waves with 25 enemies.
- **D-066** Enemy art is KayKit skeletons: minion = grunt, rogue = archer, warrior = brute and bosses, mage = Bone
  Sorcerer. Goblins are green-tinted warriors, and the Dragon is a ×3.1 red skeleton warrior. The Quaternius
  goblin and dragon models will replace them later (CREDITS.md). The Big Head Mode visual isn't implemented on
  KayKit rigs yet (its +20% damage is).

## M5: classes, skills and ranked

- **D-070** Bard, Paladin and Rogue run on the same one-ability button as the M1 classes, with tap/hold split by
  the sim (`abilityHold`). Bard: hits within ±100 ms of a 120 BPM beat (`tick × TICK_DT`, so the server and
  every client share the clock) build Inspiration (max 5). A tap spends 2 on Mockery (12 m, interrupts); a hold
  spends 3 on Anthem (+20% damage for 6 s). Paladin: a tap arms or disarms Smite (3 charges, +15 flat damage on
  the next hit); a hold casts Lay on Hands (25 HP, once per round). It also has a passive 3 m aura with −10%
  damage taken. Rogue: Sneak Attack ×1.5 from behind or within 1 s of a dodge or parry; poison stacks (6 damage
  over 3 s); Smoke Bomb (12 s cooldown) blocks enemy lock-on within 8 m for 2 s.
- **D-071** Skill trees live in `packages/content/src/skills.ts`: 3 branches × 8 nodes per class, taken in
  order. Node k unlocks at level 1 + 2k; the keystone (node 7) unlocks at level 15. That gives 15 keystones
  that change behaviour (e.g. Berserker, Glass Arcanist, Metronome, Radiant Smite, Shadowstep); the other nodes
  are numeric mods. `validateSkills` is shared by the client, the API and the sim.
- **D-072** Casual skills give one point per level (cap 20) and can only be added to. Removing them needs a respec,
  which costs 50 × level gold, charged in one atomic D1 batch. Ranked skills are a separate list per character,
  with a flat 20-point budget over nodes unlocked by level, re-allocated for free. Offline guests (no server)
  get a free 20-point casual sandbox.
- **D-073** Ranked normalization: the MatchRoom resolves a ranked loadout with `ranked: true`. Every weapon and
  armor piece fights at Steel (tier 1), the ranked skill list is used, and traits and mythic set bonuses still
  apply. A ranked match needs a signed-in account (guests count) and a character.
- **D-074** Ratings are Glicko-2 (`packages/db/src/glicko.ts`; τ 0.5, start 1500/350), updated once per match by
  `recordMatch` (idempotent on match id). Per-class W/L goes into `class_stats`. Casual matches never touch
  rating.
- **D-075** The Matchmaker DO keeps one queue per mode. Ranked pairs by rating within ±100, widening by 50
  every 10 s. Casual pairs by character Gear Score within ±0.5, widening by 0.5 every 10 s. Pair score is
  diff/window + distance_km/5000 (Cloudflare `cf` lat/lon), so nearer players win ties. The room is created
  with a `locationHint` nearest the pair and the mode as props. An alarm re-pairs every 2 s
  while anyone waits. Verified on dev with `scripts/smoke-ranked.mjs` (1662/1338 after one match).
- **D-076** Art: Paladin = KayKit Knight, Rogue = Rogue, Bard = Rogue_Hooded with a procedural lute (KayKit
  has no instrument). Built-in knife and throwable props on the rogue rigs are hidden in favour of
  stash-driven items.

## UI direction

- **D-080** The menus and HUD are a character sheet laid over the arena. Neutrals are a warm-ink ramp
  (`--bg-0`…`--bg-4`, three text roles). The one accent is EdgeWrath red. Gold appears only on the d20 and crits.
  Type: Bricolage Grotesque for the interface, Fraunces for display headings only, and JetBrains Mono for
  figures, all self-hosted via `@fontsource-variable`. Icons come from one line set (`ui/icons.ts`: lucide, plus
  hand-drawn items and armor on the same 24-unit grid); no emoji in the interface.
- **D-081** Signature: every number sits in a boxed score field with its label under it (gold, level, stats, sets,
  materials, the HUD's HP), like a character-sheet score. Items are loot cards: an art tile, the name, and a tilted
  tier stamp. The HUD's meters put the label and value above a slim track, and HP shows a tick every 20 HP.
  Panels stack below 900px; mobile controls are still out of scope.
- **D-082** Audio is synthesized at runtime with Web Audio (`apps/client/src/audio/Audio.ts`). kenney.nl refuses
  automated downloads, so no clips are fetched. Each sim event maps to a cue (swings, hits, blocks, parries, crits,
  fumbles, dodges, shots, class abilities, waves, round and match results) panned by the fighter's screen position;
  menu buttons tick on hover and click. A clip at `/cdn/audio/<cue>.ogg` listed in the R2 manifest replaces the synth
  version of that cue, so a recorded pack can be dropped in later. The volume slider and mute (corner button or M)
  are saved in localStorage.
- **D-083** The Bard's backing track is a 120 BPM loop (A minor: Am F C G) generated on the sim's clock, not a
  recording: each eighth note is scheduled from `tick × TICK_DT`, so the kick lands exactly where the sim counts a
  beat (measured within 5 ms under frame jitter). It plays whenever a Bard is in the fight and stops on pause or at
  match end.
- **D-084** Mouse buttons are read from pointer events (`pointerdown`/`pointerup`, mirrored from the `buttons`
  mask), not mouse events. Babylon calls `preventDefault` on the canvas's `pointerdown`, which suppresses the
  compatibility `mousedown`, so clicks never attacked and pointer lock (mouse look) was never requested. Covered by
  a real-mouse e2e test.
- **D-085** Light armor's dodge is a forward roll on the KayKit rigs too. KayKit's `Dodge_*` clips are a hop, so the
  model is parented to a hip-height pivot that tumbles once around the axis across the direction of travel, holding
  the tucked frame of `Dodge_Forward`. Medium (sidestep) and heavy (shoulder) keep their clips.
- **D-086** The arena is a sand-floored colosseum at golden hour (`render/World.ts`): the 1.1 m fighting barrier at
  ARENA_RADIUS + 0.6 with braziers, a sand walkway, a 3.2 m podium wall with gates at 15.9 m (beyond the camera's
  ARENA_RADIUS + 3 clamp, so the stands never clip the view), nine tiers of seating and an arcade with pennants.
  About a thousand faceless seated figures are one merged mesh drawn as tinted thin instances; they hop on crits,
  knockouts, guard breaks, parries and boss waves, with a synthesized crowd roar. Textures are canvas-painted, so
  the scene still needs no downloads. Gameplay geometry is unchanged.
- **D-087** Ranged attacks must be parryable by reaction: from the start of the wind-up to impact at 6 m takes at
  least `MIN_RANGED_REACTION` (0.4 s), quickened or not, enforced by a test over every item. Pistol tap wind-up
  0.12 → 0.42 s (recovery 0.25 → 0.2 to keep its rate of fire close), pistol fan 0.15 → 0.45 s, staff bolt
  30 → 22 m/s with a 0.3 → 0.36 s wind-up (quickened: 0.45 s to impact at 6 m). Each ranged wind-up plays an
  audible tell (a hammer click for guns and bows, a rising hum for spells and chords).
- **D-088** Releases follow Keep a Changelog and semver in `CHANGELOG.md`; the root `package.json` holds the version.
  Pre-1.0, a minor version is a production release with features or balance changes, a patch is fixes only. Past
  production deploys were tagged retroactively (v0.4.0 first production, v0.5.0 the UI restyle, v0.6.0 audio; v0.1.0
  to v0.3.0 mark M1/M2, M3 and M4). `scripts/release.mjs` cuts releases and guards `deploy:production`. Vite injects
  `__BUILD__` (version, commits past the tag, sha, dirty flag, build time) and the menus show it at the bottom right.
- **D-089** Camera-facing aim: human inputs set `BTN.AIM` (bit 128), and with no lock-on the sim turns the fighter to
  the input's camera yaw (AI inputs don't set it, so the AI keeps facing its movement). The crosshair projects a
  point 12 m along the facing, not the screen center, because the camera sits over the shoulder.
- **D-090** Ammo is per Contraption (`fighter.ammo[itemId]`). New action kind `scatter`: pellets cast across a cone
  at once, and pellets landing on one target sum into a single hit (one d20, one parry check). Thunder Bucket and
  Long Argument are two-handed, classless, and keep wind-ups of at least 0.45 s to stay parryable.
- **D-091** Sorcerer magic school is stored in the character's appearance JSON (no migration), validated server-side,
  and resolved into the loadout as `school`. Riders apply to spell hits only (focus items in a Sorcerer's hands):
  Arcane +10% damage, Fire 3 burn over 1.5 s, Frost −30% move speed for 1.5 s, Storm ×1.6 poise.
- **D-092** Grip orientation: KayKit hand slots are 180° apart about the grip; item models are authored for the left
  slot. Front-and-back models (axes) are turned around the grip in the right hand (`FLIP_IN_RIGHT_HAND`); shields
  aren't. Procedural guns were first built along slot +Y; superseded by D-094.
- **D-093** The field guide (/docs) is a second Vite page rendered from `@edgewrath/content`, with world prose in
  `content/src/lore.ts`. CLAUDE.md requires keeping it in sync with content changes.
- **D-094** Gun orientation is set per frame, not by the rig. Measured: the right hand's slot +X points forward and
  +Y up only in the ranged Aiming/Shoot clips, and +X points down in Idle. So procedural guns are built along +X,
  and after the animation pass `aimGuns()` sets their world rotation to the facing, pitched −0.6 rad at rest (low
  ready) and level by 70% of the wind-up. The body plays 1H/2H Aiming → Shoot/Shooting, Throw for bombs, and
  the 2H clips for left-hand guns, because KayKit animates one-handed aiming only on the right arm.
- **D-095** More Contraptions: Hand Crank (hitscan + long fan), The Bad Idea (a short beam with item-level
  `burnOnHit` and one charge per action), Boom Pot (a projectile with `aoe`: it explodes on contact or where it
  lands, emitting `explode`). Bombs and flamethrowers spend their charge when the action starts.
- **D-096** Bug reports go to public GitHub issues through an issue form prefilled by field id (version, mode,
  setup; no player data). A GitHub Action triages each new issue with Claude Opus 5.5: medium effort, JSON-schema
  output, server-side refusal fallback, field guide cached in the system prompt, and the issue text passed as
  untrusted data. It applies only allow-listed labels. The field guide's markdown (`/llms-full.txt`) is generated at
  build time through Vite's SSR loader, so it shares the content tables with the HTML guide.
- **D-097** Low-end rendering. CI runners (and any machine without a GPU) render WebGL in SwiftShader: the first CI
  run measured 1.5 fps, and with the sim capped at 0.1 s per frame, matches ran about 7× slow. Now
  `render/quality.ts` detects software renderers (or `?quality=`) and drops glow, shadows and the crowd and halves
  the resolution (5 → 18 fps locally). The sim accumulates up to MAX_CATCHUP_TICKS per frame, independent of the
  0.1 s visual clamp. Presses are latched on the input event, so sub-frame taps register. E2E tests poll for
  outcomes instead of sleeping; `EDGEWRATH_SOFTWARE_GL=1` runs the suite under SwiftShader locally.

## M1 acceptance status

| Criterion                                                                                     | Status                                                                                                                                         |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Barbarian + Sorcerer vs AI dummy, third-person + lock-on                                      | ✅ (procedural models; KayKit pending, D-040)                                                                                                  |
| Both hands tap/hold; block, parry, dodge, stamina, poise/stagger, HP; Rage and Sorcery points | ✅ (`packages/sim/test/combat.test.ts`)                                                                                                        |
| Sword, axe, greataxe, shield, staff, pistol in either hand; pistol ammo + reload              | ✅                                                                                                                                             |
| Three armor weights change speed, stamina, poise and dodge                                    | ✅ (tests + menu)                                                                                                                              |
| d20 crit and fumble visuals                                                                   | ✅                                                                                                                                             |
| Xbox/PlayStation pad and mouse/keyboard; prompts follow the device                            | ✅ (Playwright with a fake standard gamepad; real-pad check by a human still advised)                                                          |
| 60 fps in desktop Chrome on a mid-range laptop                                                | ⚠️ ~56–57 fps averaged in headless Chrome (vsync-bound headless frame pacing) on an RX 7600 XT desktop. Not yet measured on a mid-range laptop |
| `packages/sim` headless in Vitest; recorded input replays to an identical state               | ✅ (`replay.test.ts`, 3000 ticks)                                                                                                              |
| Playwright smoke: load, inject input, no console errors                                       | ✅ (`tests/e2e/smoke.spec.ts`)                                                                                                                 |
