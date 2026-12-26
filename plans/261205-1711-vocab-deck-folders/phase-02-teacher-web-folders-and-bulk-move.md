---
phase: 2
title: "Phase 2: Teacher Web Folders & Bulk Move"
status: completed
priority: P1
effort: "2h"
dependencies: [1]
---

# Phase 2: Teacher Web Folders & Bulk Move

## Goal
Hiển thị danh sách bộ từ giáo viên (`VocabDeckList`) theo khối thư mục đóng/mở (kèm tạo bộ từ điền sẵn nhóm, đổi tên/xoá thư mục qua `VocabGroupManagerModal`, và chọn nhiều bộ từ để chuyển thư mục hàng loạt), bảo toàn 100% testid và selector E2E hiện có.

## Files to Create / Modify
- Modify: `apps/web/src/lib/data-actions.ts`
- Modify: `apps/web/src/lib/repos/kernel.ts`
- Modify: `apps/web/src/lib/repos/kernel.test.ts`
- Create: `apps/web/src/components/vocab/vocab-deck-folders.ts`
- Create: `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
- Modify: `apps/web/src/components/vocab/vocab-group-manager-modal.tsx`
- Modify: `apps/web/src/components/vocab/vocab-csv-import-dialog.tsx`
- Modify: `apps/web/src/components/vocab/vocab-deck-list.tsx`
- Modify: `apps/web/src/components/vocab/vocab-hub.test.tsx`

## Tests Before (TDD Red Phase)
1. Tạo `apps/web/src/components/vocab/vocab-deck-folders.test.ts` test thuần cho `groupTeacherVocabDecks` (bỏ qua nhóm rỗng, sort theo tiếng Việt, `Chưa phân nhóm` cuối cùng, deck mang `groupId` mồ côi rơi về `Chưa phân nhóm`), `chunkBulkMoveDeckIds` (dedupe + chunk tối đa 50), và `areAllSelectedDecksInGroup`.
2. Bổ sung unit tests vào `apps/web/src/components/vocab/vocab-hub.test.tsx` cho: render khối thư mục đóng/mở mặc định mở, nút `"Thêm bộ từ"` trên header thư mục pre-fill `groupId` (và không trùng role name `"Tạo bộ từ"`), nút `"Đổi tên"` / `"Xoá"` trên folder header mở `VocabGroupManagerModal` đúng dòng và giữ focus vào input đổi tên sau rAF, pre-fill nhóm khi tạo/import CSV lúc đang lọc nhóm, tri-state checkbox thư mục + prune selection khi đổi filter, và bulk move (>50 bộ từ dùng `skipRefresh` + `refresh()`, lỗi giữa chừng giữ lại deck chưa xong, disable nút no-op khi toàn bộ deck đã thuộc nhóm đích).

## Tasks & Steps

### Task 2.1 — Nối action `move-vocab-decks-group` vào web kernel store
- **Goal:** `useData().dispatch` gửi được `POST /api/kernel/vocab/decks/move-group` và refresh snapshot.
- **Target files and symbols:**
  - `apps/web/src/lib/data-actions.ts` (`KernelAction`)
  - `apps/web/src/lib/repos/kernel.ts` (`kernelCommand`)
  - `apps/web/src/lib/repos/kernel.test.ts`
- **Steps:**
  1. Thêm `{ type: "move-vocab-decks-group"; payload: { deckIds: string[]; groupId: string | null } }` vào `KernelAction` trong `apps/web/src/lib/data-actions.ts`.
  2. Thêm `case "move-vocab-decks-group"` trong `kernelCommand` (`apps/web/src/lib/repos/kernel.ts:43`) trả về `{ path: "/api/kernel/vocab/decks/move-group", body: { ...action.payload } }`.
  3. Bổ sung unit test cho `kernelCommand` trong `apps/web/src/lib/repos/kernel.test.ts` xác nhận path & body của `move-vocab-decks-group`.
- **Success criteria:** Typecheck `apps/web` và test `kernel.test.ts` pass.
- **Verify:** `pnpm --filter web test -- kernel.test.ts && pnpm --filter web check-types` exits 0.

### Task 2.2 — Pure helper `vocab-deck-folders.ts` (TDD Red → Green)
- **Goal:** Đóng gói logic gom nhóm, đếm số từ, chia batch 50 và kiểm tra no-op bulk move bằng pure functions.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
  - `apps/web/src/components/vocab/vocab-deck-folders.ts` (`TeacherVocabFolderSection`, `groupTeacherVocabDecks`, `chunkBulkMoveDeckIds`, `areAllSelectedDecksInGroup`)
- **Steps:**
  1. Viết `vocab-deck-folders.test.ts` kiểm chứng đầy đủ các edge case.
  2. Chạy `pnpm --filter web test -- vocab-deck-folders` xác nhận Red phase.
  3. Cài đặt `apps/web/src/components/vocab/vocab-deck-folders.ts`: chỉ sinh folder cho nhóm có `>= 1` deck trong `decks` với `key = group.id` (không render thư mục rỗng); các deck không có `groupId` hợp lệ vào `{ key: "ungrouped", groupId: null, name: "Chưa phân nhóm", isUngrouped: true }` ở cuối.
- **Success criteria:** Mọi test trong `vocab-deck-folders.test.ts` pass.
- **Verify:** `pnpm --filter web test -- vocab-deck-folders` exits 0.

### Task 2.3 — Cập nhật `VocabGroupManagerModal` & `VocabCsvImportDialog`
- **Goal:** Cho phép mở thẳng vào trạng thái Đổi tên / Xoá của một nhóm từ header thư mục mà không bị `Modal` cướp focus, và hỗ trợ `defaultGroupId` cho CSV import.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-group-manager-modal.tsx` (`VocabGroupManagerModalProps.initialAction`, focus effect)
  - `apps/web/src/components/vocab/vocab-csv-import-dialog.tsx` (`VocabCsvImportDialogProps` nhánh `create-decks`, `defaultGroupId`)
- **Steps:**
  1. Trong `VocabGroupManagerModal`: thêm `initialAction?: { type: "rename" | "delete"; groupId: string } | null`. Gộp trực tiếp vào `useEffect([open, initialAction, data.vocabGroups])` thay thế block `lines 37-49`, dùng `wasOpenRef` để chỉ reset state và tiêu thụ `initialAction` khi `!wasOpenRef.current && open` (cập nhật `wasOpenRef.current = open`). Khi `type === "rename"` và tìm thấy group, set `renamingGroupId` + `renameValue`, schedule 2 lượt `requestAnimationFrame` (có cleanup `cancelAnimationFrame`) để focus `renameInputRef.current` sau rAF của `Modal` (`apps/web/src/components/ui/modal.tsx:99-102`) và gọi `rowEl?.scrollIntoView?.({ block: "nearest" })`. Khi `type === "delete"` và tìm thấy group, set `deletingGroupId` và gọi `rowEl?.scrollIntoView?.({ block: "nearest" })` bên trong `requestAnimationFrame` (có cleanup `cancelAnimationFrame`) để DOM render xong panel xác nhận mới cuộn.
  2. Trong `VocabCsvImportDialog`: thêm `defaultGroupId?: string` ở nhánh `create-decks`; dùng `wasOpenRef` chỉ reset state & gán `selectedGroupId` ban đầu khi `!wasOpenRef.current && open` (không reset giữa chừng khi snapshot refetch).
- **Success criteria:** Test `VocabGroupManagerModal` mở ở chế độ `initialAction` focus đúng ô input và CSV import giữ nguyên file khi refetch.
- **Verify:** Covered by Task 2.4 (`pnpm --filter web test -- vocab`).

### Task 2.4 — Nâng cấp `VocabDeckList` sang collapsible folders + bulk move + quick create
- **Goal:** Render khối thư mục đóng/mở đồng nhất tại `/vocab` và `/classes/$classId`, hỗ trợ chọn nhiều bộ từ → chuyển thư mục hàng loạt và tạo nhanh bộ từ vào thư mục.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-list.tsx` (`DeckListRow`, `VocabDeckList`)
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
- **Steps:**
  1. Thêm tests cho folder sections, `"Thêm bộ từ"`, quick rename/delete, selection + tri-state + bulk move (>50 chunking + error handling) vào `apps/web/src/components/vocab/vocab-hub.test.tsx`.
  2. Chạy `pnpm --filter web test -- vocab-hub` xác nhận Red phase cho các test mới.
  3. Cập nhật `DeckListRow` trong `apps/web/src/components/vocab/vocab-deck-list.tsx` nhận `selected: boolean`, `onToggleSelect: (deckId: string) => void` và render `<input type="checkbox" data-testid={\`vocab-deck-select-${deck.id}\`} ... />` ở đầu hàng. Giữ nguyên tất cả `data-testid` cũ (`vocab-deck-row-*`, `vocab-deck-group-badge-*`, `vocab-deck-source-badge-*`, ...).
  4. Trong `VocabDeckList`:
     - Destructure `refresh` từ `useData()` (cùng `data`, `dispatch`).
     - Tính `folderSections = groupTeacherVocabDecks(filteredDecks, sortedGroups)` (trong đó `folder.key` là `group.id` cho nhóm đặt tên và `"ungrouped"` cho chưa phân nhóm).
     - State `collapsedFolders` mặc định rỗng (mọi thư mục mở sẵn), reset `collapsedFolders`, `selectedDeckIds` và đóng `bulkMoveOpen` khi `targetClassId` đổi; prune `selectedDeckIds` mỗi khi `filteredDecks` đổi, và tự đóng `bulkMoveOpen` nếu `selectedDeckIds.size === 0` (trừ lúc `bulkMoveSaving`).
     - Nút `vocab-folders-toggle-all` ("Thu gọn tất cả" / "Mở rộng tất cả") khi `folderSections.length >= 2`.
     - Mỗi folder header (`data-testid="vocab-folder-section-${folder.key}"`) có sibling checkbox tri-state (`vocab-folder-select-${folder.key}`), toggle button (`aria-expanded`, `aria-controls`, `vocab-folder-toggle-${folder.key}`) với icon + tên thư mục `truncate` + `{N} bộ từ · {M} từ`, nút **`"Thêm bộ từ"`** (`vocab-folder-add-deck-${folder.key}`, `aria-label="Thêm bộ từ vào ${folder.name}"` — tuyệt đối không chứa `"Tạo bộ từ"`), và nút `"Đổi tên"` (`vocab-folder-rename-${folder.groupId}`, `aria-label="Đổi tên nhóm ${folder.name}"`) / `"Xoá"` (`vocab-folder-delete-${folder.groupId}`, `aria-label="Xoá nhóm ${folder.name}"`) cho folder có `groupId != null` mở `VocabGroupManagerModal` với `initialAction` (reset `initialAction` về `null` ở `onClose`).
     - Pre-fill `newGroupId` khi bấm `"Tạo bộ từ"` trên toolbar hoặc `"Thêm bộ từ vào nhóm này"` ở empty state khi `effectiveGroupFilter !== "all" && effectiveGroupFilter !== "ungrouped"`, và truyền `defaultGroupId` tương ứng cho `VocabCsvImportDialog`.
     - Render thanh `vocab-bulk-action-bar` khi `selectedDeckIds.size > 0` + modal `vocab-bulk-move-modal` (chặn `onClose` khi `bulkMoveSaving === true`, tái dùng `VocabGroupSelectField` với `testIdPrefix="vocab-bulk-move-group"`, disable submit khi `bulkMoveSaving || areAllSelectedDecksInGroup(...)`, chia chunk 50 giống `VocabLibraryDialog`: gửi tuần tự với `{ skipRefresh: true }`, xoá `batch` đã `committed`/`refreshed` khỏi `selectedDeckIds` ngay sau mỗi chunk, nếu chunk sau fail hoặc `outcome-unknown` thì gọi `if (movedDecks > 0 || res.kind === "outcome-unknown") await refresh()` rồi giữ lại các ID còn lại kèm thông báo lỗi; sau khi chạy hết các lô thì kiểm tra `const refreshed = await refresh()` và báo warning nếu `!refreshed`).
     - Bảo đảm `flex-wrap min-w-0` + `truncate` chịu được 320px reflow.
- **Success criteria:** Toàn bộ test trong `apps/web/src/components/vocab/` pass 100%, không phá test cũ.
- **Verify:** `pnpm --filter web test -- vocab` and `pnpm --filter web check-types` exit 0.

## Refactor & Tests After
- Kiểm tra không còn callback/state dư thừa trong `VocabDeckList`.
- Chạy `pnpm --filter web test -- vocab && pnpm --filter web check-types && pnpm exec biome check apps/web/src/components/vocab apps/web/src/lib`.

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
