# EdgeWrath

A browser-based, third-person 1v1 fighting game with dice crits, written in Babylon.js + TypeScript. The
authoritative realtime server runs on Cloudflare Durable Objects. See [`prd.md`](prd.md) for the product spec and
[`docs/decisions.md`](docs/decisions.md) for the choices made while building it.

**Status:** M1 (offline combat prototype) and M2 (networked 1v1 spike) are done. M2 go/no-go: **GO** on Durable
Objects.

## Layout

```
apps/client/        Babylon.js + Vite game client
packages/sim/       Pure TS deterministic combat simulation (shared by client and server)
packages/content/   Tunables: classes, items, armor, match rules
packages/protocol/  Client/server message types and validation
workers/realtime/   Worker + Durable Objects: MatchRoom, Matchmaker; serves the client build
workers/api/        Worker stub for M3 (auth, characters, shop) on D1
tests/e2e/          Playwright smoke and netcode tests
```

## Run it

Requires Node ≥ 22 and pnpm.

```powershell
pnpm install
```

Play offline against the AI at http://localhost:5173:

```powershell
pnpm dev
```

Play online locally. Start the realtime Worker in one terminal (`pnpm build` first, so it has assets to serve):

```powershell
pnpm build; pnpm dev:realtime
```

Then open http://localhost:5173 (Vite proxies `/parties` to `wrangler dev`) in two tabs, enter the same room code, and
press **Online 1v1**. Leave the code empty to use the matchmaker.

Useful URL parameters: `?autostart=offline&cls=sorcerer&armor=heavy&foe=barbarian&ai=brawler&training`,
`?autostart=online&room=abc`, `?lag=150&loss=2` (network conditioner), `?seed=42`. Press **F3** to toggle the netcode
overlay.

## Controls

| Action                           | Mouse/Keyboard | Gamepad            |
| -------------------------------- | -------------- | ------------------ |
| Move / camera                    | WASD / mouse   | Left / right stick |
| Left / right hand (tap, hold)    | LMB / RMB      | LT / RT            |
| Block (early = parry)            | Q              | LB                 |
| Class ability (Rage / metamagic) | E              | RB                 |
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

## Deploy

Deploys are manual:

```powershell
pnpm deploy:dev
```

```powershell
pnpm deploy:production
```

Both build the client and run `wrangler deploy --env <env>` for `edgewrath-realtime`.
