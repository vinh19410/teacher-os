---
title: "Phase 1: Shared Vocab Service & HTTP Refactor"
status: completed
priority: P1
effort: "3h"
dependencies: []
---

# Phase 1: Shared Vocab Service & HTTP Refactor

## Goal

Tách logic nghiệp vụ dùng chung của bộ từ vựng từ `apps/server/src/routes/vocab-teacher.ts` sang `apps/server/src/lib/vocab/vocab-service.ts` với cờ `bankOnly` tường minh và giữ nguyên 100% hành vi HTTP của 6 route hiện hữu.

## Files to Create / Modify

- Create: `apps/server/src/lib/vocab/vocab-service.ts`
- Modify: `apps/server/src/routes/vocab-teacher.ts`

## Tasks & Steps

### Task 1.1 — Xác minh baseline HTTP tests trước khi sửa
- **Goal:** Xác nhận bộ test HTTP từ vựng hiện tại đang xanh trước khi tái cấu trúc.
- **Target files and symbols:** `apps/server/src/routes/vocab-teacher.test.ts`.
- **Steps:**
  1. Chạy `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts`.
- **Success criteria:** Tất cả 14 test pass không sửa đổi.
- **Verify:** `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` exits 0 và in `14 passed (14)`.

### Task 1.2 — Tạo `apps/server/src/lib/vocab/vocab-service.ts`
- **Goal:** Cài đặt service dùng chung cho groups, decks, import, append, update deck, và tách biệt `upsertVocabWordReplace` (HTTP) với `upsertBankVocabWord` (MCP).
- **Target files and symbols:** `apps/server/src/lib/vocab/vocab-service.ts` (`MAX_WORD_INSERT_CHUNK`, `MAX_DECK_QUERY_CHUNK`, `normalizeOptionalText`, `isGroupNameUniqueError`, `chunkItems`, `requireOrgGroup`, `requireOrgDeck`, `listVocabGroups`, `createVocabGroup`, `findOrCreateVocabGroupByName`, `getVocabDeckWords`, `listVocabDecks`, `getVocabDeckDetail`, `importVocabDecks`, `appendVocabWords`, `updateVocabDeck`, `upsertVocabWordReplace`, `upsertBankVocabWord`).
- **Steps:**
  1. Khai báo `VocabServiceFailure`, `VocabServiceResult<T>`, `MAX_WORD_INSERT_CHUNK = 8` (`8 * 11 = 88 < 100` D1 bind vars) và `MAX_DECK_QUERY_CHUNK = 50` (tránh vượt 100 D1 bind vars khi `inArray`).
  2. Chuyển `normalizeOptionalText` (chuỗi rỗng/chỉ có khoảng trắng thành `null`), `isGroupNameUniqueError` (phân biệt `vocab_group_org_normalized_name_uq` vs PK `vocab_group.id`), `chunkItems`.
  3. Cài đặt `requireOrgGroup` và `requireOrgDeck(db, orgId, deckId, opts?: { bankOnly?: boolean })` — khi `bankOnly: true` bắt buộc `isNull(vocabDeck.classId)` và trả cùng 404 `VOCAB_ERROR_CODES.DECK_NOT_FOUND` nếu thiếu hoặc là class deck.
  4. Cài đặt `listVocabGroups(db, orgId, opts?: { bankOnly?: boolean; limit?: number; offset?: number })` (`deckCount` lọc theo `bankOnly`, clamp `limit` 1..100 default 50, `offset` >= 0, trả `{ groups, total, hasMore, nextOffset? }`), `createVocabGroup` (giữ hành vi HTTP 409 `GROUP_NAME_EXISTS` và hỗ trợ `input.id`), và `findOrCreateVocabGroupByName` dùng `onConflictDoNothing({ target: [vocabGroup.orgId, vocabGroup.normalizedName] })` + re-select khi race (kèm fallback bắt `isGroupNameUniqueError`).
  5. Cài đặt `getVocabDeckWords` (trả `VocabTeacherWord[]`), `listVocabDecks` (hỗ trợ `bankOnly`, `groupId` với `requireOrgGroup`, `ungrouped`, clamp `limit` `1..50` trong service + chunk `inArray` theo `MAX_DECK_QUERY_CHUNK = 50`; sort `desc(createdAt), desc(id)`; search trên `title` và `topic`: ASCII dùng `escapeLike` với `ESCAPE '\\'` trên `lower(title)` / `lower(coalesce(topic, ''))`, non-ASCII tải toàn bộ deck khớp điều kiện org/class/group rồi lọc trong JS bằng `normalizeVocabGroupName` NFC trước khi lấy `total` và `.slice(offset, offset + limit)`; đếm `wordCount` + map `groupName` chỉ cho các deck trên trang), và `getVocabDeckDetail` (phân trang `words`, trả `hasAudio: Boolean(w.audioKey || w.audioUrl)` và không trả `audioKey`/`audioUrl`). <!-- Updated: Red-Team #5 -->
  6. Cài đặt `importVocabDecks`: kiểm `decks.length >= 1 && decks.length <= VOCAB_CSV_IMPORT_MAX_DECKS`, mỗi deck `words.length >= 1`, và tổng số từ `<= VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST` (trả `400` nếu vi phạm); kiểm `classId` (nếu non-null) trước `groupId`; chuẩn hoá `const effectiveGroupId = input.groupId ?? null`; nếu `detectDuplicateTitles: true` thì query các `title` hiện có trong cùng `(orgId, classId, effectiveGroupId)` bằng **`input.classId === null ? isNull(vocabDeck.classId) : eq(vocabDeck.classId, input.classId)`** và **`effectiveGroupId === null ? isNull(vocabDeck.groupId) : eq(vocabDeck.groupId, effectiveGroupId)`** trước `db.batch`, trả non-blocking `duplicateTitles: string[]` (dedupe theo `normalizeVocabGroupName`, bắt cả trùng DB lẫn tự trùng trong batch); dùng `new Date(baseNowMs + deckIdx)` và `chunkItems(wordValues, MAX_WORD_INSERT_CHUNK)` trong 1 `db.batch`. <!-- Updated: Red-Team #4 -->
  7. Cài đặt `appendVocabWords` (query `max(sortOrder)` + `count`, nối từ `max + 1`, chunk 8, cập nhật `vocabDeck.updatedAt` trong cùng `db.batch`) và `updateVocabDeck`: **luôn verify `requireOrgDeck` trước `requireOrgGroup`** (khi `deckId` hợp lệ mà `groupId` lạ vẫn trả `GROUP_NOT_FOUND` như `vocab-teacher.test.ts:2054`, còn khi `deckId` ngoại tổ chức hoặc là class deck thì fail-closed với `DECK_NOT_FOUND` không lộ oracle `groupId`). <!-- Updated: Red-Team #6 -->
  8. Cài đặt riêng `upsertVocabWordReplace` (giữ 100% full-replace + fallback insert của HTTP `/words/upsert`, không chạm `audioKey`/`audioUrl`) và `upsertBankVocabWord` (luôn `bankOnly: true`; khi có `wordId` phải khớp trong deck và kiểm `!RESERVED_LIBRARY_ID_PREFIX_REGEX.test(wordId)` nếu không trả 404 `WORD_NOT_FOUND`, cập nhật theo patch semantics các trường `!== undefined`, từ chối empty patch hoặc chuỗi rỗng trên `word`/`translation`, chỉ cho `ipa`/`pos`/`example` xoá về `null` qua `""`/`null`, giữ nguyên `audioKey`/`audioUrl`; khi không có `wordId` bắt buộc `word` và `translation` trim non-empty và tự tính `sortOrder = max + 1` nếu omitted). <!-- Updated: Red-Team #8 -->
- **Success criteria:** File biên dịch sạch type, không dùng `eq(..., null)`, không rò `audioKey`/`audioUrl` ở các hàm dành cho MCP.
- **Verify:** `pnpm --filter server check-types` exits 0. <!-- Updated: Red-Team #1 -->

### Task 1.3 — Đấu nối lại 6 route trong `apps/server/src/routes/vocab-teacher.ts`
- **Goal:** Tái sử dụng `vocab-service.ts` cho 6 route tương ứng mà không làm thay đổi bất kỳ HTTP status code, error code, hay response shape `.strict()` nào.
- **Target files and symbols:** `apps/server/src/routes/vocab-teacher.ts` (`POST /groups`, `GET /decks/:deckId/words`, `POST /decks/rename`, `POST /decks/import-csv`, `POST /decks/:deckId/words/import`, `POST /words/upsert`).
- **Steps:**
  1. Thay inline logic của 6 route trên bằng lời gọi sang `vocab-service.ts` (`createVocabGroup`, `getVocabDeckWords`, `updateVocabDeck` với `bankOnly: false`, `importVocabDecks` với `detectDuplicateTitles: false`, `appendVocabWords` với `bankOnly: false`, `upsertVocabWordReplace`).
  2. Giữ nguyên nguyên văn các route không liên quan MCP (`groups/rename`, `groups/delete`, `decks`, `decks/clone`, `decks/delete`, `decks/:deckId/suggestions`, `suggestions*`, `progress*`, `words/:wordId/audio`).
  3. Đảm bảo `/decks/import-csv` và `/decks/:deckId/words/import` chỉ trả đúng 4 field của `VocabCsvImportResponse` (`id`, `deckIds`, `importedDecks`, `importedWords`), và `/words/upsert` trả `201` khi `created: true`, `200` khi `created: false`.
- **Success criteria:** Toàn bộ 14 test HTTP trong `vocab-teacher.test.ts` pass không cần sửa bất kỳ assertion nào.
- **Verify:** `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` exits 0 and prints `14 passed (14)`.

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
