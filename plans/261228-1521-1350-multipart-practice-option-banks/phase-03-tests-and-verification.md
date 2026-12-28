---
title: "Phase 3: Integration tests and local verification gates"
status: todo
---

# Phase 3: Integration tests and local verification gates

## Goal
Add end-to-end server, student, and UI regression tests covering every acceptance criterion and edge case for #1350, then pass all local lint, type, and test gates.

## Files to Create / Modify
- Modify: `apps/server/src/routes/student-practice.test.ts`
- Modify: `apps/server/src/routes/grading.test.ts`
- Create: `apps/student/src/lib/attempt-detail-groups.test.ts`
- Modify: `packages/ui/src/components/quiz/quiz-paper.test.tsx`

## Tasks & Steps

### Task 3.1 — Add server integration tests in `student-practice.test.ts` and `grading.test.ts`
- **Goal:** Prove multi-part option banks work across take, review, teacher grading, live mutations, structured groups, and legacy attempts (`optionBankSnapshot === null`, drifted tests, deleted tests, and 1-part→2-part ungrouped snapshot immutability).
- **Target files and symbols:** `apps/server/src/routes/student-practice.test.ts`, `apps/server/src/routes/grading.test.ts`.
- **Steps:**
  1. Add multi-part matching, dual-bank immutability, structured-groups, legacy (`null` / drifted / deleted), and 1-part→2-part ungrouped snapshot tests to `student-practice.test.ts`.
  2. Add multi-part practice (snapshot, legacy, drifted) teacher grading v2 tests to `grading.test.ts`.
- **Success criteria:** All new and existing server tests pass.
- **Verify:** `pnpm --filter server test src/lib/quiz-review.test.ts src/routes/student-practice.test.ts src/routes/student-classify.test.ts src/routes/student-practice-library-sync.test.ts src/routes/student-quiz.test.ts src/routes/grading.test.ts` exits 0.

### Task 3.2 — Add student helper and `QuizPaper` multi-part practice rendering tests
- **Goal:** Prove client safeguard and UI rendering of multi-part practice option banks in both `take` and `review` modes.
- **Target files and symbols:** `apps/student/src/lib/attempt-detail-groups.test.ts`, `packages/ui/src/components/quiz/quiz-paper.test.tsx`.
- **Steps:**
  1. Create `apps/student/src/lib/attempt-detail-groups.test.ts` testing `resolveAttemptDetailGroups`.
  2. Add multi-part practice `QuizPaper` test (`mode="take"` and `mode="review"`) to `packages/ui/src/components/quiz/quiz-paper.test.tsx`.
- **Success criteria:** Student and UI test suites pass.
- **Verify:** `pnpm --filter student test && pnpm --filter @teacher-os/ui test src/components/quiz/quiz-paper.test.tsx && pnpm --filter @teacher-os/api test` exits 0.

### Task 3.3 — Run full local quality gates
- **Goal:** Verify zero lint, format, or TypeScript errors across the workspace.
- **Target files and symbols:** Workspace-wide (`biome check .`, `check-types`).
- **Steps:**
  1. Run `pnpm exec biome check .` (if needed, run `pnpm check:fix` and re-verify).
  2. Run `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
- **Success criteria:** Both commands exit 0 with zero errors.
- **Verify:** `pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types` exits 0.

## Todo
- [x] Task 3.1 — Add server integration tests in `student-practice.test.ts` and `grading.test.ts`
- [x] Task 3.2 — Add student and `QuizPaper` tests
- [x] Task 3.3 — Pass `biome check .` and `check-types`

## Verification
- `pnpm --filter server test src/lib/quiz-review.test.ts src/routes/student-practice.test.ts src/routes/student-classify.test.ts src/routes/student-practice-library-sync.test.ts src/routes/student-quiz.test.ts src/routes/grading.test.ts`
- `pnpm --filter student test`
- `pnpm --filter @teacher-os/ui test src/components/quiz/quiz-paper.test.tsx`
- `pnpm --filter @teacher-os/api test`
- `pnpm exec biome check .`
- `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`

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
