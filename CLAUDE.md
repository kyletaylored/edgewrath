# EdgeWrath: project instructions

Browser 1v1 fighter: Babylon.js client (`apps/client`), a pure-TS deterministic sim shared by client and server
(`packages/sim`), all game data in `packages/content`, Cloudflare Workers and Durable Objects (`workers/*`), and
D1 (`packages/db`). The spec is [PRD.md](PRD.md); decisions are logged in [docs/decisions.md](docs/decisions.md).

## Docs (the /docs field guide)

The player-facing field guide is served at `/docs` (`apps/client/docs/index.html`, rendered by
`apps/client/src/docs/main.ts`). It reads every number and list from `@edgewrath/content`, and the world
background lives in `packages/content/src/lore.ts`.

**Whenever you add, change or remove** a class, ability or class resource, item or weapon, armor, trait, skill,
blessing, enemy, magic school, control, or a core rule (parry window, rounds, dice, proficiency):

1. Put the data and any player-facing text (name, flavor, `text`) in `packages/content`, not in client code.
2. Check the field guide shows it correctly. New categories, kinds or concepts need a section or a line in
   `src/docs/main.ts` (for example, a new `ItemAction` kind needs a case in `action()`). New lore goes in `lore.ts`.
3. Build and open `/docs` to confirm it renders, and that nothing removed is still described.
4. Add a CHANGELOG entry under **Unreleased** (see Releases).

## Weapons

- Item models attach to KayKit hand slots. Slot `+Y` points forward in every pose, so blades, barrels and necks
  run along `+Y`. Slot `X` is up in the left hand and down in the right, so the two hands are 180° apart about the
  grip.
- A model with a front and back along `X` (an axe head, a cleaver) needs to be in `FLIP_IN_RIGHT_HAND` in
  `apps/client/src/render/KayKitFighterView.ts`. Shields don't, because their face mirrors outward on its own.
- **Every new weapon:** check it in both hands, side-on, before shipping. Two-handers attach to the right hand.
  Give it an icon (`ITEM_ICON`) and a procedural fallback in both fighter views.
- Ranged attacks must stay parryable. A test holds every one to at least `MIN_RANGED_REACTION` (0.4 s) from
  wind-up to impact at 6 m, quickened or not.
- Guns (Contraptions) keep their own ammo in `fighter.ammo[itemId]`.

## Releases

- Record every change in [CHANGELOG.md](CHANGELOG.md) (Keep a Changelog) under **Unreleased** as you make it.
- `pnpm release <patch|minor>` cuts a version, commits and tags it. `pnpm deploy:production` only deploys a clean,
  tagged release; `pnpm deploy:dev` deploys any commit.
- Commit straight to `main` during main development (no feature branches yet).
- Ask before deploying to production or pushing to GitHub.

## Working here

- Node comes from fnm and isn't on PATH. In bash, prefix commands with
  `export PATH="/c/Users/Kyle/AppData/Roaming/fnm/node-versions/v26.13.0/installation:$PATH"`, and set
  `WRANGLER_SEND_METRICS=false` for Wrangler.
- Checks:
  - `pnpm verify` runs typecheck, lint and unit tests.
  - `pnpm exec playwright test` runs the offline e2e suite.
  - Set `EDGEWRATH_API_URL` and `EDGEWRATH_NET_URL` to a deployed URL to include the account and netcode tests.
- Gameplay numbers live in `packages/content`. The sim must stay deterministic: no `Math.random` or wall-clock
  time in `packages/sim`.
- UI direction (D-080/D-081): warm-ink neutrals, one red accent, gold only for the d20, crits and blessings, line
  icons from `ui/icons.ts`, sentence case, no emoji.
