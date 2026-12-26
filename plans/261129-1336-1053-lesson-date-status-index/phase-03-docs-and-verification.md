---
phase: 3
title: "Phase 3: Docs and Verification"
status: completed
priority: P1
effort: "45m"
dependencies: [2]
---

# Phase 3: Docs and Verification

## Goal
Document migration `0103` accurately in the release runbook and changelog (without bumping `package.json`), then pass all full local quality gates (`db`, `infra`, `server`, `biome`, `check-types`, `build`).

## Files to Create / Modify
- Modify: `docs/production-release-runbook.md`
- Modify: `CHANGELOG.md`

## Tasks & Steps

### Task 3.1 — Document migration `0103` in `docs/production-release-runbook.md`
- **Goal:** Record accurate preflight, `/readyz`, and index-only rollback behavior for migration `0103` in `docs/production-release-runbook.md`.
- **Target files and symbols:** `docs/production-release-runbook.md` (append section after migration `0101` section at EOF).
- **Steps:**
  - [x] Read lines 1040–1050 of `docs/production-release-runbook.md`.
  - [x] Append section `## Index \`lesson(date, status)\` cho cron nhắc link buổi học (migration 0103) — issue #1053` covering:
    1. Migration shape (`0103_lesson_date_status_idx.sql` is additive index-only `CREATE INDEX \`lesson_date_status_idx\` ON \`lesson\` (\`date\`,\`status\`);`, non-unique, zero data/column edits, optimizes `runSessionLinkReminderCron`).
    2. Pre-merge to `main` reminder: record D1 Time Travel bookmark or `wrangler d1 export … --remote`.
    3. Post-deploy check: `/readyz` (`apps/server/src/routes/readiness.ts`) includes `lesson_date_status_idx` in `REQUIRED_OBJECTS`, returning `200 {"ok":true}` only after `0103` applies (`503` if Worker deploys ahead of D1).
    4. Rollback accuracy: because `0103` does not alter `REQUIRED_COLUMN_TOTAL` and `PROBE_QUERY` filters by the running bundle's `REQUIRED_OBJECTS`, rolling back only the Worker to pre-`0103` on a migrated D1 keeps `/readyz` returning `200 {"ok":true}`; never manually run `DROP INDEX lesson_date_status_idx` on D1 because `d1_migrations` already recorded `0103_lesson_date_status_idx.sql` (subsequent deploys would skip `0103` and fail `/readyz` with `503`).
- **Success criteria:** `docs/production-release-runbook.md` accurately reflects index-only rollback semantics and has no stale claims.
- **Verify:** `no verification needed` (verified alongside Task 3.2 and Task 3.3).

### Task 3.2 — Record change in `CHANGELOG.md`
- **Goal:** Add a concise Vietnamese changelog entry for `#1053` under `## 2026-11-29` without modifying `package.json`.
- **Target files and symbols:** `CHANGELOG.md` (under `## 2026-11-29`, insert `### Changed` above `### Fixed`).
- **Steps:**
  - [x] Read lines 13–26 of `CHANGELOG.md`.
  - [x] Insert `### Changed` directly under `## 2026-11-29` (above `### Fixed`) with one bullet summarizing `lesson_date_status_idx`, `0103_lesson_date_status_idx.sql`, `runSessionLinkReminderCron` query-plan improvement, and `/readyz` index check, ending with `(#1053)`.
  - [x] Confirm `package.json` (`version: "0.0.32"`) has zero diff.
- **Success criteria:** `CHANGELOG.md` follows the repo's `Added -> Changed -> Fixed` section ordering and `package.json` is untouched.
- **Verify:** `git diff -- package.json` prints empty output.

### Task 3.3 — Run full local quality gates
<!-- Updated: Red Team - include test:ledger, non-web/server workspace tests, and root CI/topology script tests matching quality.yml -->
- **Goal:** Confirm zero regressions across all DB, Infra, Server, ledger, workspace, runbook/topology, lint, typecheck, and build gates (without running local full E2E).
- **Target files and symbols:** Workspace-wide verification matching `.github/workflows/quality.yml`.
- **Steps:**
  - [x] Run `pnpm --filter @teacher-os/db test`.
  - [x] Run `pnpm --filter @teacher-os/infra test`.
  - [x] Run `VITEST_SKIP_SLOW=1 pnpm --filter server test` (covering `readiness.test.ts`, `session-link-reminder.test.ts`, and `lesson-attendance-columns-migration.test.ts`) plus `pnpm exec turbo run test:ledger --filter=server`.
  - [x] Run `pnpm exec turbo run test --concurrency=2 --filter=!web --filter=!server`, `pnpm exec turbo run test --filter=web`, and `pnpm test:ci-workflow && pnpm test:topology-drift && pnpm test:devserver-watchdog && pnpm test:design-compare && pnpm test:discord-changelog` (guards `docs/production-release-runbook.md` invariants and full `quality.yml` parity).
  - [x] Run `pnpm exec biome check .` (if formatting fails, run `pnpm check:fix` then re-run `pnpm exec biome check .`).
  - [x] Run `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` and `VITE_SERVER_URL=http://localhost:8000 pnpm build`.
- **Success criteria:** Every gate command exits 0 with zero failures.
- **Verify:** `pnpm --filter @teacher-os/db test && pnpm --filter @teacher-os/infra test && VITEST_SKIP_SLOW=1 pnpm --filter server test && pnpm exec turbo run test:ledger --filter=server && pnpm exec turbo run test --concurrency=2 --filter=!web --filter=!server && pnpm exec turbo run test --filter=web && pnpm test:ci-workflow && pnpm test:topology-drift && pnpm test:devserver-watchdog && pnpm test:design-compare && pnpm test:discord-changelog && pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types && VITE_SERVER_URL=http://localhost:8000 pnpm build` exits 0.

## Verification
- [x] `pnpm --filter @teacher-os/db test` exits 0.
- [x] `pnpm --filter @teacher-os/infra test` exits 0.
- [x] `VITEST_SKIP_SLOW=1 pnpm --filter server test` exits 0.
- [x] `pnpm exec turbo run test:ledger --filter=server` exits 0.
- [x] `pnpm exec turbo run test --concurrency=2 --filter=!web --filter=!server` exits 0.
- [x] `pnpm exec turbo run test --filter=web` exits 0.
- [x] `pnpm test:ci-workflow && pnpm test:topology-drift && pnpm test:devserver-watchdog && pnpm test:design-compare && pnpm test:discord-changelog` exits 0.
- [x] `pnpm exec biome check .` exits 0.
- [x] `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` exits 0.
- [x] `VITE_SERVER_URL=http://localhost:8000 pnpm build` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
