---
phase: 1
title: "Phase 1: Reproduce & Fix D1 Parameter Limits"
status: todo
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Reproduce & Fix D1 Parameter Limits

## Goal

Reproduce both D1 100-bind-parameter failures in `applyAttendanceChanges` (`N = 88` for Bug #1, `M = 75` for Bug #2) on `createD1TestClient()` + `createD1TestDatabase()`, then fix both bugs in `apps/server/src/lib/attendance-service.ts` so every SQL statement stays `<= 53` bound parameters without weakening atomicity or concurrency guards.

## Files to Create / Modify

- Create: `apps/server/src/lib/attendance-service-d1.test.ts`
- Modify: `apps/server/src/lib/attendance-service.ts`

## Tasks & Steps

### Task 1.1 — TDD Red Phase: Create D1-limited reproduction and concurrency test suite
- **Goal:** Prove exact failure thresholds (`N = 88` for Bug #1, `M = 75` for Bug #2, `mode: "single"` with 100 entries) under real `D1_LIMITS` before editing production code.
- **Target files and symbols:** `apps/server/src/lib/attendance-service-d1.test.ts` (new file).
- **Steps:**
  1. Create `createTrackedD1Harness()` using `createD1TestClient()` and `createD1TestDatabase(trackedClient, before)` with a bind-parameter counter across `execute` and `batch` plus one-shot `interruptBeforeNextBatch(pattern, run)`.
  2. Seed `org-1`, `t-1`, `mem-1`, `cls-1`, and `N` students/enrollments/lessons using single-row inserts so seeding stays under 100 binds.
  3. Add test cases for: `N = 60, 85, 88, 100, 150` normal session save; `N = 150` bulk `excused_shift`; `M = 75, 100, 150` bulk reversal (shared makeup date); `M = 50` bulk reversal across 50 distinct makeup dates (including concurrent R2 upload race on a date at index >= 40 in chunk 2 of post-delete R2 guard -> `409 recording-locked`); `M = 100` reversal with live R2 (blocked `409 recording-locked` when last lesson, allowed `200` when another lesson or `class_session` exists); swap race on later chunk (`N = 150`, cancel `l-120-1` + insert `l-151-1` before `db.batch` -> `409 roster-changed`); concurrent R2 upload race during reversal (`M = 100` -> `409 recording-locked`); concurrent `moveDate` race during reversal (both non-null `m.date` and `makeupRow.date === null` -> `409 recording-locked`); direct unit call `mode: "single"` with 100 entries (`ok: true`, `maxBindCount <= 51`).
- **Success criteria:** Test file compiles and fails on `N >= 88`, `M >= 75` reversal, and `single` with 100 entries with `D1_ERROR: too many SQL variables`.
- **Verify:** `pnpm --filter server test src/lib/attendance-service-d1.test.ts` exits non-zero with `D1_ERROR: too many SQL variables` on Bug #1 (`N >= 88`) and Bug #2 (`M >= 75`); passing before the fix is a failure.

### Task 1.2 — Implement Bug #1 and Bug #2 fixes in `attendance-service.ts`
- **Goal:** Keep every SQL statement in `applyAttendanceChanges` strictly `<= 53` bound parameters while preserving full batch atomicity and concurrency guards.
- **Target files and symbols:** `apps/server/src/lib/attendance-service.ts` (`D1_GUARD_ID_CHUNK`, `chunkItems`, `applyAttendanceChanges`).
- **Steps:**
  1. Remove unused `notInArray` import from `drizzle-orm`.
  2. Add `const D1_GUARD_ID_CHUNK = 40;` and `chunkItems<T>(items, size)`.
  3. Replace single `targetCountGuard` with `buildTargetCountGuard(lessonIds)` chunked by `D1_GUARD_ID_CHUNK = 40`: fold chunk 0 with `status = 'active'` (and session count check in `mode === "session"`) into Statement 0, and push one `classTable` CAS statement per remaining chunk.
  4. Replace `notInArray(lesson.id, excludeIds)` R2 pre-check with per-`makeupDate` cached `SELECT id FROM lesson ...` (3 binds) filtered in JS via `deletingMakeupIdSet`, and cached `SELECT id FROM class_session ... LIMIT 1` (4 binds).
  5. Remove `lastLessonR2LockSql` from `reverseGuard`, pin `m.date` (`= makeupRow.date` or `IS NULL`) inside `EXISTS (SELECT 1 FROM lesson m ...)`, and collect `reversedMakeupDates.add(makeupDate)`.
  6. After the `entries` loop and before `db.batch(statements)`, if `reversedMakeupDates.size > 0`, append correlated post-delete `classTable` CAS statements chunked by `D1_GUARD_ID_CHUNK = 40` using `FROM ${classSessionMeeting}` (NO table alias!).
- **Success criteria:** All tests in `attendance-service-d1.test.ts`, `attendance-absence-shift.test.ts`, and `daily-attendance.test.ts` pass with `maxBindCount <= 53`.
- **Verify:** `pnpm --filter server test src/lib/attendance-service-d1.test.ts src/routes/attendance-absence-shift.test.ts src/routes/daily-attendance.test.ts` exits 0 with 0 failures.

## Todo

- [x] Task 1.1: Write D1 reproduction & concurrency test suite and confirm TDD red phase
- [x] Task 1.2: Implement Bug #1 and Bug #2 fixes in `apps/server/src/lib/attendance-service.ts` and confirm TDD green phase

## Verification

- `pnpm --filter server test src/lib/attendance-service-d1.test.ts src/routes/attendance-absence-shift.test.ts src/routes/daily-attendance.test.ts` exits 0.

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
