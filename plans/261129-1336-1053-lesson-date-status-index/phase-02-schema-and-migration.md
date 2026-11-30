---
phase: 2
title: "Phase 2: Schema and Migration (GREEN)"
status: completed
priority: P1
effort: "30m"
dependencies: [1]
---

# Phase 2: Schema and Migration (GREEN)

## Goal
Declare `lesson_date_status_idx` on `lesson(date, status)` in the Drizzle schema, generate the additive `0103_lesson_date_status_idx.sql` migration cleanly, and turn all Phase 1 TDD tests green.

## Files to Create / Modify
- Modify: `packages/db/src/schema/lesson.ts`
- Create: `packages/db/src/migrations/0103_lesson_date_status_idx.sql`
- Create: `packages/db/src/migrations/meta/0103_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`

## Tasks & Steps

### Task 2.1 — Add `lesson_date_status_idx` to `packages/db/src/schema/lesson.ts`
- **Goal:** Declare `index("lesson_date_status_idx").on(table.date, table.status)` in the `lesson` table index list.
- **Target files and symbols:** `packages/db/src/schema/lesson.ts` (`export const lesson = sqliteTable("lesson", ..., (table) => [...])`).
- **Steps:**
  - [x] In `packages/db/src/schema/lesson.ts` inside `(table) => [...]`, append `index("lesson_date_status_idx").on(table.date, table.status)` after `index("lesson_class_date_idx").on(table.classId, table.date)` with a concise comment explaining the cron lookup invariant (no plan/audit IDs).
- **Success criteria:** `packages/db/src/schema/lesson.ts` declares all 4 indexes (`lesson_org_idx`, `lesson_enrollment_idx`, `lesson_class_date_idx`, `lesson_date_status_idx`) and passes `tsc --noEmit`.
- **Verify:** `pnpm --filter @teacher-os/db check-types` exits 0.

### Task 2.2 — Generate and inspect additive migration `0103_lesson_date_status_idx.sql`
- **Goal:** Generate `0103_lesson_date_status_idx.sql` and its Drizzle snapshot/journal entry without table rebuilds or unrelated schema drift.
- **Target files and symbols:** `packages/db/src/migrations/0103_lesson_date_status_idx.sql`, `packages/db/src/migrations/meta/0103_snapshot.json`, `packages/db/src/migrations/meta/_journal.json`.
- **Steps:**
  - [x] Run `pnpm --filter @teacher-os/db exec drizzle-kit generate --name lesson_date_status_idx`.
  - [x] Read `packages/db/src/migrations/0103_lesson_date_status_idx.sql` and verify it contains only ``CREATE INDEX `lesson_date_status_idx` ON `lesson` (`date`,`status`);``.
  - [x] Check `git status` and `git diff -- packages/db/src/migrations/meta/_journal.json` to verify only `idx: 103` (`0103_lesson_date_status_idx`) was appended, `0103_snapshot.json` chains `prevId` from `0102_snapshot.json` (`4b45001d-8769-4ece-bda6-a63867de539b`), and `0102_snapshot.json` is unmodified.
- **Success criteria:** Migration `0103` is additive-only (`CREATE INDEX`), cleanly chained in `_journal.json`, and free of unrelated snapshot changes.
- **Verify:** `pnpm --filter @teacher-os/infra test` exits 0 (`prepareFlatMigrations` passes SHA-256 and file-set checks).

### Task 2.3 — Verify Phase 1 TDD tests turn GREEN
- **Goal:** Confirm all schema, readiness, and session-link-reminder tests pass with the new index and migration.
- **Target files and symbols:** `packages/db/src/schema/lesson.test.ts`, `apps/server/src/readiness.test.ts`, `apps/server/src/lib/notifications/session-link-reminder.test.ts`.
- **Steps:**
  - [x] Run `pnpm --filter @teacher-os/db test src/schema/lesson.test.ts`.
  - [x] Run `pnpm --filter server test src/readiness.test.ts src/lib/notifications/session-link-reminder.test.ts`.
- **Success criteria:** Every test in all 3 suites passes with 0 failures and 0 skipped assertions.
- **Verify:** Both `pnpm --filter @teacher-os/db test src/schema/lesson.test.ts` and `pnpm --filter server test src/readiness.test.ts src/lib/notifications/session-link-reminder.test.ts` exit 0.

## Verification
- [x] `pnpm --filter @teacher-os/db test src/schema/lesson.test.ts` exits 0.
- [x] `pnpm --filter server test src/readiness.test.ts src/lib/notifications/session-link-reminder.test.ts` exits 0.
- [x] `pnpm --filter @teacher-os/infra test` exits 0.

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
