---
title: "Fix student class card session progress (#1447)"
description: "Derive student class sessionsDone and sessionsTotal per enrollment from lesson rows via a shared helper used by server routes and ClassDetailView"
status: completed
priority: P1
effort: "2h"
tags: [bugfix, student, server, api]
created: 2027-01-02
issue: 1447
---

# Fix student class card session progress (#1447)

## Overview

On `/student/classes` and `/student/`, `ClassCard` renders `Buổi 0/N` because `studentClassColumns` in `apps/server/src/routes/student-class.ts` reads the legacy `class.sessions_done` column (no writer since Wave 4, always `0` on new classes). Meanwhile `ClassDetailView` computes progress directly from `detail.lessons` via `computeRingStats`.

This plan introduces a single shared pure helper `@teacher-os/api/student-session-progress`, removes `classTable.sessionsDone` from all student routes, derives `sessionsDone` / `sessionsTotal` per enrollment across `GET /api/student/overview`, `GET /api/student/classes/:classId`, and `GET /api/student/schedule`, and reuses the helper in `ClassDetailView`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - Create pure helper `packages/api/src/student-session-progress.ts` + unit tests.
  - Remove `classTable.sessionsDone` from `studentClassColumns` and `StudentClassRow`.
  - Derive `sessionsDone` (`held`) and `sessionsTotal` (`total`) per enrollment on `/overview`, `/classes/:classId`, and `/schedule` (grouping before paused-class filtering).
  - Reuse `computeStudentSessionProgress` in `ClassDetailView.computeRingStats`.
  - Add unit, integration, client, and targeted E2E assertions + POT screenshots.
  - Ship PR to `develop` (`--beta --ship --advice`).
- **Explicit Non-Goals:**
  - Do NOT modify teacher-side `mapClasses` / `sessionsElapsed` (#973).
  - Do NOT add `date <= todayVN` elapsed logic to student portal (breaks `student-class-detail.spec.ts` `1/4`).
  - Do NOT drop DB column `class.sessions_done` or touch `snapshot.ts` / `kernel.ts` / DB migrations.
  - Do NOT change `ClassCard` / `RingStat` layout or styling.
  - Do NOT refactor `class-lesson-list.tsx` or `/sessions/:date` (`teachingDates`).
  - Do NOT bump `package.json` version on a `--beta` PR.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Single source of truth for per-enrollment student session progress in `@teacher-os/api` | P1 |
| 2 | Zero student routes read legacy `class.sessions_done` | P1 |
| 3 | Identical numerator and denominator across `/overview`, `/classes/:classId`, `/schedule`, `ClassCard`, and `ClassDetailView` | P1 |
| 4 | Full regression coverage (unit, server integration, client UI, targeted E2E + POT) | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Start](./phase-01-start.md) | Pending |
| 2 | [Phase 2: tests-e2e-and-ship](./phase-02-tests-e2e-and-ship.md) | Pending |

## Red-Team Gate (4 Personas)

- **Assumptions:** Confirmed `packages/api/package.json` already exports `"./*": "./src/*.ts"`. Confirmed `cancelled` is intentionally kept in `total` across `design-seed.ts` (2/5), `computeRingStats`, `ClassLessonList`, and `/sessions/:date`. Confirmed `enrollment_class_student_uq` limits each student to at most one non-removed enrollment per class.
- **Failure:** Checked `GET /api/student/schedule` paused-class filtering — progress MUST be computed from unfiltered `lessonRows` grouped by `enrollmentId`. Checked D1 100-param limit — `loadStudentSessionProgressByEnrollment` chunks by `D1_IN_ARRAY_CHUNK` (50). Checked `invited` enrollments with stray seed lessons — forced to `[]` so fallback `0/sessionsTotal` applies. Checked `fallbackTotal` against `NaN`/`Infinity`/negative.
- **Scope:** Strictly student portal + shared pure helper; teacher `mapClasses`, DB schema, and UI layout explicitly excluded.
- **Security:** Queries always scoped by `eq(lesson.orgId, orgId)` and active `enrollmentId`s of the authenticated student; `eq(enrollment.orgId, orgId)` added defensively to `/schedule` lesson query. Milestone lock redaction (`#1442`) preserved verbatim.
- **Blockers:** 0 unresolved blockers.

## Success Criteria

- [ ] `ClassCard` and `ClassDetailView` display the exact same numerator and denominator for the same class.
- [ ] Classes with `absent`, `holiday`, `excused_shift`, `cancelled`, `paused`, and legacy undated lessons match across all 3 student endpoints with dedicated tests.
- [ ] Classes with 0 held sessions or 0 lesson rows display `Buổi 0/N`.
- [ ] No student route reads `classTable.sessionsDone` / `class.sessions_done`.
- [ ] Targeted E2E `specs/student-class-detail.spec.ts` passes with POT screenshots posted on #1447 and PR merged to `develop` with green CI.

<!-- slug: 1447-student-class-card-session-progress -->
