---
phase: 2
title: "Phase 2: Assign Group Modal & Hub/Detail Entry"
status: completed
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Assign Group Modal & Hub/Detail Entry

## Goal
Xây dựng shared provenance & source-bucket helpers trong `vocab-deck-folders.ts`, tạo modal `VocabAssignGroupToClassModal` cho phép gán cả nhóm từ vựng từ một nguồn nhất quán sang lớp học (auto-batch >500 từ, bỏ qua bộ đã có, xử lý partial failure & `outcome-unknown`), và gắn nút `"Gán vào lớp"` vào `VocabDeckList` (chế độ Hub) lẫn `VocabGroupDetail`.

## Files to Create / Modify
- Modify: `apps/web/src/components/vocab/vocab-deck-folders.ts`
- Modify: `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
- Create: `apps/web/src/components/vocab/vocab-assign-group-modal.tsx`
- Create: `apps/web/src/components/vocab/vocab-assign-group-modal.test.tsx`
- Modify: `apps/web/src/components/vocab/vocab-deck-list.tsx`
- Modify: `apps/web/src/components/vocab/vocab-group-detail.tsx`
- Modify: `apps/web/src/components/vocab/vocab-hub.test.tsx`
- Modify: `apps/web/src/components/vocab/vocab-group-detail.test.tsx`

## Tasks & Steps

### Task 2.1 — Thêm Canonical Provenance & Group Source Bucket Helpers (TDD Red → Green)
- **Goal:** Có hàm thuần dùng chung cho cả `VocabAssignGroupToClassModal` và `VocabTeacherDecksTab` để khớp 1:1 logic dedup server và tách nguồn nhóm không trùng lặp.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
  - `apps/web/src/components/vocab/vocab-deck-folders.ts` (`buildTargetVocabDeckProvenance`, `isVocabDeckAlreadyInTarget`, `resolveGroupSourceBuckets`, `pickDefaultGroupSourceKey`)
- **Steps:**
  1. Trong `vocab-deck-folders.test.ts`, viết test mới cho:
     - `buildTargetVocabDeckProvenance` + `isVocabDeckAlreadyInTarget`: khớp cả 3 nhánh (`dst.sourceDeckId === src.id`, `src.sourceDeckId` trùng `dst.id` hoặc `dst.sourceDeckId`, `src.sourceLibraryDeckId` trùng `dst.sourceLibraryDeckId`), không khớp chéo lớp khác.
     - `resolveGroupSourceBuckets`: tách `classId === null` thành bucket `"independent"` (`"Ngân hàng riêng"`) đứng đầu, mỗi lớp khác thành `"class:<id>"` (`"Lớp <name>"`) sắp theo `localeCompare("vi")`; `pickDefaultGroupSourceKey(buckets, initialSource?)`: xử lý `"all-classes"` chọn bucket đầu tiên có key `"class:*"`, từ chối các filter không phải bucket (như `"all"`) và ưu tiên khớp `initialSource` hợp lệ rồi fallback bucket đầu tiên.
  2. Chạy `pnpm --filter web test -- src/components/vocab/vocab-deck-folders.test.ts` xác nhận Red phase.
  3. Cài đặt các helper trên vào `apps/web/src/components/vocab/vocab-deck-folders.ts`.
- **Success criteria:** Tất cả test trong `vocab-deck-folders.test.ts` pass.
- **Verify:** `pnpm --filter web test -- src/components/vocab/vocab-deck-folders.test.ts` exits 0 and prints all tests passed.

### Task 2.2 — Xây dựng `VocabAssignGroupToClassModal` (TDD Red → Green)
- **Goal:** Tạo modal gán cả nhóm sang lớp từ `/vocab` hoặc `/vocab/groups/$groupId`, có chọn nguồn (khi >1 bucket), chọn lớp đích (active trước, paused gắn `(Tạm dừng)`, loại trừ lớp nguồn), xem trước breakdown bộ mới/đã có/oversized, multi-batch `skipDuplicates: true`, recovery khi `outcome-unknown`/partial failure, và màn xác nhận.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-assign-group-modal.test.tsx`
  - `apps/web/src/components/vocab/vocab-assign-group-modal.tsx` (`VocabAssignGroupToClassModal`)
- **Steps:**
  1. Tạo `vocab-assign-group-modal.test.tsx` test đủ kịch bản:
     - Hiển thị tóm tắt 1 nguồn khi chỉ có Ngân hàng riêng; hiển thị `<Select data-testid="vocab-assign-group-source">` khi nhóm có bộ từ ở nhiều nguồn và tôn trọng `initialSource`; loại trừ lớp đang chọn làm nguồn khỏi `<Select data-testid="vocab-assign-group-class">`.
     - Hiển thị badge `"Đã có trong lớp"` & `"Bỏ qua X bộ đã có"`, disable nút xác nhận khi `toAssign.length === 0`; cảnh báo bộ oversized (>= 500 words).
     - Gán 1 lượt (`skipDuplicates: true`) → hiện màn xác nhận kèm link `/classes/$classId` (`search={{ tab: "vocab" }}`).
     - Gán >500 từ chia nhiều batch (`{ skipRefresh: true }` + 1 `refresh()` cuối); kiểm tra khi batch 1 trả `outcome-unknown` vẫn gọi `refresh()`.
     - Empty state khi `targetClasses.length === 0` (kèm link `/classes`).
  2. Chạy `pnpm --filter web test -- src/components/vocab/vocab-assign-group-modal.test.tsx` xác nhận Red phase.
  3. Tạo `apps/web/src/components/vocab/vocab-assign-group-modal.tsx`:
     - Dùng `<Modal open={open && group !== null} onClose={handleRequestClose} scrollableBody ...>`.
     - Dùng `wasOpenRef` chỉ reset state khi `closed -> open`.
     - Tính `effectiveTargetClassId = targetClasses.some((c) => c.id === selectedClassId) ? selectedClassId : (targetClasses[0]?.id ?? "")` (kèm `useEffect` sync theo `targetClasses` để không giữ stale `classId` khi đổi nguồn) và phân loại preview theo thứ tự `alreadyInTarget` trước rồi mới tới `oversized`.
     - Dùng `res.updated ?? batch.deckIds.length` (tuyệt đối không `||`), xử lý riêng `totalAdded === 0 && totalSkipped > 0` bằng `toast.info(...)`.
     - Không đặt bất kỳ `[aria-live="polite"]` nào ngoài `<Modal>`.
- **Success criteria:** Toàn bộ test trong `vocab-assign-group-modal.test.tsx` pass 100%.
- **Verify:** `pnpm --filter web test -- src/components/vocab/vocab-assign-group-modal.test.tsx` exits 0 and prints all tests passed.

### Task 2.3 — Gắn nút `"Gán vào lớp"` vào `VocabDeckList` (Hub) & `VocabGroupDetail`
- **Goal:** Giáo viên mở được `VocabAssignGroupToClassModal` trực tiếp từ header mỗi folder có tên ở `/vocab` và từ `PageHead` của `/vocab/groups/$groupId`.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-list.tsx` (`VocabDeckList`)
  - `apps/web/src/components/vocab/vocab-group-detail.tsx` (`VocabGroupDetail`)
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
  - `apps/web/src/components/vocab/vocab-group-detail.test.tsx`
- **Steps:**
  1. Trong `vocab-hub.test.tsx` và `vocab-group-detail.test.tsx`, thêm test kiểm tra:
     - Ở Hub mode (`classId={null}`), folder có tên hiển thị nút `vocab-folder-assign-class-${folderGroupId}`, `"Chưa phân nhóm"` không hiển thị; ở class mode (`classId="cl-1"`), không hiển thị nút này trên folder header. Bấm nút mở modal `vocab-assign-group-modal` với `initialSource` đúng theo `effectiveSourceFilter`.
     - Ở `VocabGroupDetail`, nút `vocab-group-detail-assign-class` hiển thị khi nhóm có ít nhất 1 bộ từ trong org (kể cả khi chỉ có ở Ngân hàng riêng), ẩn khi nhóm 0 bộ từ, và vẫn giữ đúng 1 `[aria-live="polite"]` trên trang khi modal đóng.
  2. Chạy test để xác nhận Red phase.
  3. Sửa `apps/web/src/components/vocab/vocab-deck-list.tsx`:
     - Thêm state `assigningGroup` (`{ id: string; name: string; initialSource: string | null } | null`), reset trong `useEffect([targetClassId, normalizedLockedGroupId])`.
     - Trong folder header (khi `isHubMode && folderGroupId !== null`), render nút `<Button type="button" size="sm" variant="secondary" data-testid={`vocab-folder-assign-class-${folderGroupId}`} aria-label={`Gán nhóm ${folder.name} vào lớp`} ...>Gán vào lớp</Button>` đặt trong cụm `flex-wrap`.
     - Mount `<VocabAssignGroupToClassModal ... />`.
  4. Sửa `apps/web/src/components/vocab/vocab-group-detail.tsx`:
     - Thêm state `assignModalOpen`, reset trong `useEffect([groupId])`.
     - Tính `hasAnyDeckInGroup = data.vocabDecks.some((d) => d.groupId === groupId)`. Khi `true`, render nút `<Button type="button" size="sm" variant="secondary" data-testid="vocab-group-detail-assign-class" aria-label={`Gán nhóm ${group.name} vào lớp`} onClick={() => setAssignModalOpen(true)}>Gán vào lớp</Button>` trên `PageHead` action bar.
     - Mount `<VocabAssignGroupToClassModal ... initialSource={scopedClass ? \`class:${scopedClass.id}\` : sourceScope.effectiveSourceFilter} />`.
- **Success criteria:** Toàn bộ test trong `vocab-deck-folders.test.ts`, `vocab-assign-group-modal.test.tsx`, `vocab-hub.test.tsx`, và `vocab-group-detail.test.tsx` pass 100%.
- **Verify:** `pnpm --filter web test -- src/components/vocab/vocab-deck-folders.test.ts src/components/vocab/vocab-assign-group-modal.test.tsx src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-group-detail.test.tsx` exits 0 and prints all tests passed.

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
