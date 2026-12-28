# Phase 1 — Web VocabDeckEditorDialog & VocabDeckWordsDialog

## Goal
Tách `serverWords` (React Query `staleTime: 60_000`) khỏi `draftRows` local trong `VocabDeckEditorDialog`, dùng chung `vocabDeckWordsQueryOptions` với `VocabDeckWordsDialog`, nối đủ 10 điểm mutation/poll nền + guard 401 + dọn cache khi xoá deck ở `DataProvider`.

## Target files and symbols
- `apps/web/src/lib/repos/vocab-deck-words.ts` (new): `VOCAB_DECK_WORDS_STALE_TIME_MS`, `vocabDeckWordsAllQueryKey`, `vocabDeckWordsQueryKey`, `fetchVocabDeckWords`, `vocabDeckWordsQueryOptions`
- `apps/web/src/components/vocab/vocab-deck-words-dialog.tsx`: `VocabDeckWordsDialog`
- `apps/web/src/components/vocab/vocab-deck-editor.tsx`: `VocabDeckEditorDialog`
- `apps/web/src/lib/data-provider.tsx`: `DataProvider` (`applyPatch` & `refetch` invalidation)
- `apps/web/src/lib/repos/vocab-deck-words.test.ts` (new)
- `apps/web/src/components/vocab/vocab-hub.test.tsx`

## Tasks & Steps
1. Tạo `vocab-deck-words.ts` ném `HttpError` và `staleTime: 60_000`.
2. Cập nhật `VocabDeckWordsDialog` dùng `vocabDeckWordsQueryOptions(deckId)`.
3. Refactor `VocabDeckEditorDialog` tách `serverWords` + `draftRows`, reset theo `deckId`, cancel audio poll ở `handleSaveRow`/`handleRemoveRow`, xử lý draft sau `refreshed` (kể cả khi refetch lỗi), surgical `setQueryData` cho AI image/audio/409/poll nền, guard `401 -> reauth()` ở 6 direct `fetch`.
4. Nối `DataProvider` (`applyPatch` & `refetch`) dọn cache khi `delete-vocab-deck` / `delete-vocab-decks-bulk`.
5. Viết & chạy unit tests.

## Success criteria
Đóng/mở lại dialog cùng `deckId` trong 60s phát 0 GET mới; mọi mutation & poll nền giữ nguyên `draftRows` và input đang gõ.

## Verify
`pnpm --filter web exec vitest run src/lib/repos/vocab-deck-words.test.ts src/components/vocab/vocab-hub.test.tsx src/test/class-teacher-pages.test.tsx` exits 0 with all tests passing.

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
