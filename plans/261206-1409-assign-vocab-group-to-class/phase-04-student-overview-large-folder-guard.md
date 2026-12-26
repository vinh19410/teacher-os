---
phase: 4
title: "Phase 4: Student Overview Large-Folder Preview Guard"
status: completed
priority: P1
effort: "45m"
dependencies: [1]
---

# Phase 4: Student Overview Large-Folder Preview Guard

## Goal
Bảo vệ trang Tổng quan từ vựng học viên (`/practice/vocabulary`) khỏi render 120–130 card dàn trải khi giáo viên gán cả khóa thư viện/nhóm lớn, bằng cách giới hạn hiển thị tối đa `FOLDER_OVERVIEW_PREVIEW_LIMIT = 8` card trong mỗi folder khi không có bộ lọc đang bật kèm liên kết `"Xem tất cả N bộ từ"` sang `/practice/vocabulary/groups/$groupId`.

## Files to Create / Modify
- Modify: `apps/student/src/routes/_auth/practice/vocabulary/index.tsx`
- Modify: `apps/student/src/components/vocab/vocab-overview-page.test.tsx`

## Tasks & Steps

### Task 4.1 — Thêm `FOLDER_OVERVIEW_PREVIEW_LIMIT = 8` và footer xem tất cả (TDD Red → Green)
- **Goal:** Giữ trải nghiệm 1-click học ngay trên các bộ từ ưu tiên đầu nhóm, đồng thời giữ chiều dài trang gọn gàng và kéo traffic về trang chi tiết nhóm khi nhóm có >8 bộ từ.
- **Target files and symbols:**
  - `apps/student/src/components/vocab/vocab-overview-page.test.tsx`
  - `apps/student/src/routes/_auth/practice/vocabulary/index.tsx` (`FOLDER_OVERVIEW_PREVIEW_LIMIT`, `VocabOverviewContent`)
- **Steps:**
  1. Trong `apps/student/src/components/vocab/vocab-overview-page.test.tsx`, thêm 2 test cases (Red phase):
     - Khi học viên chỉ có 1 nhóm duy nhất (VD khóa `IELTS CƠ BẢN` được giáo viên gán), thanh chip lọc `vocab-folder-filter` ẩn đi nhưng vẫn render `vocab-student-folder-group:<id>` kèm nút `"Xem chi tiết"`.
     - Khi 1 nhóm có 120 bộ từ và không bật lọc (`!hasActiveFilter`), `vocab-student-folder-group:<id>` chỉ render 8 `VocabDeckCard` và hiển thị footer `vocab-student-folder-more-group:<id>` có link `/practice/vocabulary/groups/<id>` với text `"Xem tất cả 120 bộ từ"`; khi gõ tìm kiếm/bật lọc thì hiển thị đầy đủ kết quả khớp; bảo toàn đúng 1 `[aria-live="polite"]`.
  2. Chạy `pnpm --filter student test -- src/components/vocab/vocab-overview-page.test.tsx` xác nhận Red phase.
  3. Trong `apps/student/src/routes/_auth/practice/vocabulary/index.tsx`:
     - Export `export const FOLDER_OVERVIEW_PREVIEW_LIMIT = 8;`.
     - Thêm state `expandedFolderKeys: Record<string, boolean>` (reset về `{}` khi các filter đổi trong `useEffect`).
     - Trong vòng `visibleFoldersInfo.folders.map((folder) => ...)` bên trong nhánh `{isExpanded ? (...) : null}`: tính `shouldTruncate = !hasActiveFilter && folder.decks.length > FOLDER_OVERVIEW_PREVIEW_LIMIT && !expandedFolderKeys[folder.key]` và `displayedDecks`; nếu `shouldTruncate` thì render footer bar `data-testid={`vocab-student-folder-more-${folder.key}`}` với link tới `/practice/vocabulary/groups/$groupId` (`folder.groupId`), `/practice/vocabulary/courses/$courseId` (`folder.courseId`), hoặc nút mở rộng inline (`setExpandedFolderKeys((prev) => ({ ...prev, [folder.key]: true }))`) cho mọi folder thiếu cả `groupId` lẫn `courseId` (gồm `ungrouped` và `library:default`). Đặt footer này bên trong `{isExpanded ? (...) : null}` để khi thu gọn folder không bị lộ footer.
- **Success criteria:** Toàn bộ student vocab tests pass, giữ đúng 1 `[aria-live="polite"]`.
- **Verify:** `pnpm --filter student test -- src/components/vocab/vocab-overview-page.test.tsx src/components/vocab/vocab-overview-helpers.test.ts src/components/vocab/vocab-group-detail-view.test.tsx` exits 0 and prints all tests passed.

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
