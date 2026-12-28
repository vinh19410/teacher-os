---
title: "fix(server): keep attendance saves under D1's 100-parameter limit (#1127)"
description: "Chunk targetCountGuard and refactor excused_shift reversal R2 guards in attendance-service.ts so large classes (85–150+ students) stay strictly under Cloudflare D1's 100 bound-parameter limit without weakening atomicity or concurrency guards."
status: completed
priority: P1
effort: "2h"
tags: [server, d1, attendance, bugfix, issue-1127]
created: 2026-12-28
---

# fix(server): keep attendance saves under D1's 100-parameter limit (#1127)

## Overview

`applyAttendanceChanges` (`apps/server/src/lib/attendance-service.ts`) fails on Cloudflare D1 for large classes because two SQL paths exceed D1's strict 100 bound-parameter per-statement limit:

1. **Bug #1 (`targetCountGuard`, L399–L415):** `inArray(lesson.id, targetLessonIds)` inside the `UPDATE class` CAS guard binds `13 + N` parameters in `mode === "session"` (fails at `N >= 88`) and `8 + N` in `mode === "single"` (fails at `N >= 93`).
2. **Bug #2 (`deletingMakeupIds` / `excludeIds`, L631–L671):**
   - `otherRowsOnDate` pre-check uses `notInArray(lesson.id, excludeIds)` (`4 + M` binds, fails at `M >= 97`) and runs redundantly inside the per-entry loop.
   - `lastLessonR2LockSql` inside `reverseGuard` runs unconditionally on every reversed `excused_shift` entry (`26 + M` binds, fails at `M >= 75`).

## Advisor Scope Lock (Kongming Checkpoint #1 — GO)

- **Locked Scope:**
  - Fix both Bug #1 (chunk `targetCountGuard` by `D1_GUARD_ID_CHUNK = 40` into `classTable` CAS statements at the head of `db.batch`) and Bug #2 (cache `lesson` + `classSession` pre-check per unique `makeupDate` with JS filtering by `deletingMakeupIdSet`; pin `m.date` in `reverseGuard`; move R2 lock to correlated post-delete `classTable` CAS guard chunked by `D1_GUARD_ID_CHUNK = 40` at the end of `db.batch`, without aliasing `${classSessionMeeting}`) in `apps/server/src/lib/attendance-service.ts`.
  - Add `apps/server/src/lib/attendance-service-d1.test.ts` using `createD1TestClient()` + `createD1TestDatabase()` to enforce real `D1_LIMITS` (100 bind params, `exprDepth: 100`, `vdbeOp: 25_000`) plus explicit `maxBindCount <= 53` assertions and concurrency race tests.
- **Explicit Non-Goals:**
  - Do NOT drop `targetCountGuard` in `mode === "session"` (opens a silent swap-race corruption bug).
  - Do NOT modify DB schema, migrations, API contracts, UI, `kernel.ts`, `daily-attendance.ts`, or `trigger-engine.ts`.
  - Do NOT bump `package.json` version (beta PR to `develop`).
  - Do NOT run full E2E locally.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Reproduce Bug #1 (`N >= 88`) and Bug #2 (`M >= 75`) under real `D1_LIMITS` | P1 |
| 2 | Fix both bugs in `attendance-service.ts` keeping every statement `<= 53` binds (`<= 100`) while preserving full atomicity and concurrency guards | P1 |
| 3 | Verify with D1 tests, existing attendance tests, Biome, type-check, code review, and ship beta PR to `develop` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Reproduce & Fix D1 Parameter Limits](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Verify, Review & Ship Beta](./phase-02-verify-and-ship-beta.md) | Pending |

## Success Criteria

- [ ] Server D1 test: 150-student class session attendance save succeeds (`200 OK`) for normal statuses, bulk `excused_shift`, and bulk `excused_shift -> present` reversal (shared date and >40 distinct dates), matching small-class behavior.
- [ ] Concurrency guards (swap race on later chunk -> `409 roster-changed`, concurrent R2 upload race -> `409 recording-locked`, concurrent `moveDate` race -> `409 recording-locked`) roll back atomically with 0 partial saves.
- [ ] Every SQL statement executed in `applyAttendanceChanges` stays `<= 53` bound parameters (strictly `<= 100` D1 limit), asserted both by `D1_LIMITS` and explicit bind counter.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `attendance-absence-shift.test.ts`, `daily-attendance.test.ts`, and `attendance-service-d1.test.ts` all pass.
- [ ] Beta PR merged to `develop`, `develop` CI green, and POT comment posted on issue #1127.

<!-- slug: 1127-attendance-d1-param-limit -->
