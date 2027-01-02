---
title: "Phase 1: Start — Shared helper, server routes, and client view"
status: pending
---

# Phase 1: Start — Shared helper, server routes, and client view

## Overview

Create the shared pure helper `@teacher-os/api/student-session-progress`, update `contracts.ts` documentation, remove `classTable.sessionsDone` from all student routes while computing progress per enrollment on `/overview`, `/classes/:classId`, and `/schedule`, and wire `ClassDetailView.computeRingStats` to the shared helper.

## Requirements

- [x] `packages/api/src/student-session-progress.ts` exports `isExcusedShiftLesson` and `computeStudentSessionProgress`.
- [x] `studentClassColumns` and `StudentClassRow` no longer include `sessionsDone`.
- [x] `toStudentClass` requires `progress: Pick<StudentSessionProgress, "held" | "total">`.
- [x] `/overview`, `/classes/:classId`, and `/schedule` derive `sessionsDone`/`sessionsTotal` per enrollment (and `/schedule` groups before paused-class filtering).
- [x] `ClassDetailView.computeRingStats` delegates session counting to `computeStudentSessionProgress`.

## Tasks & Steps

### Task 1.1 — Create shared helper and unit tests
- **Goal:** Provide one pure, well-tested function for student session progress shared by server and client.
- **Target files:** `packages/api/src/student-session-progress.ts`, `packages/api/src/student-session-progress.test.ts`, `packages/api/src/contracts.ts` (`studentClassSchema`).
- **Steps:**
  1. Create `packages/api/src/student-session-progress.ts` exporting `StudentSessionProgressLesson`, `StudentSessionProgress`, `isExcusedShiftLesson`, and `computeStudentSessionProgress` (`cancelled` kept in `total`; `holiday` and `excused_shift` excluded; `lessons.length > 0 ? teaching : safeFallback`).
  2. Create `packages/api/src/student-session-progress.test.ts` covering all statuses, mixed rows, empty fallback (`positive`, float, `0`, negative, `NaN`, `Infinity`, omitted), and all-`holiday`/all-`excused_shift` rows (`0/0`).
  3. Update JSDoc on `studentClassSchema.sessionsDone` and `sessionsTotal` in `packages/api/src/contracts.ts`.
- **Success criteria:** Unit tests pass for every status and boundary case.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0.

### Task 1.2 — Update server student class helpers and routes
- **Goal:** Remove all reads of `classTable.sessionsDone` in student routes and compute per-enrollment progress across `/overview`, `/classes/:classId`, and `/schedule`.
- **Target files:** `apps/server/src/routes/student-class.ts` (`studentClassColumns`, `StudentClassRow`, `loadStudentSessionProgressByEnrollment`, `toStudentClass`), `apps/server/src/routes/student.ts` (`/overview`, `/classes/:classId`, `/schedule`).
- **Steps:**
  1. Remove `sessionsDone` from `studentClassColumns` and `StudentClassRow` in `student-class.ts`.
  2. Add `loadStudentSessionProgressByEnrollment(db, orgId, rows)` chunked by `D1_IN_ARRAY_CHUNK`, querying only `active` enrollments and forcing `invited` to `[]`.
  3. Require `progress: Pick<StudentSessionProgress, "held" | "total">` as the 4th parameter of `toStudentClass`.
  4. In `student.ts`: wire `loadStudentSessionProgressByEnrollment` in parallel inside `GET /overview`; reuse `lessonRows` inside `GET /classes/:classId`; hoist `lessonRows` + `meetingRows` into the first `Promise.all` inside `GET /schedule`, add `eq(enrollment.orgId, orgId)`, group by `enrollmentId` before paused-class filtering, and pass `computeStudentSessionProgress(...)` to `toStudentClass`.
  5. Preserve `#1442` milestone lock redaction (`redactLockedNextSession`, `redactLockedLesson`) and avoid non-null assertions (`!`).
- **Success criteria:** Zero matches for `classTable.sessionsDone` or `sessions_done` in `apps/server/src/routes/student*.ts`.
- **Verify:** `rg "classTable\.sessionsDone|sessions_done" apps/server/src/routes/student*.ts` exits 1 (0 matches).

### Task 1.3 — Update ClassDetailView to reuse shared helper
- **Goal:** Ensure client ring stats use the exact same computation as the server.
- **Target files:** `apps/student/src/components/class/class-detail-view.tsx` (`computeRingStats`).
- **Steps:**
  1. Import `computeStudentSessionProgress` from `@teacher-os/api/student-session-progress`.
  2. Replace inline lesson filtering in `computeRingStats` with `computeStudentSessionProgress(detail.lessons, detail.class.sessionsTotal)`.
  3. Return `held: progress.held`, `totalSessions: progress.total`, `attended: progress.attended`. Keep assignment/band/communication score logic unchanged.
- **Success criteria:** `ClassDetailView` contains no duplicate `isExcusedShift` / session counting logic.
- **Verify:** `pnpm check-types` (verified in Phase 2 after updating test signatures).

## Todo

- [x] Task 1.1 — Create shared helper, unit tests, and update `contracts.ts` docblock
- [x] Task 1.2 — Update `student-class.ts` and `student.ts` routes
- [x] Task 1.3 — Update `class-detail-view.tsx` `computeRingStats`

## Success Criteria

- Shared helper tests pass, no student route references `classTable.sessionsDone`, and `ClassDetailView` delegates to `computeStudentSessionProgress`.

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
