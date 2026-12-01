# EdgeWrath

[![edgewrath-api](https://img.shields.io/github/check-runs/kyletaylored/edgewrath/main?nameFilter=Workers%20Builds%3A%20edgewrath-api&label=edgewrath-api&logo=cloudflare)](https://github.com/kyletaylored/edgewrath/commits/main)
[![edgewrath-realtime](https://img.shields.io/github/check-runs/kyletaylored/edgewrath/main?nameFilter=Workers%20Builds%3A%20edgewrath-realtime&label=edgewrath-realtime&logo=cloudflare)](https://github.com/kyletaylored/edgewrath/commits/main)

A browser-based, third-person 1v1 fighting game with dice crits, written in Babylon.js + TypeScript. The
authoritative realtime server runs on Cloudflare Durable Objects. See [`prd.md`](prd.md) for the product spec and
[`docs/decisions.md`](docs/decisions.md) for the choices made while building it.

**Status:** M1 (offline combat) and M2 (networked 1v1, go/no-go **GO** on Durable Objects) are done. M3 (accounts
and economy) is built: D1 schema, username and password accounts (Google and Discord optional), 5 character slots with
traits, stash-backed loadouts, a shop with daily rotation and sell-back, and server-paid casual PvP rewards. Guest
accounts need no sign-in. M4 (Horde) is built: waves, bosses, blessings, boss drops, the `HordeRun` Durable Object,
and Dragonscale crafting at the blacksmith. M5 is built: Bard, Paladin and Rogue are playable, all five classes
have 3-branch skill trees with respec, and Quick Match offers a casual queue (by Gear Score) and a ranked queue
(Glicko-2, Steel-normalized gear, 20-point skill budget), both region-aware. Characters and enemies use the
KayKit CC0 models.

## Layout

```
apps/client/        Babylon.js + Vite game client
packages/sim/       Pure TS deterministic combat simulation (shared by client and server)
packages/content/   Tunables: classes, items, armor, match rules
packages/protocol/  Client/server message types and validation
workers/realtime/   Worker + Durable Objects: MatchRoom, Matchmaker; serves the client build
packages/db/        Shared server data layer: schema/migrations, sessions, loadouts, shop, rewards
workers/api/        Worker: auth, characters, loadouts, shop and stash on D1 (reached via realtime /api/*)
tests/e2e/          Playwright smoke and netcode tests
```

## Run it

Requires Node ≥ 22 and pnpm.

```powershell
pnpm install
```

Fetch the third-party models (CC0, pinned; gitignored). Without them the game uses a procedural fallback rig:

```powershell
pnpm assets:fetch
```

Play offline against the AI at http://localhost:5173:

```powershell
pnpm dev
```

Play online locally, with accounts. This starts the realtime and API Workers together on one local D1 and
applies migrations first. Run `pnpm build` first so the realtime Worker has assets to serve:

```powershell
pnpm build; pnpm dev:realtime
```

Then open http://localhost:5173 (Vite proxies `/parties` to `wrangler dev`) in two tabs, enter the same room code, and
press **Online 1v1**. Leave the code empty to use the matchmaker.

Sign in locally with the main-menu **Dev login** box, or add `?devUser=alice`. Dev login only exists in the `dev`
and `local` environments.

Useful URL parameters: `?autostart=horde&wave=20` (offline horde), `?autostart=offline&cls=sorcerer&armor=heavy&foe=barbarian&ai=brawler&training`,
`?autostart=online&room=abc`, `?lag=150&loss=2` (network conditioner), `?seed=42`. Press **F3** to toggle the netcode
overlay.

## Controls

| Action                           | Mouse/Keyboard | Gamepad            |
| -------------------------------- | -------------- | ------------------ |
| Move / camera                    | WASD / mouse   | Left / right stick |
| Left / right hand (tap, hold)    | LMB / RMB      | LT / RT            |
| Block (early = parry)            | Q              | LB                 |
| Class ability (tap / hold)       | E              | RB                 |
| Dodge                            | Space          | B / ○              |
| Lock-on                          | Tab / MMB      | R3                 |
| Item set 1–4                     | 1–4            | D-pad              |

## Checks

```powershell
pnpm typecheck
```

```powershell
pnpm lint
```

```powershell
pnpm test
```

```powershell
pnpm test:e2e
```

The networked Playwright test needs a running realtime Worker:

```powershell
$env:EDGEWRATH_NET_URL = "https://edgewrath-realtime-dev.<account>.workers.dev"; pnpm test:e2e net
```

## Sign-in and reports

Players can stay guests, or create an account with a username and password (no email needed). Google and Discord
are optional extras that switch on once their secrets are set on the API Worker (`workers/api`):

| Feature | Secrets | Notes |
|---|---|---|
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client of type Web, redirect `https://<realtime host>/api/auth/google/callback` |
| Discord sign-in | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | See below |
| In-game reports | `GITHUB_REPORTS_TOKEN` | Fine-grained token on this repo with Issues and Contents read/write |
| Email (confirm address, reset password) | none: `send_email` binding + `EMAIL_FROM` var | Onboard the sender's domain: `npx wrangler email sending enable <domain>` |

Make the first admin with the D1 command in `workers/api/wrangler.jsonc`; after that, admins manage roles from the
in-game admin page (Account → Admin).

## Discord sign-in

1. Create an application at https://discord.com/developers/applications. Under **OAuth2**, add the redirect
   `https://<realtime host>/api/auth/discord/callback` (for local use, also add
   `http://localhost:8787/api/auth/discord/callback`).
2. Store its credentials as secrets on the API Worker (run in `workers/api`; each command prompts for the value):

```powershell
npx wrangler secret put DISCORD_CLIENT_ID --env dev
```

```powershell
npx wrangler secret put DISCORD_CLIENT_SECRET --env dev
```

For local `wrangler dev`, put the same two values in `workers/api/.dev.vars` (gitignored). The **Continue with
Discord** button appears in the sign-in dialog once both are set.

## Releases

Changes are recorded in [CHANGELOG.md](CHANGELOG.md) following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and semantic versioning. Add a line under **Unreleased** with each change, then cut a release before deploying to
production:

```powershell
pnpm release minor
```

That moves the Unreleased entries into a dated version section, bumps `package.json`, commits `Release vX.Y.Z` and
tags it. Use `patch` for fix-only releases; add `--dry` to preview. Push with `git push --follow-tags`.
`pnpm deploy:production` refuses to run unless HEAD is that tag and the tree is clean.

Every build stamps its version, commit and build time in muted text at the bottom right of the menus, for example
`v0.7.0 · 3575196 · 28 Nov 2026, 16:52 UTC`. Builds past the last release show `+N` commits (and `-dirty` for
uncommitted changes); dev and local builds add their environment.

## Deploy

Upload the models to the R2 bucket behind `/cdn/*` (once per asset change):

```powershell
pnpm assets:upload:dev
```


Deploys are manual:

```powershell
pnpm deploy:dev
```

```powershell
pnpm deploy:production
```

Both build the client and deploy `edgewrath-realtime`. Production only deploys a tagged release (see
[Releases](#releases)); dev deploys any commit. Deploy `edgewrath-api` first
(`pnpm --filter @edgewrath/api run deploy:dev`) and apply D1 migrations with
`pnpm --filter @edgewrath/api run migrate:dev`.

| Env        | URL                                                | D1                 | R2                     |
| ---------- | -------------------------------------------------- | ------------------ | ---------------------- |
| dev        | `https://edgewrath-realtime-dev.<account>.workers.dev` | `edgewrath-db-dev` | `edgewrath-assets-dev` |
| production | `https://edgewrath.dashtag.gripe` (Custom Domain; `edgewrath.kyletaylor.dev` also serves it) | `edgewrath-db`     | `edgewrath-assets`     |

Production has no dev login. Migrate it with
`wrangler d1 migrations apply edgewrath-db --env production --remote` (from `workers/api`), upload assets with
`node scripts/upload-assets.mjs --env production`, and smoke-test ranked with
`node scripts/smoke-ranked.mjs https://edgewrath.dashtag.gripe --guest`.
