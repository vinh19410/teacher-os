---
phase: 2
title: "Web Store, Helpers & Bulk Delete UI"
status: completed
---

# Phase 2: Web Store, Helpers & Bulk Delete UI

## Context

Wire `delete-vocab-decks-bulk` into the web kernel command bus, add pure bulk-delete chunking & contextual label helpers, and add the contextual bulk delete button + confirmation modal (with preview list, multi-batch recovery, `404`/`outcome-unknown` snapshot reconciliation, and single-deck modal consistency) to `VocabDeckList`.

## Files Modified

- Tests (TDD Red first):
  - `apps/web/src/lib/repos/kernel.test.ts`
  - `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
  - `apps/web/src/components/vocab/vocab-group-detail.test.tsx`
- Implementation:
  - `apps/web/src/lib/data-actions.ts`
  - `apps/web/src/lib/repos/kernel.ts`
  - `apps/web/src/components/vocab/vocab-deck-folders.ts`
  - `apps/web/src/components/vocab/vocab-deck-list.tsx`

## Steps

1. **Kernel Action & Repo (`data-actions.ts`, `kernel.ts`, `kernel.test.ts`):**
   - Add `delete-vocab-decks-bulk` action to `KernelAction` union.
   - Add `deleted?: number` to `KernelCommandPayload`, `KernelWriteEnvelope`, `parseWriteEnvelope`, and `createKernelCommandBus` (`runOne`).
   - Map `delete-vocab-decks-bulk` in `kernelCommand` to `POST /api/kernel/vocab/decks/delete-bulk`.
   - Unit test in `kernel.test.ts`.
2. **Pure Helpers (`vocab-deck-folders.ts`, `vocab-deck-folders.test.ts`):**
   - Add `chunkBulkDeleteDeckIds(deckIds, maxPerBatch = VOCAB_DECK_BULK_DELETE_MAX)`.
   - Add `resolveVocabBulkDeleteContext({ filteredDecks, selectedDeckIds, targetClassId, classNameById, previewLimit = 5 })` returning `{ isClassContext, className, deckCount, totalWords, previewDecks, remainingPreviewCount }`:
     - `isClassContext = true` when `targetClassId !== null` OR (`selectedDecks.length > 0 && selectedDecks.every(hasClassId)`).
     - `className` set only when scoped to a single class (in multi-class hub selection, `className` is `null`; in mixed bank+class selection, `isClassContext = false`).
   - Write TDD tests covering all class, single-class hub, multi-class hub, independent, mixed, and preview truncation cases.
3. **`VocabDeckList` UI (`vocab-deck-list.tsx`, `vocab-hub.test.tsx`, `vocab-group-detail.test.tsx`):**
   - Add `bulkDeleteOpen`, `bulkDeleteSaving`, `bulkDeleteError`, `deleteSaving` states and pass `classId` in `deletingDeck` / `DeckListRow` `onDelete`.
   - Update scope-reset `useEffect`, selection-prune `useEffect` (`if (bulkMoveSaving || bulkDeleteSaving) return;`), and add bulk-delete auto-close `useEffect`.
   - Add `"Xoá khỏi lớp"` / `"Xoá bộ từ"` button (`variant="danger"`, `data-testid="vocab-bulk-delete-btn"`) to `vocab-bulk-action-bar` and disable bulk bar controls while `bulkMoveSaving || bulkDeleteSaving`.
   - Add Bulk Delete confirmation `<Modal>` (`vocab-bulk-delete-modal`, `vocab-bulk-delete-preview` shown only when `bulkDeleteCtx.deckCount > 0`, `vocab-bulk-delete-error` with `role="alert"`, `vocab-bulk-delete-submit` rendered only when `selectedDeckIds.size > 0 || !bulkDeleteError` so a `404` refresh leaving 0 selected never shows `"Xoá 0 bộ từ"`):
     - Block `onClose` while `bulkDeleteSaving`.
     - Single-batch and multi-batch (`> 50` decks) execution with `{ skipRefresh: true }`.
     - Clear copied deck status via `clearIfMatches("deck", id)` on both `refreshed` and `committed` results (single-batch & multi-batch).
     - Call `await refresh()` whenever `deletedDecks > 0 || res.kind === "outcome-unknown" || (res.kind === "definite-failure" && res.status === 404)`.
   - Make single-deck delete modal (`deletingDeck`) contextual for class decks (`hasClassId`), block `onClose` while `deleteSaving`, disable Cancel & Confirm buttons while `deleteSaving`, and guard `handleDeleteConfirm` with `if (!deletingDeck || deleteSaving) return;` + `try / finally`, keeping `vocab-delete-deck-${deck.id}` and `vocab-delete-deck-confirm` unchanged.
   - Add comprehensive unit tests in `vocab-hub.test.tsx` and `vocab-group-detail.test.tsx`.
   - Run targeted Vitest suites.

## Validation & Rollback

- Validation: `pnpm --filter web exec vitest run src/components/vocab/vocab-deck-folders.test.ts src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-group-detail.test.tsx src/lib/repos/kernel.test.ts` passes.
- Rollback: `git checkout -- apps/web/src/lib/data-actions.ts apps/web/src/lib/repos/kernel.ts apps/web/src/lib/repos/kernel.test.ts apps/web/src/components/vocab/vocab-deck-folders.ts apps/web/src/components/vocab/vocab-deck-folders.test.ts apps/web/src/components/vocab/vocab-deck-list.tsx apps/web/src/components/vocab/vocab-hub.test.tsx apps/web/src/components/vocab/vocab-group-detail.test.tsx`.
