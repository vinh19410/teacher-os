---
title: "Phase 2: Server routes and client safeguard"
status: todo
---

# Phase 2: Server routes and client safeguard

## Goal
Wire `resolvePracticeLiveGroups` and legacy coverage guards into all three server read paths (`student-practice.ts`, `student.ts`, `grading.ts`) and add the client review safeguard so frozen ungrouped snapshots are never shadowed by live groups.

## Files to Create / Modify
- Modify: `apps/server/src/routes/student-practice.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/grading.ts`
- Modify: `packages/api/src/contracts.ts`
- Create: `apps/student/src/lib/attempt-detail-groups.ts`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`

## Tasks & Steps

### Task 2.1 — Update `student-practice.ts` take & start routes
- **Goal:** Serve per-part `groups` for multi-part practice tests on pre-start and in-progress take screens, and pass `skill` when snapshotting.
- **Target files and symbols:** `apps/server/src/routes/student-practice.ts` (`toPracticeQuizDetail`, `POST /practice/:testId/attempts`).
- **Steps:**
  1. Replace `liveGroups` computation in `toPracticeQuizDetail` with `resolvePracticeLiveGroups(...)` + legacy `!attempt.optionBankSnapshot && !hasContiguousGroupCoverage(liveGroups, questions.length)` guard.
  2. Keep `const groups = resolvedBanks.groups;` (do not discard for multi-part non-classify).
  3. Pass `loaded.test.skill` to `buildPracticeOptionBankSnapshot` in `POST /practice/:testId/attempts`.
- **Success criteria:** Multi-part practice take payload preserves per-part `groups`.
- **Verify:** `pnpm --filter server test src/routes/student-practice.test.ts src/routes/student-classify.test.ts` exits 0.

### Task 2.2 — Update `student.ts` review loader, detail route, and `contracts.ts` JSDoc
- **Goal:** Load all practice parts in `loadAttemptForReview` and emit `optionBank`/`groups` on `GET /attempts/:attemptId/detail` whenever `containsClassify || optionBank.length > 0 || groups.length > 0`.
- **Target files and symbols:** `apps/server/src/routes/student.ts` (`loadAttemptForReview`, `GET /attempts/:attemptId/detail`), `packages/api/src/contracts.ts` (`quizAttemptDetailSchema`).
- **Steps:**
  1. In `loadAttemptForReview`, remove `.limit(1)` for practice mode, select `promptId`, `testPart`, `questions`, filter valid `practiceParts`, guard `practiceParts.length === header.length`, compute `resolvePracticeLiveGroups` + legacy `hasContiguousGroupCoverage` guard, and call `applyOptionBankSnapshot`.
  2. In `GET /attempts/:attemptId/detail`, emit `optionBank` (and `groups` when non-empty) when `containsClassify || loaded.resolvedBanks.optionBank.length > 0 || loaded.resolvedBanks.groups.length > 0`.
  3. Update the JSDoc comment on `quizAttemptDetailSchema.optionBank` in `packages/api/src/contracts.ts`.
- **Success criteria:** Existing `student-classify.test.ts` (`ca-mcq-1` omits `optionBank`/`groups`) and `student-quiz.test.ts` pass.
- **Verify:** `pnpm --filter server test src/routes/student-classify.test.ts src/routes/student-quiz.test.ts` exits 0.

### Task 2.3 — Update `grading.ts` teacher auto-submission review
- **Goal:** Serve per-part `groups` for multi-part practice attempts in `GET /api/grading/:attemptId?v=2`.
- **Target files and symbols:** `apps/server/src/routes/grading.ts` (`loadAutoSubmission`).
- **Steps:**
  1. Capture `practiceParts` and `practiceTestId` from `partRows` when `practice === true`.
  2. After `snapshotQuestions` is parsed, compute `resolvePracticeLiveGroups` + legacy `hasContiguousGroupCoverage` guard before `applyOptionBankSnapshot`.
- **Success criteria:** Existing `grading.test.ts` passes.
- **Verify:** `pnpm --filter server test src/routes/grading.test.ts` exits 0.

### Task 2.4 — Add client review safeguard
- **Goal:** Prevent live `quizQuery.data.groups` from overriding a frozen ungrouped `attempt.optionBank` snapshot in `AttemptDetailScreen`.
- **Target files and symbols:** `apps/student/src/lib/attempt-detail-groups.ts` (`resolveAttemptDetailGroups`), `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` (`AttemptDetailScreen`).
- **Steps:**
  1. Create `apps/student/src/lib/attempt-detail-groups.ts` exporting `resolveAttemptDetailGroups`.
  2. Use `resolveAttemptDetailGroups(attempt, quizQuery.data?.groups)` in `$attemptId.detail.tsx` for both `parts` and `paperDetail.groups`.
- **Success criteria:** Typecheck passes and review screen uses `resolveAttemptDetailGroups`.
- **Verify:** no verification needed (covered by Phase 3 tests and `check-types`).

## Todo
- [x] Task 2.1 — Update `student-practice.ts`
- [x] Task 2.2 — Update `student.ts` and `contracts.ts` JSDoc
- [x] Task 2.3 — Update `grading.ts`
- [x] Task 2.4 — Add `attempt-detail-groups.ts` and wire into `$attemptId.detail.tsx`

## Verification
- `pnpm --filter server test src/routes/student-practice.test.ts src/routes/student-classify.test.ts src/routes/student-quiz.test.ts src/routes/grading.test.ts` exits 0.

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
