# Changelog

All notable changes to EdgeWrath are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). While the game is pre-1.0, a minor version marks a
production release with new features or balance changes, and a patch version marks a fix-only release.

Add entries under **Unreleased** as you change things. `pnpm release <patch|minor|major>` turns Unreleased into a
dated version, bumps `package.json`, commits and tags it; `pnpm deploy:production` only deploys a tagged release.

## [Unreleased]

## [0.11.0] - 2026-12-14

### Changed

- The Bad Idea (the flamethrower) now spews a billowing gout of flowing fire on both tap and hold attacks instead of a
  straight beam, and burning fighters flicker with clinging flames and rising embers for the duration of the burn.

## [0.10.0] - 2026-12-05

### Changed

- Clearing a Horde wave now restores 15% of max HP (up to max HP) before choosing a blessing for the next wave.

## [0.9.0] - 2026-12-03

### Added

- Dedicated Difficulty step (`Easy`, `Medium`, `Hard`) in Duel the AI match setup, shown in the top-left setup
  stepper and applied to the AI opponent.
- Admin page (Account → Admin) with an accounts table: search by name, username, email or id; filter by role,
  sign-in and status; sort by name, role, characters, last seen or joined; pages of 10 to 100. Manage an account
  to change its role or username, email a password-reset link or set a temporary password, sign it out
  everywhere, suspend or restore it, or delete it (type the username to confirm). Guests are listed only when
  filtered for.
- Invites: admins invite an email address with a role from the Invites tab. The link works for 7 days; signing up
  or in through it (password or Google) gives that role and confirms the email. Invites can be resent (a new
  link) or revoked, and the tab shows who accepted.
- Suspended accounts are signed out and can't sign in until an admin restores them.
- Names over heads in online matches: each opponent's username floats above their fighter, with their character
  and level underneath. Devs and admins show in purple. The server sets names and roles from accounts, so the
  colour can't be faked.
- The opponent panel at the top of the screen shows their username, with their class underneath (online duels).
- An Account page in the menus: your name (which you can change), role, member since, characters, wins, losses and
  rating, and how you sign in. Google accounts aren't asked for a password: one is an optional extra.
- Email: add an address from the Account page and confirm it from the link we send. A confirmed email can be used
  to sign in, and to reset a forgotten password with "Forgot your password?" (a one-hour, single-use link). Other
  players never see it.
- Accounts with a username and password, no email needed. A guest who creates an account keeps its characters,
  gold and gear. Google sign-in is the other way in (once its credentials are set on the API Worker), and can be
  linked to an account later, which also adds its email. Eight wrong passwords in 15 minutes lock that username for
  the rest of the window.
- Roles: player, dev and admin. Admins get an in-game admin page to find accounts, change roles and reset
  passwords (a one-time temporary password, which also signs the account out).
- Report a problem: an in-game dialog for bugs, feature requests and questions, with an optional screenshot of the
  3D view and the game's last 500 log lines. The API files it as a GitHub issue labelled `from: player`,
  `from: dev` or `from: admin`, with the attachments embedded from the `report-attachments` branch. Players show
  up anonymously in the issue; devs and admins by name. Without the API it opens the GitHub form instead.
- Database migrations apply automatically in the API Worker's Cloudflare build, before it deploys (production on
  `main`, the dev database for pull request previews), and show as a `migrate` step in Datadog CI Visibility.
- About dialog: version, commit and build date, copy diagnostic information, links to the field guide and source,
  and the credits from `CREDITS.md`.
- Datadog traces and logs for both Workers (`edgewrath-api`, `edgewrath-realtime`, including the match room,
  matchmaker and horde Durable Objects), exported by Workers Observability to the account's Datadog OTLP
  destinations. Request URLs are recorded without their query string, so guest ids and OAuth codes stay out.
  Worker logs are now structured (`event`, ids, and `error.kind`/`message`/`stack` on failures).
- RUM sends a W3C `traceparent` on same-origin `/api/` calls, so client resources can link to the Workers' APM
  traces. API spans carry a low-cardinality `http.route`.
- WebSocket observability: match room, horde run and matchmaker spans are tagged `edgewrath.party` and
  `edgewrath.room` (matching the socket path RUM records), and socket opens and closes log `ws_connect` and
  `ws_close` with the close code and connection duration.
- Workers Builds previews (`wrangler preview`) for both Workers, bound to the dev database, asset bucket and API.
- Datadog CI Visibility for Workers Builds: each Cloudflare build reports as a pipeline (`<worker> deploy` or
  `<worker> preview`) with a step per command, and production deploys report DORA deployments. README badges
  show each Worker's latest build on `main`.

### Changed

- Report a problem is now available from every menu screen (including Account and Admin) without leaving the
  screen, and attached screenshots include the visible menu or HUD over the 3D view while redacting usernames and
  emails.
- Your username is now your one public name: unique, kept the way you type it, and shown to other players. It no
  longer needs a password, so Google and Discord accounts pick one (the game asks once) and can add a password
  later if they like. The separate display name is gone.
- The account popup is replaced by the Account page.
- Workers Builds settings for both Workers live in `cloudflare-builds.json` and sync to Cloudflare with `scripts/cf-builds.mjs` (`plan`, `apply`, `pull`), instead of being kept by hand in the dashboard. Previews now run `pnpm cf:build` / `pnpm cf:preview` like the docs said, so pull request previews apply migrations to the dev database and report to Datadog, and only build when their Worker's paths change.
- The version stamp and bug button no longer float over the corner of the screen. The version, About and Report a
  problem sit at the foot of the main menu, and the pause menu has Report a problem and About.
- Issue triage runs nightly on GitHub Copilot (the CLI, Free plan) and turns each new report into a spec a coding
  agent can work from: a clear title, what should happen versus what does, steps to reproduce, "done when" checks,
  likely files and routing, plus the same spec as JSON. One Copilot request covers the whole night's reports. It can
  also run by hand on chosen issues, updates its own comment instead of adding another, labels reports a maintainer
  filed outside the game `from: dev`, and falls back to Claude or Gemini when Copilot fails. Its workflow runs on a pinned
  `ubuntu-26.04` with current checkout and setup-node actions.

- A development agent (`docs/agents/daily-dev.md`, `/daily-dev` in Claude Code) turns up to five triaged
  developer and admin reports a day into checked, merged pull requests, cuts a release, tells each reporter what
  shipped and keeps a pinned daily log. It runs in short shifts, one issue each, and keeps its progress on GitHub
  (a draft PR with a checklist and a note for the next run), so a run that stalls or runs out of budget is picked
  up by the next one instead of starting over. Issue triage now also spots duplicates and reports to fix together.
  `main` only takes pull requests that pass `ci-ok`, and `scripts/release.mjs` can release through a pull request
  (`--no-tag`, then `--tag` after the merge).
- CI runs on a pinned `ubuntu-26.04` and Node 26 with the current checkout, setup-node, pnpm and cache actions. It
  cancels superseded pull request runs, caches Playwright's browser, skips the test job for changes to docs alone,
  and ends in a single `ci-ok` check that branch rules can require.
- Refreshed the title-screen subtitle ("Arcane spells, sharp steel, and duels with a twist.") with responsive sizing
  for narrow screens.

### Fixed

- One-handed axes held in the right hand now point upright instead of upside down in character previews and combat.
- Issue triage no longer fails on every issue. Its free fallback, GitHub Models, was retired.

## [0.8.2] - 2026-11-28

### Added

- Datadog Real User Monitoring in the client (views, interactions, resources, long tasks, 20% session replay with
  inputs masked), including WebSocket connection tracking for the matchmaker, match rooms and horde runs. Socket
  URLs are reported without their query string, so guest ids stay out. The app ID and client token live in
  `apps/client/.env`, and RUM stays off on localhost.

## [0.8.1] - 2026-11-28

### Changed

- Bigger, faster fights: melee swings lunge forward (0.7 m light, 1.2 m heavy) with a 90° arc (was 65°), and you
  keep 45% of your speed while attacking (was 30%). In horde runs the player moves 15% faster and every enemy 25%.
- The free-aim crosshair stays fixed at screen center, and the camera looks further ahead so the center matches
  where shots go.
- Rooms get readable names like `grumpy-moist-badger-4821` (and `casual-…`, `ranked-…`, `horde-…`) instead of
  random hex ids.

### Fixed

- Losing a horde run online no longer looks like a dropped connection: the final snapshot is always sent, and the
  client stops predicting once the server ends the match.

## [0.8.0] - 2026-11-28

### Added

- Camera-facing aim: your fighter faces where the camera points, so WASD strafes; a crosshair shows where ranged
  attacks go.
- Two new Contraptions: the Thunder Bucket (two-handed blunderbuss, a 7-pellet cone, 2 shells) and the Long
  Argument (two-handed long gun, slow aimed shots up to 40 m). Every gun now keeps its own magazine.
- Sorcerer magic schools, chosen at character creation: Arcane (+10% spell damage), Fire (burn), Frost (slow) and
  Storm (+60% poise damage). Bolts and beams take the school's color.
- Field guide at /docs: world background, rules, controls, every class with its skill tree, items, armor, traits,
  blessings and enemies, read from the game's own data. Linked from the main menu.
- Active blessings show as badges on the player plate; the blessing picker is a centered card with an icon per
  blessing.
- Three more Contraptions: the Hand Crank (two-handed crank repeater), The Bad Idea (two-handed flamethrower whose
  hits burn) and the Boom Pot (thrown bomb that explodes for area damage).
- Guns are carried at low ready and raised to the shoulder over the wind-up before they fire; left-hand guns use a
  two-handed raise.
- Report a bug: a button beside the speaker (and in the pause menu) opens a prefilled GitHub issue form with the
  game version, mode, class and setup.
- An issue-triage bot (GitHub Actions + Claude) summarizes new reports against the field guide, flags intended
  behavior, asks for missing details and labels the issue. Needs an `ANTHROPIC_API_KEY` repository secret.
- `/llms.txt`, `/docs/llms.txt` and `/llms-full.txt`: the field guide in markdown for LLMs, generated from the
  game's data.
- Claude Code multi-agent router harness (`.claude/agents/`, `/route`, `/triage-brief`, and a `packages/sim`
  determinism `PostToolUse` hook) that uses Haiku for intake/verification and routes implementation to domain
  specialists on Sonnet or Opus.

### Changed

- Issue triage bot (`scripts/triage/triage.ts`) now uses hybrid provider auto-fallback (`ANTHROPIC_API_KEY` Haiku →
  `GEMINI_API_KEY` Gemini Flash free tier → built-in GitHub Models free tier) and appends a collapsed developer
  routing brief mapping issues directly to `/route #<issue>`.

- The in-match controls list is hidden behind a small H chip (it opens on its own for a few seconds in your first
  match). Hand plates and class-resource lines are shorter; ability how-tos moved into the controls list.
- The shop shows one row per item with a buy button per metal tier, instead of separate Iron and Steel rows.
- Bee Bolts homes harder and is only offered to fighters who can fire bolts.

### Fixed

- Blessings and the horde HUD no longer carry over into the next match after quitting.
- Big Head Mode now makes your head big.
- The mouse is released as soon as a match ends, so the results screen is clickable without pressing Escape.
- Axes (and other front-and-back weapons) no longer face the wielder in the right hand; guns point forward in
  either hand and in every pose instead of sideways.
- The camera no longer clips into the stands near the arena edge; it rises to look over the barrier.
- Sorcerer beams come from the casting hand instead of the head; bolts and tracers fly at chest height.
- On machines without a GPU (software WebGL), the game switches to a low-quality mode (no glow, shadows or
  crowd, half resolution) and the sim catches up on slow frames, so matches no longer run in slow motion.
  `?quality=low|high` overrides the detection.
- Quick clicks and key taps shorter than one frame are no longer lost on slow machines.

## [0.7.1] - 2026-11-28

### Changed

- Production moves to edgewrath.dashtag.gripe; edgewrath.kyletaylor.dev keeps serving the same build.

## [0.7.0] - 2026-11-28

### Added

- Golden-hour colosseum arena: sand floor, braziers on the barrier, a podium wall with gates, nine tiers of seating
  and an arcade with pennants.
- A crowd of about a thousand seated figures that jumps and roars on crits, knockouts, guard breaks, parries and
  boss waves.
- Audible wind-up tells for ranged attacks: a hammer click for guns and bows, a rising hum for spells and chords.
- Version, commit and build time shown in muted text at the bottom of the menus.
- This changelog, and a release script that versions each production deploy.

### Changed

- Pistol tap wind-up 0.12 → 0.42 s (recovery 0.25 → 0.2 s), pistol fan wind-up 0.15 → 0.45 s, staff bolt
  30 → 22 m/s with a 0.3 → 0.36 s wind-up, so every ranged attack can be parried by reaction (at least 0.4 s from
  wind-up to impact at 6 m, quickened or not).

### Fixed

- Mouse clicks attack again and moving the mouse turns the camera (Babylon's cancelled pointer events had been
  suppressing the mouse events the input code listened for).
- Light-armor dodges roll head over heels again on the 3D character models, instead of a short hop.

## [0.6.0] - 2026-11-28

### Added

- Synthesized sound effects for every combat event: swings, hits, blocks, parries, crits, fumbles, dodges, shots,
  class abilities, waves, and round and match results, panned by screen position.
- Menu sounds on hover and click, with separate confirm, back and dice sounds.
- A 120 BPM Bard backing track locked to the sim's beat clock.
- Volume slider and mute (corner speaker button or M), saved in the browser.

## [0.5.0] - 2026-11-28

### Changed

- Menus and HUD restyled as a character sheet over the arena: warm neutral palette with one red accent, Bricolage
  Grotesque, Fraunces and JetBrains Mono, line icons instead of emoji, score boxes for numbers, loot cards with
  tier stamps, and a nameplate under the 3D fighter.
- HUD meters put the label and value above a slim track; HP shows a tick every 20 HP.
- Calmer, sentence-case copy across menus, announcer and popups.
- Panels stack on narrow screens instead of overlapping.

### Fixed

- The resource meter's damage trail no longer starts full and drains when a match begins.

## [0.4.0] - 2026-11-28

First production release, at edgewrath.kyletaylor.dev.

### Added

- Bard, Paladin and Rogue classes, and three-branch skill trees with respec for all five classes.
- Ranked play with Glicko-2 ratings and rating-plus-region matchmaking, alongside casual quick match.
- Production environment: its own D1 database and R2 asset bucket, served from a custom domain.

## [0.3.0] - 2026-11-28

### Added

- Horde mode: waves of skeletons and bosses, blessings between waves, boss material drops, and a blacksmith for
  mythic gear, run server-side in a HordeRun Durable Object.
- KayKit Adventurers and Skeletons models with sim-driven animation.

## [0.2.0] - 2026-11-28

### Added

- Accounts and economy: D1 schema and API worker for characters, loadouts, shop and stash.
- Metal tiers, traits, taunts and economy tables.
- Casual PvP rewards paid from the MatchRoom with server-resolved gear.
- Guest accounts with full server-side progression and no sign-in.
- Dev environment deployment.

## [0.1.0] - 2026-11-28

### Added

- Third-person 1v1 duel against the AI: two-handed tap and hold attacks, block and parry, dodge, stamina, poise and
  stagger, d20 crits and fumbles, and Barbarian and Sorcerer class resources.
- Online duels through a MatchRoom Durable Object with client prediction.
- Splash screen, character creation, gear screen and mode wizard.
- Mouse and keyboard and gamepad controls, with button prompts that follow the device.

[Unreleased]: https://github.com/kyletaylored/edgewrath/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/kyletaylored/edgewrath/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/kyletaylored/edgewrath/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/kyletaylored/edgewrath/compare/v0.8.2...v0.9.0
[0.8.2]: https://github.com/kyletaylored/edgewrath/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/kyletaylored/edgewrath/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/kyletaylored/edgewrath/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/kyletaylored/edgewrath/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/kyletaylored/edgewrath/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/kyletaylored/edgewrath/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/kyletaylored/edgewrath/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/kyletaylored/edgewrath/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kyletaylored/edgewrath/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kyletaylored/edgewrath/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kyletaylored/edgewrath/releases/tag/v0.1.0
