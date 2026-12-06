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
Mở rộng shared Zod contracts (`packages/api`), client action types (`apps/web`), và hai endpoint sao chép bộ từ vựng (`POST /api/kernel/vocab-library/clone` & `POST /api/kernel/vocab/decks/clone`) để hỗ trợ `skipDuplicates` (canonical provenance + intra-batch dedup an toàn D1 `<= 45` bind chunk) và `groupByCourse` (tự tìm/tạo `vocab_group` theo tên khóa, không tạo nhóm rỗng).

## Files to Create / Modify
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/vocab-contracts.test.ts`
- Modify: `apps/web/src/lib/data-actions.ts`
- Modify: `apps/server/src/routes/vocab-library.ts`
- Modify: `apps/server/src/routes/vocab-library.test.ts`
- Modify: `apps/server/src/routes/vocab-teacher.ts`
- Modify: `apps/server/src/routes/vocab-teacher.test.ts`

## Tasks & Steps

### Task 1.1 — Cập nhật Contracts & `KernelAction` (TDD Red → Green)
- **Goal:** Đồng bộ `.strict()` schema `vocabLibraryCloneSchema`, `vocabDeckCloneSchema` và union `KernelAction` cho `groupByCourse` / `skipDuplicates`.
- **Target files and symbols:**
  - `packages/api/src/vocab-contracts.test.ts` (~line 245)
  - `packages/api/src/contracts.ts` (`vocabLibraryCloneSchema`, `vocabDeckCloneSchema` ~lines 4524–4538)
  - `apps/web/src/lib/data-actions.ts` (`KernelAction` ~lines 437–445)
- **Steps:**
  1. Trong `packages/api/src/vocab-contracts.test.ts`, mở rộng test `vocabLibraryCloneSchema` và thêm assertions cho `vocabDeckCloneSchema`: chấp nhận `groupByCourse?: boolean` (trên library) và `skipDuplicates?: boolean` (trên cả 2), từ chối kiểu khác boolean hoặc extra field.
  2. Chạy `pnpm --filter @teacher-os/api test -- src/vocab-contracts.test.ts` để xác nhận Red phase.
  3. Trong `packages/api/src/contracts.ts`, thêm `groupByCourse: z.boolean().optional()` và `skipDuplicates: z.boolean().optional()` vào `vocabLibraryCloneSchema`; thêm `skipDuplicates: z.boolean().optional()` vào `vocabDeckCloneSchema` (cả hai giữ `.strict()`).
  4. Trong `apps/web/src/lib/data-actions.ts`, bổ sung `groupByCourse?: boolean; skipDuplicates?: boolean` cho `clone-vocab-library-decks` và `skipDuplicates?: boolean` cho `clone-vocab-teacher-decks`.
- **Success criteria:** Tất cả contract tests pass; `apps/web/src/lib/repos/kernel.ts` tiếp tục typecheck sạch.
- **Verify:** `pnpm --filter @teacher-os/api test -- src/vocab-contracts.test.ts` exits 0 and prints all tests passed.

### Task 1.2 — Nâng cấp `POST /api/kernel/vocab-library/clone` với `groupByCourse` & `skipDuplicates` (TDD Red → Green)
- **Goal:** Hỗ trợ gán bài từ Thư viện hệ thống có tự tạo/tìm nhóm theo tên khóa, bỏ qua bài đã tồn tại ở đích, chunked word insert (`MAX_CLONE_WORD_INSERT_CHUNK = 6`), và `createdAt` tuần tự theo `sortOrder`.
- **Target files and symbols:**
  - `apps/server/src/routes/vocab-library.test.ts`
  - `apps/server/src/routes/vocab-library.ts` (`cloneRawEnvelopeSchema`, `POST /clone`)
- **Steps:**
  1. Trong `apps/server/src/routes/vocab-library.test.ts`, viết test mới (Red phase):
     - `groupByCourse: true` tự tạo `vocab_group` theo tên khóa (`vocabLibraryCourse.name`), gắn `group_id` cho mọi deck được clone; khi gửi nhiều lượt liên tiếp cho cùng khóa thì tái dùng 1 `vocab_group` duy nhất; khi org đã có nhóm trùng tên (khác hoa thường/NFC) thì tái dùng nhóm đó.
     - `skipDuplicates: true` với hỗn hợp `[existing, missing]` chỉ clone deck thiếu và trả `201` `{ updated: 1, skipped: 1, duplicates: [existing] }`.
     - `skipDuplicates: true` + `groupByCourse: true` khi 100% deck đã có trong lớp trả `200` `{ id: "", updated: 0, skipped: N, duplicates }` và **không** tạo `vocab_group` rỗng.
     - Omitting flags vẫn giữ hành vi cũ (`groupId: null`, re-clone vẫn tạo bản mới).
     - `GET /api/student/vocab/overview` cho học viên lớp trả đúng `groupId` & `groupName` của khóa vừa clone.
  2. Chạy `pnpm --filter server test -- src/routes/vocab-library.test.ts` để xác nhận Red phase.
  3. Trong `apps/server/src/routes/vocab-library.ts`:
     - Cập nhật `cloneRawEnvelopeSchema` thêm `groupByCourse: z.boolean().optional()` và `skipDuplicates: z.boolean().optional()` (giữ `.strict()`).
     - Thêm `const MAX_CLONE_WORD_INSERT_CHUNK = 6;` và import `normalizeVocabGroupName` từ `@teacher-os/api/contracts`, `chunkItems` từ `../lib/vocab/vocab-service`, `vocabGroup` từ `@teacher-os/db/schema/index`.
     - Sau khi kiểm tra `existingDecks`:
       - Nếu `skipDup && decksToClone.length === 0`, return ngay `c.json({ id: "", updated: 0, skipped: duplicates.length, duplicates }, 200)` TRƯỚC khi query `vocabLibraryWord` và TRƯỚC khi tạo `vocabGroup`.
     - Load `libWords` chỉ cho `decksToClone.map((d) => d.id)` (chunk `<= 45`), giữ guard `422 LIBRARY_CLONE_TOO_LARGE` khi `decksToClone.length > MAX_CLONE_DECKS || decksToClone.length + libWords.length > MAX_CLONE_STATEMENTS`.
     - Nếu `groupByCourse` (chạy **sau** guard `422` và `decksToClone.length === 0`): lấy `courseIds` duy nhất của `decksToClone`, query `vocabLibraryCourse` (`id, name`), chuẩn hóa tên an toàn surrogate UTF-16 (`[...course.name.trim()].slice(0, 100).join("").trim()`), bỏ qua khóa có tên rỗng sau trim. Chèn nhóm mới qua `db.insert(vocabGroup).values(...).onConflictDoNothing({ target: [vocabGroup.orgId, vocabGroup.normalizedName] })` ngay trong cùng `db.batch` (đặt trước `vocabDeck` inserts để 100% atomic — 0 nhóm rỗng mồ côi nếu `db.batch` lỗi), và gán `groupId` trên từng `vocabDeck` theo `courseId` bằng subquery `(SELECT ${vocabGroup.id} FROM ${vocabGroup} WHERE ${vocabGroup.orgId} = ${ctx.orgId} AND ${vocabGroup.normalizedName} = ${normName} LIMIT 1)` (hoặc `null` nếu tên khóa rỗng).
     - Giữ `vocabDeck` là single-row insert trong `batchOps` (không refactor thành multi-row insert để tránh vượt trần D1), với `createdAt = new Date(baseNowMs + idx)`.
     - Chunk `wordValues` theo `MAX_CLONE_WORD_INSERT_CHUNK = 6` (`6 * 16 = 96 < 100` D1 bind vars) vào `batchOps` và chạy `db.batch`.
     - Return `201` `{ id: firstDeckId, updated: decksToClone.length, skipped: skipDup ? duplicates.length : 0, duplicates }`.
- **Success criteria:** Toàn bộ test cũ và mới trong `vocab-library.test.ts` pass 100%.
- **Verify:** `pnpm --filter server test -- src/routes/vocab-library.test.ts` exits 0 and prints all tests passed.

### Task 1.3 — Nâng cấp `POST /api/kernel/vocab/decks/clone` với canonical provenance dedup & `skipDuplicates` (TDD Red → Green)
- **Goal:** Hỗ trợ `skipDuplicates` với kiểm tra canonical provenance (3 nhánh: direct `sourceDeckId`, transitive/sibling `sourceDeckId`, `sourceLibraryDeckId`), tách `inArray` chunk `<= 45` an toàn D1, và intra-batch provenance dedup.
- **Target files and symbols:**
  - `apps/server/src/routes/vocab-teacher.test.ts`
  - `apps/server/src/routes/vocab-teacher.ts` (`cloneRawEnvelopeSchema`, `POST /decks/clone`)
- **Steps:**
  1. Trong `apps/server/src/routes/vocab-teacher.test.ts`, viết test mới (Red phase):
     - `skipDuplicates: true` partial skip (`201`, `{ updated, skipped, duplicates }`) và all-duplicate (`200`, `{ id: "", updated: 0, skipped, duplicates }`).
     - Transitive sibling clone: `Bank B1 -> ClassA A1` & `Bank B1 -> ClassB C1`, clone `A1 -> ClassB` với `skipDuplicates: true` bị skip.
     - Library-origin cross-path: `Library L1 -> ClassA` & `Library L1 -> Bank B1`, clone `B1 -> ClassA` với `skipDuplicates: true` bị skip.
     - Reverse clone về Hub (`dst.id === src.sourceDeckId`) bị skip.
     - Intra-batch dedup: gửi `[B1, A1]` (trong đó `A1.sourceDeckId === B1.id`) với `skipDuplicates: true` chỉ tạo 1 deck, deck thứ 2 nằm trong `duplicates` & `skipped: 1`.
     - 50 deck clone với `skipDuplicates: true` (> ngưỡng chunk 45) chạy thành công không lỗi SQLite/D1.
     - Bỏ qua `skipDuplicates` vẫn giữ nguyên hành vi cũ (vẫn cho re-clone, `sourceDeckId` trỏ `srcDeck.id`).
  2. Chạy `pnpm --filter server test -- src/routes/vocab-teacher.test.ts` để xác nhận Red phase.
  3. Trong `apps/server/src/routes/vocab-teacher.ts`:
     - Cập nhật `cloneRawEnvelopeSchema` thêm `skipDuplicates: z.boolean().optional()` (giữ `.strict()`).
     - Thêm `const MAX_DEDUP_QUERY_CHUNK = 45;`.
     - Tách truy vấn target provenance thành **4 tập query độc lập** (`dst.sourceDeckId IN srcIds`, `dst.id IN srcParentIds`, `dst.sourceDeckId IN srcParentIds`, `dst.sourceLibraryDeckId IN srcLibraryIds`), mỗi tập chia `chunkItems(..., MAX_DEDUP_QUERY_CHUNK)` chạy `Promise.all` (chỉ chạy khi mảng khác rỗng; mỗi query tối đa 47 binds < 100 D1) — tuyệt đối không gộp nhiều `inArray` vào 1 `WHERE OR`.
     - Khi `skipDup === true`, **trước** khi query `vocabWord` và **trước** check `MAX_CLONE_STATEMENTS`:
       - Kiểm tra self-target `(srcDeck.classId ?? null) === classId` (đã nằm ở đích → đưa vào `duplicates` và bỏ qua).
       - Sắp xếp `sourceDecks` theo topological depth trong batch (cha trước con, kiểm tra `!srcDeck.sourceDeckId || !batchDeckIdSet.has(srcDeck.sourceDeckId)` trước; giữ tie-break `(createdAt, id)`) để kết quả intra-batch dedup luôn xác định với cả chuỗi 2+ hop bất kể UUID; khi một deck trong batch bị skip vì intra-batch dedup, vẫn ghi `srcDeck.id` vào `seenIds` để deck cháu kế tiếp cũng nhận ra đã được phủ.
       - Nếu `decksToClone.length === 0`, return ngay `200 { id: "", updated: 0, skipped: duplicates.length, duplicates }` TRƯỚC khi query `vocabWord`.
     - Khi `skipDup === false`, giữ nguyên `decksToClone = sourceDecks`, `duplicates` là tập `srcDeck.id` đã khớp target.
     - **Sau** bước lọc `decksToClone`, query `sourceWords` chỉ cho `decksToClone.map((d) => d.id)` (chunk `<= 45`), check `decksToClone.length + sourceWords.length > MAX_CLONE_STATEMENTS` → 422, giữ nguyên insert `sourceDeckId: srcDeck.id` và TOCTOU-safe `groupId`.
     - Return `201 { id: firstDeckId, updated: decksToClone.length, skipped: skipDup ? duplicates.length : 0, duplicates }`.
- **Success criteria:** Toàn bộ test cũ và mới trong `vocab-teacher.test.ts` pass 100%.
- **Verify:** `pnpm --filter @teacher-os/api test -- src/vocab-contracts.test.ts && pnpm --filter server test -- src/routes/vocab-library.test.ts src/routes/vocab-teacher.test.ts` exits 0 and prints all tests passed.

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
