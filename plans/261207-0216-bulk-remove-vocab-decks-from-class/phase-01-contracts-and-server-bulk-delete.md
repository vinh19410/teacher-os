---
phase: 1
title: "Contracts & Server Bulk Delete API"
status: completed
---

# Phase 1: Contracts & Server Bulk Delete API

## Context

Add `POST /api/kernel/vocab/decks/delete-bulk` supporting up to `VOCAB_DECK_BULK_DELETE_MAX = 50` decks per request, with strict org ownership verification, single-batch atomic deletion (`vocab_card` non-`libword-%`, `vocab_suggestion`, `vocab_word`, `vocab_deck`) preserving `vocab_review_log` and source/library originals, and chunked unreferenced R2 media cleanup (dispatched via `runInBackground` in production to stay well below the 15s client timeout).

## Files Modified

- Tests (TDD Red first):
  - `packages/api/src/vocab-contracts.test.ts`
  - `apps/server/src/routes/vocab-teacher.test.ts`
- Implementation:
  - `packages/api/src/contracts.ts`
  - `apps/server/src/lib/vocab/vocab-media.ts`
  - `apps/server/src/lib/vocab/vocab-service.ts`
  - `apps/server/src/routes/vocab-teacher.ts`

## Steps

1. **Contracts TDD (`packages/api`):**
   - Add unit tests in `packages/api/src/vocab-contracts.test.ts` for `VOCAB_DECK_BULK_DELETE_MAX` (`50`), `vocabDeckBulkDeleteSchema` (trim IDs, 1..50 items, reject empty `[]`, `51` items, whitespace-only, `> 128` chars, `.strict()` unknown keys), and `vocabDeckBulkDeleteResponseSchema`.
   - Implement `VOCAB_DECK_BULK_DELETE_MAX`, `vocabDeckBulkDeleteSchema`, and `vocabDeckBulkDeleteResponseSchema` in `packages/api/src/contracts.ts`.
   - Run `pnpm --filter @teacher-os/api test`.
2. **Batch Media Cleanup (`apps/server/src/lib/vocab/vocab-media.ts`):**
   - Refactor `deleteUnreferencedVocabMediaKeys` via helper `deleteUnreferencedColumnKeys(db, store, column, rawKeys)`:
     - Filter `typeof k === "string" && k.trim().length > 0` (preserving exact key string without trimming), deduplicate with `Set`.
     - Return early with 0 DB queries when both key lists are empty.
     - Query `.selectDistinct({ key: column }).from(vocabWord).where(inArray(column, chunk))` in chunks of `MAX_MEDIA_REF_CHUNK = 50` (`<= 50` bind vars `< 100`).
     - Delete unreferenced keys in bounded batches of `10` using `Promise.allSettled(batch.map((k) => Promise.resolve().then(() => store.delete(k)).catch(() => undefined)))`, wrapped in `try/catch` best-effort post-commit GC.
3. **Service (`apps/server/src/lib/vocab/vocab-service.ts`):**
   - Add `deleteVocabDecks(db, orgId, input, deps?: { mediaStore?: MediaStore; runInBackground?: (promise: Promise<unknown>) => void })`:
     - Trim & dedupe `deckIds`, validate `1..50`.
     - Verify all `uniqueDeckIds` belong to `orgId` before any delete (`404 VOCAB_DECK_NOT_FOUND` on mismatch).
     - Query `vocabWord` rows with non-null `audioKey` or `imageKey` in `uniqueDeckIds`.
     - Execute 1 `db.batch` deleting:
       - `vocabCard` where `and(notLike(vocabCard.wordId, "libword-%"), inArray(vocabCard.wordId, db.select({ id: vocabWord.id }).from(vocabWord).where(inArray(vocabWord.deckId, uniqueDeckIds))))`
       - `vocabSuggestion` where `and(eq(vocabSuggestion.orgId, orgId), inArray(vocabSuggestion.deckId, uniqueDeckIds))`
       - `vocabWord` where `inArray(vocabWord.deckId, uniqueDeckIds)`
       - `vocabDeck` where `and(eq(vocabDeck.orgId, orgId), inArray(vocabDeck.id, uniqueDeckIds))` `.returning({ id: vocabDeck.id })`
     - If `deletedDecks.length === 0`, return `404 VOCAB_DECK_NOT_FOUND`.
     - When `mediaWords.length > 0`, schedule `deleteUnreferencedVocabMediaKeys(...)` via `deps?.runInBackground(cleanupPromise)` if provided (production `waitUntil`), else `await cleanupPromise` (deterministic tests).
4. **Route (`apps/server/src/routes/vocab-teacher.ts`) & Integration Tests (`apps/server/src/routes/vocab-teacher.test.ts`):**
   - Add `runInBackground?: (promise: Promise<unknown>) => void;` to `vocabTeacherRoutes` deps (automatically forwarded from `kernelRoutes(deps)`).
   - Add `POST /decks/delete-bulk` with `16KB` `bodyLimit`, `kernelCtx` auth check, `vocabDeckBulkDeleteSchema` validation, and `deleteVocabDecks` call (forwarding `mediaStore` and `runInBackground`).
   - Add tests for validation (`400`, `413`, `401`/`403`), anti-IDOR all-or-nothing (`[own, foreign]` & `[own, nonexistent]` → `404`, `own` untouched), and happy path (dedupe `[d1, d2, d3, d1]`, deletes decks/words/cards/suggestions, preserves bank deck, shared R2 keys, `libword-%` cards, `vocab_review_log`, deletes unreferenced R2 keys, updates `/api/kernel` snapshot).
   - Run `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts`.

## Validation & Rollback

- Validation: `pnpm --filter @teacher-os/api test` and `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` pass.
- Rollback: `git checkout -- packages/api/src/contracts.ts packages/api/src/vocab-contracts.test.ts apps/server/src/lib/vocab/vocab-media.ts apps/server/src/lib/vocab/vocab-service.ts apps/server/src/routes/vocab-teacher.ts apps/server/src/routes/vocab-teacher.test.ts`.
