---
title: "perf(db): add lesson(date, status) index for session link reminder cron"
description: "Add composite index lesson_date_status_idx on lesson(date, status) with additive migration 0103, TDD verification, and runbook/changelog updates for issue #1053."
status: completed
priority: P1
effort: "2h"
tags: [db, perf, migration, drizzle, cron]
created: 2026-11-29
---

# perf(db): add lesson(date, status) index for session link reminder cron

Tracking: #1053 (follow-up after #1051)
Mode: `beta` (target `develop`, `--ship`, `--advice`)

## Overview

`runSessionLinkReminderCron` (`apps/server/src/lib/notifications/session-link-reminder.ts`) runs every 10 minutes across all organizations filtering `lesson` by `inArray(lesson.date, [todayISO, tomorrowISO])` and `eq(lesson.status, "upcoming")`. `packages/db/src/schema/lesson.ts` currently defines only `lesson_org_idx`, `lesson_enrollment_idx`, and `lesson_class_date_idx`, causing SQLite/D1 to execute a full table scan (`SCAN lesson`) on every tick. Adding a non-unique composite index `lesson_date_status_idx` on `(date, status)` via additive migration `0103_lesson_date_status_idx.sql` switches the query plan to `SEARCH lesson USING INDEX lesson_date_status_idx (date=? AND status=?)` while `/readyz` (`apps/server/src/routes/readiness.ts`) automatically enforces index presence.

## Advisor Scope Lock

- **Locked Scope:**
  - Add `index("lesson_date_status_idx").on(table.date, table.status)` in `packages/db/src/schema/lesson.ts`.
  - Generate additive migration `0103_lesson_date_status_idx.sql` via `pnpm --filter @teacher-os/db exec drizzle-kit generate --name lesson_date_status_idx`.
  - Write TDD tests in `packages/db/src/schema/lesson.test.ts`, `apps/server/src/readiness.test.ts`, and `apps/server/src/lib/notifications/session-link-reminder.test.ts`.
  - Document migration `0103` in `docs/production-release-runbook.md` and record the change under `## 2026-11-29` in `CHANGELOG.md`.
  - Phases 1–3 implement and verify all local CI-parity gates; the outer `ak-vibe --ship --beta --advice` pipeline executes local review, beta PR ship/merge to `develop`, staging CI convergence, and mandatory POT comment on issue #1053.
- **Explicit Non-Goals:**
  - Do NOT modify `runSessionLinkReminderCron` logic or SQL query structure.
  - Do NOT modify `apps/server/src/routes/readiness.ts` (it derives `REQUIRED_OBJECTS` dynamically from schema exports).
  - Do NOT add extra unrequested indexes or convert `lesson_date_status_idx` into a partial or unique index.
  - Do NOT bump `package.json` version (`0.0.32` is bumped only on `develop -> main` release promotions).
  - Do NOT run full Playwright E2E locally (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Eliminate `SCAN lesson` in `runSessionLinkReminderCron` with `lesson_date_status_idx (date, status)` | P1 |
| 2 | Ship clean additive Drizzle migration `0103_lesson_date_status_idx.sql` verified against `/readyz` and Alchemy flat migrations | P1 |
| 3 | Document index-only rollback behavior accurately in `docs/production-release-runbook.md` and `CHANGELOG.md` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: TDD Tests (RED)](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Schema and Migration (GREEN)](./phase-02-schema-and-migration.md) | Pending |
| 3 | [Phase 3: Docs and Verification](./phase-03-docs-and-verification.md) | Pending |

## Success Criteria

- [x] `packages/db/src/schema/lesson.ts` declares `index("lesson_date_status_idx").on(table.date, table.status)`.
- [x] `packages/db/src/migrations/0103_lesson_date_status_idx.sql` contains only `CREATE INDEX \`lesson_date_status_idx\` ON \`lesson\` (\`date\`,\`status\`);` and passes `packages/infra/src/flat-migrations.test.ts`.
- [x] `EXPLAIN QUERY PLAN` on the captured `runSessionLinkReminderCron` query uses `SEARCH lesson USING INDEX lesson_date_status_idx` with no `SCAN lesson`.
- [x] `apps/server/src/readiness.test.ts` confirms `"lesson_date_status_idx"` is in `PROBE_QUERY` and dropping it returns `503 {"ok":false}`.
- [x] `docs/production-release-runbook.md` and `CHANGELOG.md` accurately document migration `0103` (without `package.json` version bump).
- [x] `VITEST_SKIP_SLOW=1 pnpm --filter server test`, `pnpm exec turbo run test:ledger --filter=server`, `pnpm --filter @teacher-os/db test`, `pnpm --filter @teacher-os/infra test`, `pnpm exec turbo run test --concurrency=2 --filter=!web --filter=!server`, `pnpm exec turbo run test --filter=web`, `pnpm test:ci-workflow && pnpm test:topology-drift && pnpm test:devserver-watchdog && pnpm test:design-compare && pnpm test:discord-changelog`, `pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, and `VITE_SERVER_URL=http://localhost:8000 pnpm build` all exit 0.

## Red Team Review

### Session — 2026-11-29
**Findings:** 4 unique (0 Critical, 1 High, 3 Medium — 4 accepted, 0 rejected)
**Severity breakdown:** 0 Critical, 1 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `loggedDb` passed without `as unknown as Db` cast and `captured[0]!` non-null assertion | High | Accept | Phase 1 (Task 1.3) |
| 2 | Task 1.3 seed spec omitted `seedOrgWithOwner` and required `time`/`zoom` fields | Medium | Accept | Phase 1 (Task 1.3) |
| 3 | Task 1.3 query-capture regex needed explicit Drizzle quoted-identifier match (`from "lesson"`) | Medium | Accept | Phase 1 (Task 1.3) |
| 4 | Phase 3 omitted `test:ledger`, `test:topology-drift`, and non-web/server workspace tests; scope boundary clarification | Medium | Accept | `plan.md`, Phase 3 (Task 3.3) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-schema-and-migration.md`, `phase-03-docs-and-verification.md`
- Decision deltas checked: 4 (`loggedDb as unknown as Db`, `seedOrgWithOwner` + `time`/`zoom` + explicit `FROM` regex, full CI-parity local gates in Phase 3 + `plan.md`, scope boundary between Phases 1–3 and `ak-vibe` Steps 10–13)
- Reconciled stale references: 2 (`plan.md` Success Criteria & Locked Scope aligned with `phase-03-docs-and-verification.md`)
- Unresolved contradictions: 0

## Validation Log

### Verification Results
- **Tier:** Standard (Fact Checker + Contract Verifier)
- **Claims checked:** 18
- **Verified:** 18 (after fixing Task 1.3 `loggedDb as unknown as Db` cast and empirically confirming SQLite `EXPLAIN QUERY PLAN` via `@libsql/client`) | **Failed:** 0 | **Unverified:** 0

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-schema-and-migration.md`, `phase-03-docs-and-verification.md`
- Decision deltas checked: 4
- Reconciled stale references: 0
- Unresolved contradictions: 0

<!-- slug: 1053-lesson-date-status-index -->
