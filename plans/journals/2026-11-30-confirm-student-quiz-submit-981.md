# Journal: Require confirmation dialog before submitting student quiz (#981)

- **Date:** 2026-11-30 02:54 (Europe/London)
- **Severity:** Medium (`ux-review`, `bug`)
- **Component:** `apps/student` (`QuizDialog`, `QuizSubmitGuardDialog`, `QuizTakeView`), 6 `apps/e2e` specs
- **Issue:** https://github.com/vinh19410/teacher-os/issues/981
- **Plan:** `plans/261130-0217-981-confirm-student-quiz-submit/plan.md`

## Root Cause & Fix
- `QuizTakeView.handleSubmitClick` (`apps/student/src/components/quiz/quiz-take-view.tsx`) previously opened `QuizSubmitGuardDialog` only when `essayGuardOpen || unansweredCount > 0`. Whenever an attempt was complete (all objective questions answered, Writing meeting `minWords`, or Speaking media uploaded), clicking **«Nộp bài»** triggered `submitMutation.mutate()` immediately with no confirmation.
- Extracted and exported `resolveSubmitDialogCopy` covering all 8 branches (keeping the 4 incomplete warning branches at `tone: "danger"` verbatim, and adding 4 complete-confirmation branches at `tone: "default"` with title `"Xác nhận nộp bài"`).
- Hardened `QuizTakeView` dialog state by tying open state to `guardAttemptId`, moving `haltedReason`/`submitDisabledReason`/`submitDisabled`/`guardOpen` and cleanup effects before the early returns (preserving Rules of Hooks `#702`), blocking synchronous double-submit via `submitInFlightRef`, and auto-closing on attempt transition or disable.
- Hardened `QuizDialog` (`apps/student/src/components/quiz/quiz-lifecycle-dialogs.tsx`) with `DESIGN.md` v2 tokens (`bg-black/50`, `bg-card`, `focus-visible:shadow-[var(--focus-ring)]`), `document` `keydown` (`Escape` + `Tab` trap) via `onCancelRef`, synchronous initial focus, and safe focus restoration (`prev.isConnected && !disabled`).

## Verification
- Unit tests (`apps/student`): 83 test files, 864/864 tests passed (`pnpm --filter student test`), including 7 new TDD tests in `quiz-navigator.test.tsx` and `quiz-take-view.test.tsx`.
- E2E (`8200–8205`): Updated 12 complete-submit click sites across 6 specs (`student-quiz-take-review.spec.ts`, `assignment-prompt-create.spec.ts`, `student-history.spec.ts`, `student-practice.spec.ts`, `study-pack.spec.ts`, `teacher-grade-submission.spec.ts`), converted the drain-before-submit test to deterministic `page.route` PATCH holding, added #981 cancel/`Escape`/focus/4-viewport × 2-theme checks, and captured 6 POT screenshots (`plans/reports/981-submit-confirm-*.png`). After fast-forwarding onto `origin/develop` (`5c5b98b4`, including `c4d538d5`), all 6 specs pass (39/39 total).
- Workspace gates on `5c5b98b4`: `pnpm exec biome check .` (0 errors across 2688 files), `pnpm check-types` (14/14 tasks), `pnpm --filter student test` (83 files / 864 tests).

## Follow-ups (Out of Scope)
- `PlacementTestRunner` (`apps/student/src/components/placement/placement-test-runner.tsx`) submits directly when all objective/writing/speaking parts are filled; track separately if confirmation is desired there too.
