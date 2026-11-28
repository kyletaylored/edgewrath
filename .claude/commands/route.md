---
description: Route a feature request, bug report, or GitHub issue (#N) through the EdgeWrath multi-agent harness (Haiku scout -> Sonnet/Opus specialist -> Haiku QA verifier).
argument-hint: <feature request, bug description, or #issue-number>
---

Orchestrate the following EdgeWrath task through the multi-agent router harness:

<task>
$ARGUMENTS
</task>

## Step 1 — Intake & Grounded Routing (Haiku)
Delegate to the **`router-scout`** subagent first. Pass it the raw `<task>` verbatim.
Wait for its **Grounded Routing Brief** containing:
- Task summary, complexity, and model tier
- Ordered specialist execution plan
- Verified candidate files & symbols
- Applicable EdgeWrath invariants
- Verification plan

If the task is trivially answered by existing docs/rules (e.g. a not-a-bug design question), stop and report that to the user without editing files.

## Step 2 — Specialist Execution (Sonnet / Opus)
Follow the execution plan from the Grounded Routing Brief:
- **`content-docs-specialist`** (`sonnet`) for `packages/content`, `/docs` field guide, and `CHANGELOG.md`.
- **`client-render-ui`** (`sonnet`) for `apps/client/src/{render,ui,audio,input,game}`.
- **`sim-combat-architect`** (`opus`) for `packages/sim` mechanics, timing/hit-window bugs, horde/AI, and cross-package architecture.
- **`netcode-backend-architect`** (`opus`) for `workers/realtime`, `workers/api`, `packages/protocol`, `packages/db`, and `apps/client/src/{net,profile}`.

Execution rules:
- Pass each specialist the **raw user task** AND the **Grounded Routing Brief** so they have full context without anchoring on unverified assumptions.
- Run specialists **sequentially** when one produces contracts/data needed by the next (e.g., `packages/content` or `packages/protocol` before `packages/sim` or `apps/client`).
- Run specialists **in parallel** only when their file ownership does not overlap.

## Step 3 — Verification Gate (Haiku)
After all specialists complete, delegate to **`qa-verifier`** (`haiku`) to run `pnpm verify`, determinism checks, `/docs` & `CHANGELOG.md` hygiene checks, and targeted Playwright E2E tests when client UI/rendering changed.

- If `qa-verifier` reports `FAIL`, route the exact failure output back to the owning specialist to fix, then re-run `qa-verifier`.

## Step 4 — Final Report
Present a concise summary to the user:
1. Agents invoked (and model tiers used)
2. Summary of changes (with file paths)
3. Verification status (`pnpm verify`, E2E, invariants)
4. Any manual follow-ups (e.g. visual check in both hands for new weapons, or asking before `git push` / deploy).
