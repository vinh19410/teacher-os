---
phase: 1
title: "Phase 1: Contracts & Server APIs"
status: completed
priority: P1
effort: "1.5h"
dependencies: []
---

# Phase 1: Contracts & Server APIs

## Goal
Mở rộng shared Zod contracts, thêm endpoint bulk move `POST /api/kernel/vocab/decks/move-group` an toàn multi-tenant/D1, và bổ sung `groupId`, `groupName`, `courseId` vào API tổng quan/gợi ý từ vựng học viên mà không cần DB migration.

## Files to Create / Modify
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/vocab-contracts.test.ts`
- Modify: `apps/server/src/lib/vocab/vocab-service.ts`
- Modify: `apps/server/src/routes/vocab-teacher.ts`
- Modify: `apps/server/src/routes/vocab-teacher.test.ts`
- Modify: `apps/server/src/lib/vocab-provision.ts`
- Modify: `apps/server/src/routes/vocab.ts`
- Modify: `apps/server/src/routes/vocab.test.ts`

- Modify: `apps/student/src/components/vocab/vocab-course-catalog.test.tsx` (fixture `VocabOverviewDeck` giữ `check-types` toàn monorepo xanh)
- Modify: `apps/student/src/components/vocab/vocab-overview-helpers.test.ts` (fixture `makeDeck`)
- Modify: `apps/student/src/components/vocab/vocab-overview-page.test.tsx` (fixture `makeDeck` + suggestion)
- Modify: `apps/student/src/components/vocab/vocab-suggestion-list.test.tsx` (fixture suggestion)

## Tests Before (TDD Red Phase)
Viết test trước khi sửa implementation cho:
1. `vocabDeckBulkGroupSchema` & `vocabDeckBulkGroupResponseSchema`, cùng 2-way compatibility của `vocabOverviewDeckSchema` / `vocabSuggestionItemSchema` trong `packages/api/src/vocab-contracts.test.ts`.
2. `POST /api/kernel/vocab/decks/move-group` (happy path, ungrouped `null`, dedupe `deckIds`, >50 decks → 400, empty → 400, cross-org deck IDOR → 404 `DECK_NOT_FOUND` kể cả khi `groupId` lạ, cross-org group IDOR → 404 `GROUP_NOT_FOUND`) trong `apps/server/src/routes/vocab-teacher.test.ts`.
3. `GET /api/student/vocab/overview` trả về `groupId`, `groupName`, `courseId` cho lớp/gợi ý/thư viện, `groupName` trên pending suggestion, và fallback `null` cho dangling/cross-org `group_id` trong `apps/server/src/routes/vocab.test.ts`.

## Tasks & Steps

### Task 1.1 — Mở rộng schemas hợp đồng API (TDD Red → Green)
- **Goal:** Bổ sung `VOCAB_DECK_BULK_GROUP_MAX`, `vocabDeckBulkGroupSchema`, `vocabDeckBulkGroupResponseSchema` và các field `groupId`, `groupName`, `courseId` vào schema overview/suggestion giữ `.strict()`.
- **Target files and symbols:**
  - `packages/api/src/vocab-contracts.test.ts`
  - `packages/api/src/contracts.ts` (sau `vocabDeckDeleteSchema` ~line 4252; `vocabSuggestionItemSchema` ~line 4683; `vocabOverviewDeckSchema` ~line 4707)
- **Steps:**
  1. Thêm unit tests trong `packages/api/src/vocab-contracts.test.ts` cho `vocabDeckBulkGroupSchema`, `vocabDeckBulkGroupResponseSchema`, và `vocabOverviewSchema` 2-way compatibility (payload cũ thiếu 3 field vẫn parse thành `null`; payload mới chứa đủ giá trị hợp lệ; key lạ vẫn fail).
  2. Chạy `pnpm --filter @teacher-os/api test -- vocab-contracts` để xác nhận Red phase (fail do thiếu export/schema).
  3. Trong `packages/api/src/contracts.ts`:
     - Export `VOCAB_DECK_BULK_GROUP_MAX = 50`, `vocabDeckBulkGroupSchema` (`deckIds: z.array(z.string().trim().min(1).max(128)).min(1).max(VOCAB_DECK_BULK_GROUP_MAX)`, `groupId: z.string().trim().min(1).max(128).nullable()`, `.strict()`), `VocabDeckBulkGroupInput`, `vocabDeckBulkGroupResponseSchema` (`updated: z.number().int().min(0)`, `groupId: z.string().min(1).nullable()`, `.strict()`), `VocabDeckBulkGroupResponse`.
     - Trong `vocabSuggestionItemSchema`: thêm `groupName: z.string().min(1).nullable().catch(null)`.
     - Trong `vocabOverviewDeckSchema`: thêm `groupId: z.string().min(1).nullable().catch(null)`, `groupName: z.string().min(1).nullable().catch(null)`, `courseId: z.string().min(1).nullable().catch(null)`.
  4. Cập nhật 4 file fixture test phía student (`apps/student/src/components/vocab/vocab-course-catalog.test.tsx:426-450`, `vocab-overview-helpers.test.ts:20-34`, `vocab-overview-page.test.tsx:58-72,407-415`, `vocab-suggestion-list.test.tsx:47-64`) bổ sung `groupId: null, groupName: null, courseId: null` / `groupName: null` để giữ `pnpm check-types` toàn monorepo xanh ngay sau Phase 1.
- **Success criteria:** Toàn bộ test hợp đồng cũ và mới pass; schema vẫn `.strict()`.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0 and prints all tests passed.

### Task 1.2 — Thêm `moveVocabDecksToGroup` và route `POST /api/kernel/vocab/decks/move-group`
- **Goal:** Giáo viên có thể chuyển tối đa 50 bộ từ (hoặc gỡ về `null`) trong 1 request an toàn anti-oracle, anti-TOCTOU và không vượt quá giới hạn 100 bind vars của D1.
- **Target files and symbols:**
  - `apps/server/src/routes/vocab-teacher.test.ts`
  - `apps/server/src/lib/vocab/vocab-service.ts` (`moveVocabDecksToGroup`)
  - `apps/server/src/routes/vocab-teacher.ts` (`vocabTeacherRoutes`, handler `POST /decks/move-group`)
- **Steps:**
  1. Thêm suite test trong `apps/server/src/routes/vocab-teacher.test.ts` cho `POST /api/kernel/vocab/decks/move-group` (happy path move nhiều deck, move về `null`, dedupe `deckIds` trùng lặp, `[]` hoặc `> 50` trả `400`, cross-org deck + invalid group trả `404` `VOCAB_DECK_NOT_FOUND`, valid org decks + cross-org/unknown group trả `404` `VOCAB_GROUP_NOT_FOUND`, kiểm tra `/api/kernel` snapshot phản ánh `groupId` mới).
  2. Chạy `pnpm --filter server test -- vocab-teacher` để xác nhận Red phase (404 route chưa tồn tại).
  3. Trong `apps/server/src/lib/vocab/vocab-service.ts`, cài `moveVocabDecksToGroup(db, orgId, input, opts?)`:
     - Dedupe `uniqueDeckIds = [...new Set(input.deckIds)]`. Nếu rỗng hoặc `> VOCAB_DECK_BULK_GROUP_MAX`, trả `{ ok: false, status: 400, error: "invalid deckIds" }`.
     - Truy vấn `SELECT id FROM vocab_deck WHERE org_id = orgId AND id IN (uniqueDeckIds)`. Nếu `foundRows.length !== uniqueDeckIds.length`, trả `404` với `VOCAB_ERROR_CODES.DECK_NOT_FOUND` (luôn kiểm tra deck TRƯỚC group để chống oracle).
     - Nếu `input.groupId !== null`, gọi `requireOrgGroup(db, orgId, input.groupId)` → trả 404 `GROUP_NOT_FOUND` nếu không tồn tại trong org.
     - Thực thi 1 câu `UPDATE vocab_deck SET group_id = input.groupId, updated_at = now WHERE ...`: luôn có `eq(vocabDeck.orgId, orgId)` và `inArray(vocabDeck.id, uniqueDeckIds)`; khi `input.groupId !== null` kẹp thêm `sql\`EXISTS (SELECT 1 FROM ${vocabGroup} WHERE ${vocabGroup.id} = ${input.groupId} AND ${vocabGroup.orgId} = ${orgId})\`` để chặn TOCTOU dưới `PRAGMA foreign_keys = OFF`.
     - Nếu `updatedRows.length === 0`: khi `input.groupId !== null`, kiểm tra lại `requireOrgGroup(db, orgId, input.groupId)` — nếu nhóm không còn trả `404` `VOCAB_ERROR_CODES.GROUP_NOT_FOUND`, ngược lại trả `404` `VOCAB_ERROR_CODES.DECK_NOT_FOUND`. Nếu `updatedRows.length > 0`, trả `{ ok: true, data: { updated: updatedRows.length, groupId: input.groupId } }`.
  4. Trong `apps/server/src/routes/vocab-teacher.ts`, đăng ký `routes.post("/decks/move-group", ...)` kèm `bodyLimit({ maxSize: 16 * 1024, onError: (bc) => bc.json({ error: "payload too large" }, 413) })`, dùng `readBody(c, vocabDeckBulkGroupSchema)`, gọi `moveVocabDecksToGroup(deps.getDb(), ctx.orgId, body.data)`, trả `c.json<VocabDeckBulkGroupResponse>(res.data)`.
- **Success criteria:** Tất cả case happy path, ungrouped, dedupe, cap 50, anti-oracle và TOCTOU đều pass.
- **Verify:** `pnpm --filter server test -- vocab-teacher` exits 0 and prints all tests passed.

### Task 1.3 — Mở rộng `loadStudentAccessibleDecks` & `GET /api/student/vocab/overview`
- **Goal:** Học viên nhận `groupId`, `groupName` (cho lớp/gợi ý) và `courseId` (cho khóa thư viện) trong overview và `groupName` trong pending suggestions, an toàn với dangling/cross-org `group_id`.
- **Target files and symbols:**
  - `apps/server/src/routes/vocab.test.ts`
  - `apps/server/src/lib/vocab-provision.ts` (`AccessibleStudentDeck`, `loadStudentAccessibleDecks`)
  - `apps/server/src/routes/vocab.ts` (`registerVocabRoutes` → `GET /vocab/overview`)
- **Steps:**
  1. Cập nhật 4 `.toEqual` hiện có trong `apps/server/src/routes/vocab.test.ts` (quanh lines 332, 980, 1098, 1536) thêm `groupId`, `groupName`, `courseId` và bổ sung test cho deck lớp có nhóm, suggestion pending + accepted có nhóm, và deck có `group_id` trỏ tới nhóm không tồn tại hoặc org khác trả `null`.
  2. Chạy `pnpm --filter server test -- vocab.test.ts` xác nhận Red phase (fail ở assertion field mới).
  3. Trong `apps/server/src/lib/vocab-provision.ts`:
     - Import `vocabGroup`.
     - Thêm `groupId?: string | null; groupName?: string | null; courseId?: string | null;` (optional để không gãy `Map<string, AccessibleStudentDeck>` trong `/progress/overview` tại `apps/server/src/routes/vocab-teacher.ts:1268-1438`) vào `AccessibleStudentDeck`.
     - Trong `loadStudentAccessibleDecks`, thêm `.leftJoin(vocabGroup, and(eq(vocabDeck.groupId, vocabGroup.id), eq(vocabGroup.orgId, vocabDeck.orgId)))` vào cả `enrolledRows` và `suggestedRows`, select `groupId: vocabGroup.id, groupName: vocabGroup.name`, map `courseId: null`.
     - Trong `libraryRows`, thêm `courseId: vocabLibraryCourse.id` vào `select` và `.groupBy(...)`, map `groupId: null, groupName: null, courseId: row.courseId`.
  4. Trong `apps/server/src/routes/vocab.ts`:
     - Import `vocabGroup`.
     - Trong `pendingSuggestions`, thêm `.leftJoin(vocabGroup, and(eq(vocabDeck.groupId, vocabGroup.id), eq(vocabGroup.orgId, vocabDeck.orgId)))`, select `groupName: vocabGroup.name`, giữ nguyên `.groupBy(vocabSuggestion.id)`, map `groupName: row.groupName ?? null`.
     - Trong `decks.map(...)`, map `groupId: d.groupId ?? null, groupName: d.groupName ?? null, courseId: d.courseId ?? null`.
  5. Kiểm tra cả `apps/server/src/routes/vocab-teacher.ts:1060-1096` (`/progress`) và `:1393-1439` (`/progress/overview`) vẫn an toàn và không truyền thừa field sang `vocabStudentProgressDeckSchema.strict()`.
- **Success criteria:** Toàn bộ test `vocab.test.ts` pass và `vocab-teacher.ts` progress routes không bị ảnh hưởng.
- **Verify:** `pnpm --filter server test -- vocab && pnpm check-types` exits 0.

## Refactor & Tests After
- Rà soát tái sử dụng `requireOrgGroup` / `VocabServiceResult` trong `vocab-service.ts`, không lặp logic SQL.
- Chạy lại regression gate cuối phase: `pnpm --filter @teacher-os/api test && pnpm --filter server test -- vocab && pnpm check-types`.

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
