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
3. Build and open `/docs` to confirm it renders, and that nothing removed is still described. The markdown
   versions (`/llms.txt`, `/llms-full.txt`) come from `apps/client/src/docs/markdown.ts`: give new concepts a line
   there too. The issue-triage bot reads `llms-full.txt`, so a gap there means worse bug triage.
4. Add a CHANGELOG entry under **Unreleased** (see Releases).

## Weapons

- Item models attach to KayKit hand slots. In the idle, run and melee poses, slot `+Y` points forward, so blades
  run along `+Y`. Slot `X` is up in the left hand and down in the right, so the two hands are 180° apart about the
  grip. The ranged aim clips are different: the right hand's `+X` points forward and `+Y` up. Measure the real
  pose with animation blending off before trusting a screenshot.
- A model with a front and back along `X` (an axe head, a cleaver) needs to be in `FLIP_IN_RIGHT_HAND` in
  `apps/client/src/render/KayKitFighterView.ts`. Shields don't, because their face mirrors outward on its own.
- **Every new weapon:** check it in both hands, side-on, before shipping. Two-handers attach to the right hand.
  Give it an icon (`ITEM_ICON`) and a procedural fallback in both fighter views.
- Ranged attacks must stay parryable. A test holds every one to at least `MIN_RANGED_REACTION` (0.4 s) from
  wind-up to impact at 6 m, quickened or not.
- Guns (Contraptions) keep their own ammo in `fighter.ammo[itemId]`.
- Procedural guns are built barrel-along-`+X`, up-along-`+Y`, and listed in `GUNS` (KayKitFighterView). `aimGuns()`
  points them along the facing after animations run: low ready at rest, level by 70% of the wind-up. A new gun
  needs an entry there, a model in both fighter views, and a check side-on at rest and firing in both hands.

## Releases

- Record every change in [CHANGELOG.md](CHANGELOG.md) (Keep a Changelog) under **Unreleased** as you make it.
- `main` takes only pull requests: a ruleset requires the `ci-ok` check (`.github/workflows/ci.yml`), squash merges
  and no force-pushes, with no bypass. Work on a branch and open a PR; merging it deploys production (Workers Builds).
- Releases go through a PR too: `node scripts/release.mjs <patch|minor> --no-tag` on a branch, merge it, then on
  `main` run `node scripts/release.mjs --tag` and `git push origin vX.Y.Z`. (`pnpm release` without `--no-tag` tags
  locally, which only works where you can push to `main`.) `pnpm deploy:dev` deploys any commit to dev.
- Ask before deploying to production or pushing to GitHub. The exception is the daily development agent below, which
  merges and releases on its own within `docs/agents/daily-dev.md`.

## Daily development agent

A scheduled agent (Claude Code `/daily-dev`, or any agent told to follow `docs/agents/daily-dev.md`) runs several
times a day. Each run is a short shift: it resumes an unfinished agent PR if there is one, otherwise takes the next
triaged `from: dev` / `from: admin` issue (or a group the triage marked `ship_with`), and merges it when `ci-ok`, the
Cloudflare Previews and its own review pass. Up to 5 merge a day, and a release is cut once nothing is in flight.
Runs don't remember each other, so progress lives in GitHub: the `agent:working` label, a pushed `agent/<n>-<slug>`
branch, a draft PR's Progress checklist and an `<!-- agent-run -->` note for the next run. It comments on shipped
issues and keeps one comment a day on the pinned `Daily dev log` issue. Labels it uses: `agent:working`, `agent:hold`
(skip this issue), `agent:needs-human` (a PR waiting on you), `agent:shipped`, `agent:log`. It never touches
`.github/`, `.claude/`, Cloudflare or Wrangler config, migrations, sign-in or the triage, and holds issues that need
them. Change its behavior in `docs/agents/daily-dev.md`.

## Workers Builds (Cloudflare CI)

Both Workers (`edgewrath-api` and `edgewrath-realtime`) are connected to this repo in Workers Builds. Their build settings (production branch, root directory, build, deploy and Preview commands, watch paths, build variables) aren't read from Wrangler config; they live in Cloudflare and are kept in [cloudflare-builds.json](cloudflare-builds.json). Change them in that file, never in the dashboard, and sync with `scripts/cf-builds.mjs`:

- `node scripts/cf-builds.mjs plan` shows how Cloudflare differs from the file; `apply` makes Cloudflare match it. Both need `CLOUDFLARE_ACCOUNT_ID` and a user-owned `CLOUDFLARE_API_TOKEN` (Workers Builds Configuration Edit, Workers Scripts Read); `apply` also needs `DD_API_KEY` set when a build secret is missing. Ask before running `apply`: it changes what deploys.
- `node scripts/cf-builds.mjs pull --worker edgewrath-api --worker edgewrath-realtime` prints the live settings in the file's format, for checking drift after a dashboard change.

The `cf:*` scripts in each Worker's `package.json` hold the real commands (client build, `wrangler deploy --env
production`, `wrangler preview`) and run them through `scripts/cf-ci.mjs`, which reports each build to Datadog CI
Visibility as a pipeline, and each production deploy as a DORA deployment. That needs a `DD_API_KEY` build variable
(secret) on both Workers; without it the commands still run and nothing is reported. The README badges read the
`Workers Builds: <worker>` check runs on `main`.

D1 migrations (`packages/db/migrations`) apply in the `edgewrath-api` build, as a `migrate` step before its deploy:
to `edgewrath-db` on `main`, and to `edgewrath-db-dev` for pull request previews (so a PR's migration reaches the
shared dev database before it merges). A failed migration stops the deploy. Only the API runs them, so a change
that both migrates and needs the new schema in `edgewrath-realtime` can briefly run the realtime Worker against
the old schema if its build finishes first; keep migrations additive (new columns and tables, nothing dropped or
renamed in the same release that stops using them).

- Watch paths (`pathIncludes` in `cloudflare-builds.json`) are the same for production and Previews: each Worker's folder, the workspace packages it imports, and the root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` and `tsconfig.base.json`. A Worker that gains a workspace dependency needs its path added in both places.
- Pull requests run `wrangler preview` on the top-level Worker, which uses the `previews` block in each
  `wrangler.jsonc` (dev database, bucket and API). Never point `previews` at production resources.
- A push to `main` deploys to production.

## Observability

- Workers Observability exports logs and traces to the account's `datadog-logs` / `datadog-traces` OTLP
  destinations (the `observability` block). Keep `redact_query_string: true`: socket URLs carry guest ids and the
  Discord callback carries the OAuth code.
- Log with `logInfo` / `logError` and tag spans with `tagSpan` from each Worker's `src/telemetry.ts`. Ids only, no
  tokens, cookies or profiles.
- RUM (`apps/client/src/main.ts`) sends `traceparent` on same-origin `/api/` calls. It joins the Worker trace only
  because each zone's Cloudflare Traces setting accepts incoming trace context. Sockets can't carry headers, so
  socket spans are matched by `edgewrath.room`.

## Bug reports

- The in-game Report a problem dialog (`ui/BugReport.ts`) posts to `POST /api/reports`
  (`workers/api/src/reports.ts`), which files the issue with the `GITHUB_REPORTS_TOKEN` secret (fine-grained:
  Issues and Contents read/write on the repo). Screenshots and logs are committed to the orphan
  `report-attachments` branch and embedded, so they're public like the issue. Labels: `bug` / `enhancement` /
  `question`, `from: player|dev|admin` (the reporter's role) and `needs-triage`. Players appear by a short account
  id only; never put player names, usernames or emails in an issue.
- Without the API (offline, or no token) the dialog opens `.github/ISSUE_TEMPLATE/bug_report.yml` prefilled by
  field id. Renaming a form field id breaks the prefill, so change both together. Never put player data in the URL.

## Accounts and roles

- Sign-in: guest (cookie only), username + password (PBKDF2, no email), Google (`GOOGLE_CLIENT_ID` /
  `GOOGLE_CLIENT_SECRET`), Discord, and dev login outside production. Signing up or linking Google as a guest
  upgrades that guest in place, so progress is kept. Logic lives in `packages/db/src/auth.ts`.
- The username is the public name: `accounts.username` is its lowercase key (unique) and `display_name` holds it as
  typed. It needs no password (`PUT /api/account/username`); Google and Discord accounts start without one and
  `needsUsername` makes the menu ask. Guests keep "Guest ABCD"; dev logins keep "<name> (dev)".
- Online matches show opponents' usernames over their heads (`players` server message from `MatchRoom`, drawn by
  `Hud.setNameplates`). Devs and admins are purple (`--staff`). Never let a client choose its own name or role.
- Roles (`accounts.role`): `player`, `dev`, `admin`. Admins manage accounts on the admin page (`ui/flow/adminPage.ts`,
  `/api/admin/*`, logic in `packages/db/src/admin.ts`): a paged, filtered, sorted table and per-account actions
  (role, rename, reset link or temporary password, sign out everywhere, suspend, delete). Nobody acts on their own
  account there, and the last admin can't be suspended, deleted or demoted. Suspended accounts (`suspended_at`)
  fail every sign-in and session lookup.
- Invites (`invites`, 7 days, hashed token): admins invite an email with a role; `/#invite=<token>` opens a dialog
  to sign up or in (password, or Google via an `ew_invite` cookie through the round trip), which applies the role
  (never lowering one) and confirms the email. The first admin is set with the D1 command in
  `workers/api/wrangler.jsonc`. There is always at least one admin.
- Email goes through Cloudflare Email Sending (the `EMAIL` `send_email` binding and `EMAIL_FROM` var in
  `workers/api/wrangler.jsonc`; the sender's domain must be onboarded). Players add an address on the Account
  page and confirm it from a link (`email_tokens`, hashed, 24 h); a confirmed email signs in like a username and
  enables "Forgot your password?" (1 h single-use link to `/#reset=<token>`, kept out of logs and RUM). Accounts
  without one still need an admin reset. Logic: `packages/db/src/email.ts`, mail: `workers/api/src/mail.ts`.
- `.github/workflows/issue-triage.yml` runs `scripts/triage/triage.ts` nightly (08:23 UTC, best effort; the daily agent also runs it first) on every open issue
  without a triage comment, in one Copilot prompt per batch of 10 (one premium request), or on demand (Run workflow
  with issue numbers or `untriaged`). Issues a maintainer filed outside the game get `from: dev`. It turns each report into an agent-ready spec (clear title, expected/actual,
  repro steps, acceptance checks, likely files, routing) posted as one comment marked `<!-- edgewrath-triage -->`
  with the spec as JSON, sets kind/area/severity labels, and retitles the issue. Copilot gets read-only access to
  the code (no shell, writes, URLs or GitHub tools) and the script does all writing; keep it that way, because issue
  text is untrusted.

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

## Multi-agent router harness

Project subagents live in `.claude/agents/`, slash commands in `.claude/commands/`, and the sim determinism hook in
`.claude/settings.json` + `.claude/hooks/check-sim-determinism.mjs`.

- **`/route <task or #issue>`** — full router workflow:
  1. `router-scout` (`haiku`, read-only) localizes affected packages/files/invariants and emits a Grounded Routing Brief
     without guessing unverified fixes.
  2. Delegate implementation to the right specialist(s):
     - `content-docs-specialist` (`sonnet`): `packages/content`, `/docs` field guide, `CHANGELOG.md`.
     - `client-render-ui` (`sonnet`): `apps/client/src/{render,ui,audio,input,game}` (KayKit models, HUD, camera, FX).
     - `sim-combat-architect` (`opus`): `packages/sim` deterministic combat/horde/AI/replay and cross-package features.
     - `netcode-backend-architect` (`opus`): `workers/*`, `packages/protocol`, `packages/db`, `apps/client/src/{net,profile}`.
  3. `qa-verifier` (`haiku`, read-only) runs `pnpm verify`, determinism checks, and `/docs` + `CHANGELOG.md` hygiene.
- **`/triage-brief <task or #issue>`** — runs `router-scout` (`haiku`) only for planning without editing files.
- A `PostToolUse` hook automatically blocks `Math.random()`, `Date.now()`, `new Date()`, `performance.now()`, and
  `crypto.randomUUID()` edits inside `packages/sim/src/`.
- `scripts/triage/triage.ts` tries `COPILOT_GITHUB_TOKEN` (Copilot CLI, Free plan, auto model; a fine-grained token
  with only the Copilot Requests permission) → `ANTHROPIC_API_KEY` (`claude-haiku-4-5`) → `GEMINI_API_KEY`, falling
  through when one fails. GitHub Models is retired, so there is no secret-free fallback. Its routing maps straight to
  `/route #<issue>`. Test locally with `TRIAGE_DRY_RUN=1` (prints instead of writing).
