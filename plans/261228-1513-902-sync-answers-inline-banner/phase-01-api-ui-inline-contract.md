---
phase: 1
title: "API partId contract and shared UI inline resolver"
status: pending
---

# Phase 1 — API `partId` Contract & Shared UI Inline Resolver

## Goal
Add `partId` to `LibraryQuizView["unsupportedGroupFlags"]` and extract `QuizPaper`'s inline resolution pipeline into a shared pure module `@teacher-os/ui/lib/quiz-paper-inline` without breaking `QuizPaper` memoization.

## Files to Create or Modify
- `packages/api/src/lib/library-quiz-preview.ts`
- `packages/api/src/lib/library-quiz-preview.test.ts`
- `packages/ui/src/lib/quiz-paper-inline.ts` (new)
- `packages/ui/src/lib/quiz-paper-inline.test.ts` (new)
- `packages/ui/src/components/quiz/quiz-paper.tsx`

## Tasks & Steps

### Task 1.1 — Add `partId` to `unsupportedGroupFlags` in `libraryPartToQuizView` (TDD)
- **Goal:** Every entry in `LibraryQuizView["unsupportedGroupFlags"]` carries `partId` matching its `QuizPart["id"]`.
- **Target files and symbols:** `packages/api/src/lib/library-quiz-preview.ts` (`UnsupportedGroupFlag`, `LibraryQuizView`, `libraryPartToQuizView`), `packages/api/src/lib/library-quiz-preview.test.ts`.
- **Steps:**
  1. Update `library-quiz-preview.test.ts` to assert `partId: "part-2"` on the existing `unsupportedGroupFlags` test and add a multi-flagged-groups test verifying `partId` matches `view.parts[i].id`.
  2. Run `pnpm --filter @teacher-os/api test -- library-quiz-preview` (red phase).
  3. In `library-quiz-preview.ts`, add `partId: string` to `LibraryQuizView["unsupportedGroupFlags"]`, update JSDoc for `"answersInline"`, compute `const partId = \`part-${parts.length + 1}\`` before `parts.push(...)`, and push `{ partId, groupLabel: label, flags }`.
- **Success criteria:** `partId` matches `part.id` with no off-by-one error.
- **Verify:** `pnpm --filter @teacher-os/api test -- library-quiz-preview` exits 0.

### Task 1.2 — Extract shared `quiz-paper-inline.ts` and wire `QuizPaper` (TDD)
- **Goal:** `QuizPaper` and `TestPreviewOverlay` share one inline resolution pipeline in `@teacher-os/ui/lib/quiz-paper-inline`.
- **Target files and symbols:** `packages/ui/src/lib/quiz-paper-inline.ts` (`NON_INLINE_QUESTION_TYPES`, `isClassifyQuizPart`, `resolveQuizPaperPinOverlay`, `resolveInlineInstructionsForParts`, `resolveQuizPaperInline`), `packages/ui/src/lib/quiz-paper-inline.test.ts`, `packages/ui/src/components/quiz/quiz-paper.tsx` (`QuizPaper`).
- **Steps:**
  1. Write `packages/ui/src/lib/quiz-paper-inline.test.ts` (`// @vitest-environment jsdom`) covering full/partial/zero binding, `detail.intro` & `matchedInstruction` fallbacks, `extractInlineWordBank`, `usePinOverlay`, DOMPurify unwrap (`<strong><span>(1)</span></strong>`, comments), `qOffset > 0`, non-inline types, and non-auto skills.
  2. Implement `packages/ui/src/lib/quiz-paper-inline.ts` mirroring `QuizPaper`'s exact pipeline.
  3. Refactor `packages/ui/src/components/quiz/quiz-paper.tsx` to import and call `isClassifyQuizPart`, `resolveQuizPaperPinOverlay`, and `resolveInlineInstructionsForParts` inside its existing `useMemo` hooks (never calling `deduplicateGroupIntroPreamble` or `scopeFlattenedOptionBank` a second time).
- **Success criteria:** All new unit tests and existing `quiz-paper.test.tsx` (including Case 5 memoization spy) pass.
- **Verify:** `pnpm --filter @teacher-os/ui test -- quiz-paper-inline quiz-paper` exits 0.

## Verification
- `pnpm --filter @teacher-os/api test` exits 0.
- `pnpm --filter @teacher-os/ui test` exits 0.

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
