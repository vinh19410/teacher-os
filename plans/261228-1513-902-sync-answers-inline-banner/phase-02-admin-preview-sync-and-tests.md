---
phase: 2
title: "Admin preview model and overlay banner reconciliation"
status: pending
---

# Phase 2 — Admin Preview Model & Overlay Banner Reconciliation

## Goal
Reconcile `answersInline` in `TestPreviewOverlay` against `resolveQuizPaperInline` with 3-state semantics (full / partial / zero) and verify with comprehensive end-to-end component tests.

## Files to Create or Modify
- `apps/admin/src/components/library/test-preview-model.ts`
- `apps/admin/src/components/library/test-preview-overlay.tsx`
- `apps/admin/src/components/library/test-preview-overlay.test.tsx`

## Tasks & Steps

### Task 2.1 — Sync `PreviewTab` type in `test-preview-model.ts`
- **Goal:** `PreviewTab["view"]["unsupportedGroupFlags"]` reuses `LibraryQuizView["unsupportedGroupFlags"]`.
- **Target files and symbols:** `apps/admin/src/components/library/test-preview-model.ts` (`PreviewTab`).
- **Steps:**
  1. Import `type LibraryQuizView` from `@teacher-os/api/lib/library-quiz-preview` (drop unused `UnsupportedGroupFlag`).
  2. Type `unsupportedGroupFlags` as `LibraryQuizView["unsupportedGroupFlags"]`.
- **Success criteria:** TypeScript compiles cleanly with `partId` available on `PreviewTab["view"]["unsupportedGroupFlags"]`.
- **Verify:** no verification needed (covered by Task 2.2).

### Task 2.2 — Reconcile `answersInline` banner in `TestPreviewOverlay` (TDD)
- **Goal:** Banner accurately reflects full, partial, and zero inline binding while preserving `splitContent` and `dragDrop` warnings and Rules of Hooks.
- **Target files and symbols:** `apps/admin/src/components/library/test-preview-overlay.tsx` (`TestPreviewOverlay`), `apps/admin/src/components/library/test-preview-overlay.test.tsx`.
- **Steps:**
  1. Add 7 end-to-end tests in `test-preview-overlay.test.tsx` using `libraryPartToQuizView` + `<TestPreviewOverlay />` (full `<strong>(N)</strong>`/`[N]`, `answersInline`+`dragDrop`, 0 markers with `____`, partial 2/3 + combined `splitContent`, empty `instruction` with `detail.intro` markers, `diagram` with `pin` + valid `imageUrl`, multi-part `qOffset > 0` matched vs mismatched markers).
  2. Run `pnpm --filter admin test -- test-preview-overlay` (red phase).
  3. In `test-preview-overlay.tsx`, move `tab`, `view`, and `useMemo(() => (view ? resolveQuizPaperInline(view.detail, view.parts) : null), [view])` before `if (!tab) return null;`, and reconcile `unsupportedGroupFlags` with 3-state logic.
- **Success criteria:** All 7 new tests and all existing admin tests pass.
- **Verify:** `pnpm --filter admin test` exits 0.

## Verification
- `pnpm exec biome check .` exits 0.
- `pnpm check-types` exits 0.
- `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/ui test && pnpm --filter admin test` exits 0.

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
