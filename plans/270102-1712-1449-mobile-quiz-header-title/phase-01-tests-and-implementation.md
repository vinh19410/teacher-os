# Phase 01: Tests & Implementation

## Tasks

### Task 1.1 — TDD Red Phase: Unit tests for responsive exit button and `dueText` truncation
- **Goal:** Add failing tests locking the new helper API, all 6 `renderExitControl` branches, preview parity button, and `dueText` truncation.
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/quiz-runtime-header-bar.test.tsx` (new)
  - `apps/student/test/quiz-navigator.test.tsx` (`QuizRuntimeHeader` suite)
  - `apps/web/src/components/assignments/student-take-preview.test.tsx` (`StudentTakePreview` suite)
- **Steps:**
  1. Write unit tests asserting `quizRuntimeExitClassName()` returns `relative min-w-10 px-0 sm:min-w-0 sm:px-3 min-h-10 sm:min-h-9`, no bare `px-3`, forwards custom `className`.
  2. Write unit tests asserting `<QuizRuntimeExitContent label="Danh sách bài tập" />` renders `svg[aria-hidden="true"]`, `<span class="sr-only sm:not-sr-only sm:whitespace-nowrap">`, clean accessible name, no `title`.
  3. Write unit test asserting `dueText` has `truncate`, `shrink-0`, `whitespace-nowrap`.
  4. Add student test asserting all 6 branches in `renderExitControl` (`onExitClick`, `/practice/$skill`, `/practice`, `/classes/$classId`, `returnTo`, fallback `/`).
  5. Add web test asserting `data-testid="quiz-exit-button"` uses the responsive classes + `sr-only` span while `student-preview-bar` close button stays visible (`px-3`, no `sr-only`).
- **Success criteria:** All 3 test commands fail on missing exports / missing responsive classes before implementation.
- **Verify:**
  - `pnpm --filter @teacher-os/ui test -- src/components/quiz/quiz-runtime-header-bar.test.tsx` exits non-zero (missing export/failure).
  - `pnpm --filter student test -- test/quiz-navigator.test.tsx` exits non-zero (assertion failure).
  - `pnpm --filter web test -- src/components/assignments/student-take-preview.test.tsx` exits non-zero (assertion failure).

### Task 1.2 — Implement shared exit helpers, update callers, and document convention
- **Goal:** Collapse the quiz runtime header exit button to `40×40` icon-only below `sm` in both student and teacher preview, fix `dueText` overflow at `320px`, and note convention in `DESIGN.md`.
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/quiz-runtime-header-bar.tsx` (`quizRuntimeExitClassName`, `QuizRuntimeExitContent`, `QuizRuntimeHeaderBar`)
  - `apps/student/src/components/quiz/quiz-runtime-header.tsx` (`QuizRuntimeHeader`, `renderExitControl`)
  - `apps/web/src/components/assignments/student-take-preview.tsx` (`PreviewSession` `exitControl` only; do NOT modify line 153 `student-preview-bar`)
  - `DESIGN.md`
- **Steps:**
  1. Export `quizRuntimeExitClassName` and `QuizRuntimeExitContent` in `quiz-runtime-header-bar.tsx`, update `exitControl` JSDoc, and add `truncate` to `dueText` span.
  2. Replace `backButtonVariants({ size: "compact" })` and `<BackButtonIcon />{exitLabel}` in all 6 branches of `renderExitControl()` in `quiz-runtime-header.tsx`.
  3. Replace `backButtonVariants({ size: "compact" })` and `<BackButtonIcon />Danh sách bài tập` in `PreviewSession`'s `exitControl` in `student-take-preview.tsx`.
  4. Add 1 concise Vietnamese sentence documenting #1449 in `DESIGN.md`.
- **Success criteria:** Clean diff strictly scoped to locked files; zero edits to `back-button.tsx`, `student-preview-bar`, `quiz-route-pending.tsx`, or `$attemptId.detail.tsx`.
- **Verify:**
  - `pnpm check:fix && pnpm exec biome check .` exits 0.
  - `pnpm --filter @teacher-os/ui test` exits 0.
  - `pnpm --filter student test -- test/quiz-navigator.test.tsx test/quiz-take-view.test.tsx` exits 0.
  - `pnpm --filter web test -- src/components/assignments/student-take-preview.test.tsx` exits 0.
  - `pnpm check-types` exits 0.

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
