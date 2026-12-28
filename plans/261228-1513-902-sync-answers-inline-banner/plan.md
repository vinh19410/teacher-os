---
title: "Sync answersInline unsupported-flag banner with QuizPaper inline rendering (#902)"
description: "Reconcile Admin Library preview banner for answersInline against QuizPaper's actual inline slot binding via a shared UI resolver."
status: completed
priority: P2
effort: 2h
branch: chore/902-sync-answers-inline-banner
issue: 902
tags: [admin, ui, api, preview, answersInline]
created: 2026-12-28
---

# Plan #902 — Sync `answersInline` Unsupported-Flag Banner with `QuizPaper` Inline Rendering

- **Source Issue:** [#902](https://github.com/vinh19410/teacher-os/issues/902)
- **Branch:** `chore/902-sync-answers-inline-banner` (target: `develop`, `--beta --ship --advice`)
- **Route:** Bugfix / sync defect (root cause proven: `library-quiz-preview.ts` unconditionally emits `"answersInline"` and `test-preview-overlay.tsx` renders it without checking `QuizPaper`'s actual inline slot binding).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `packages/api/src/lib/library-quiz-preview.ts` (+ `.test.ts`): Add `partId: string` to each item of `unsupportedGroupFlags` (computed before `parts.push`), and document that `"answersInline"` is reconciled by the UI preview layer.
  2. `packages/ui/src/lib/quiz-paper-inline.ts` (new, + `.test.ts`) & `packages/ui/src/components/quiz/quiz-paper.tsx`: Extract `QuizPaper`'s inline resolution pipeline (`NON_INLINE_QUESTION_TYPES`, `isClassifyQuizPart`, `resolveQuizPaperPinOverlay`, `resolveInlineInstructionsForParts`, `resolveQuizPaperInline`) into a single source of truth in `@teacher-os/ui`, preserving `QuizPaper`'s exact `useMemo` boundaries (zero extra calls to `deduplicateGroupIntroPreamble` or `scopeFlattenedOptionBank`).
  3. `apps/admin/src/components/library/test-preview-model.ts` & `test-preview-overlay.tsx` (+ `.test.tsx`): Reuse `LibraryQuizView["unsupportedGroupFlags"]`; call `resolveQuizPaperInline(view.detail, view.parts)` in `useMemo` before `if (!tab) return null;` and apply 3-state reconciliation for `"answersInline"` (`full` → omit; `partial` → separate `X/Y` bullet; `0` → keep `"answersInline"` in `"chưa thấy hiệu ứng"`).
- **Explicit Non-Goals:**
  - Do NOT modify `packages/api/src/library-contracts.ts` (`validatePartForReady`, `LIBRARY_CLOZE_TYPES`, `countClozeMarkers(stem) === 1`).
  - Do NOT modify `apps/admin/src/components/library/group-card.tsx`.
  - Do NOT change `QuizPaper`, `QuizInlineInstruction`, or `ClozeStemText` student rendering behavior.
  - Do NOT add a zero-DOM HTML marker scanner into `packages/api`.
  - Do NOT change `splitContent` or `dragDrop` behavior.

## Phases

| Phase | File | Status |
|---|---|---|
| 1 | [phase-01-api-ui-inline-contract.md](./phase-01-api-ui-inline-contract.md) | pending |
| 2 | [phase-02-admin-preview-sync-and-tests.md](./phase-02-admin-preview-sync-and-tests.md) | pending |

## Acceptance Criteria

- [ ] `libraryPartToQuizView` includes `partId` matching `part.id` on every `unsupportedGroupFlags` entry.
- [ ] `QuizPaper` and `TestPreviewOverlay` share a single inline resolution pipeline in `@teacher-os/ui/lib/quiz-paper-inline` without breaking `QuizPaper` Case 5 memoization spy.
- [ ] In `TestPreviewOverlay`, a group with `answersInline: true` hides `"đáp án trong dòng"` iff 100% of its questions bind inline; shows `«groupLabel» mới có X/Y câu hiển thị đáp án trong dòng — các câu còn lại hiện ở danh sách bên dưới.` iff `0 < X < Y`; and keeps `"chưa thấy hiệu ứng: đáp án trong dòng"` iff `X === 0`.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter @teacher-os/api test`, `pnpm --filter @teacher-os/ui test`, and `pnpm --filter admin test` all exit 0.
