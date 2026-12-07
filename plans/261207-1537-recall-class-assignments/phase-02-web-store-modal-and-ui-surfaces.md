---
phase: 2
title: "Web Store, Shared Modal & 3 UI Surfaces"
status: completed
---

# Phase 2: Web Store, Shared Modal & 3 UI Surfaces

## Context

Kết nối action `recall-class-assignment` qua `DataProvider` command bus, tạo modal xác nhận dùng chung `RecallClassAssignmentModal`, và gắn nút `"Thu hồi"` vào 3 bề mặt giáo viên: `ClassAssignmentsTab`, `SessionMaterialsModal`, và `PromptPreviewPanel` (tab Lịch sử giao).

## Files Modified

- Tests (TDD):
  - `apps/web/src/components/assignments/recall-class-assignment-modal.test.tsx`
  - `apps/web/src/components/classes/class-assignments-tab.test.tsx`
  - `apps/web/src/components/class-detail/session-materials-modal.test.tsx`
  - `apps/web/src/routes/_auth/assignments/index-drawer.test.tsx`
  - `apps/web/src/lib/repos/kernel.test.ts`
  - `apps/web/src/lib/repos/class-assignments.test.ts`
- Implementation:
  - `apps/web/src/lib/mock-data.ts`
  - `apps/web/src/lib/repos/class-assignments.ts`
  - `apps/web/src/lib/data-actions.ts`
  - `apps/web/src/lib/repos/kernel.ts`
  - `apps/web/src/lib/use-kernel-form-submit.ts`
  - `apps/web/src/components/assignments/recall-class-assignment-modal.tsx`
  - `apps/web/src/components/classes/class-assignments-tab.tsx`
  - `apps/web/src/components/class-detail/session-materials-modal.tsx`
  - `apps/web/src/components/class-detail/class-sessions-section.tsx`
  - `apps/web/src/components/assignments/prompt-preview-panel.tsx`
  - `apps/web/src/routes/_auth/assignments/index.tsx`

## Steps

1. **Web Data Layer (`mock-data.ts`, `class-assignments.ts`, `data-actions.ts`, `kernel.ts`, `use-kernel-form-submit.ts`):**
   - Thêm `inProgressCount?: number` vào `ClassAssignment` và spread có điều kiện trong `mapClassAssignments` (`...(typeof row.inProgressCount === "number" ? { inProgressCount: row.inProgressCount } : {})`) để giữ nguyên `.toEqual` của test cũ.
   - Thêm `{ type: "recall-class-assignment"; classId: string; assignmentId: string }` vào `KernelAction`, map `DELETE /api/classes/:id/assignments/:assignmentId` trong `kernelCommand`, và parse `deletedDraftCount?: number` trong `KernelWriteEnvelope` / `KernelCommandPayload`.
   - Bổ sung mapping lỗi `CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS` (`409`) và `CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND` (`404`) + auto-`refresh()` trong `useKernelFormSubmit`.

2. **Modal Dùng Chung (`apps/web/src/components/assignments/recall-class-assignment-modal.tsx`):**
   - Dùng `Modal`, `Button`, `useKernelFormSubmit`, `KernelSubmitNotice`.
   - Gọi `submit.reset()` và xoá `terminalBlocked` mỗi khi `open` chuyển sang `true` hoặc `assignment?.id` đổi (bề mặt cha giữ `assignment` snapshot trong state, không tra `.find()` theo store để không bị unmount sớm khi `refresh()` chạy sau `404`).
   - Hiển thị thông tin lượt giao (`title`, `className`, `sessionDate`, `due`/`dueAt`, số học viên `0/N đã nộp`, hỗ trợ cả `0/0`), banner amber khi `inProgressCount > 0`, giải thích thu hồi âm thầm và giữ nguyên đề gốc.
   - Chặn đóng modal khi đang saving; khi gặp `404` hoặc `409 ASSIGNMENT_HAS_SUBMISSIONS` thì hiển thị lỗi, tự `refresh()` và ẩn nút `"Thu hồi bài tập"` (đổi nút huỷ thành `"Đóng"`).

3. **3 Bề Mặt UI:**
   - **`ClassAssignmentsTab`:** Tách `canRecall = data.viewer?.role === undefined || canPublishGrade(data.viewer.role)` độc lập với `classGroup.status` (lớp `paused` vẫn thu hồi được). Giữ `<button aria-expanded>` là con trực tiếp với `flex-col` (`#1196`), đặt nút `"Thu hồi"` hiển thị rõ ở mọi viewport (không `position: absolute`, không `opacity-0`) trong flex row không đè lớp; accessible name chỉ là `"Thu hồi"` với `aria-describedby` trỏ vào title + meta để không đụng regex test `getByRole("button", { name: /<title>/ })`.
   - **`SessionMaterialsModal` + `ClassSessionsSection`:** Thêm optional prop `className?: string` (truyền `className={cls.name}` ở `ClassSessionsSection`), đổi `doneCount` sang `isSubmissionTargetSubmitted(t)`, hiển thị nút `"Thu hồi"` bên cạnh badge `"Làm trên hệ thống"` khi `canWrite && doneCount === 0`, mount `RecallClassAssignmentModal` khi `recallingAssignment !== null`, không thêm `aria-live="polite"`, và trả focus về modal tài liệu khi `onRecalled` chạy.
   - **`PromptPreviewPanel` + `assignments/index.tsx`:** Thêm optional prop `onRecallAssignment?`, hiển thị tag buổi học (nếu có) và nút `"Thu hồi"` trên item ở tab `Lịch sử giao` khi `canManage && item.submittedCount === 0`, nối callback mở `RecallClassAssignmentModal` ở `assignments/index.tsx` và xử lý trả focus (`tabHistoryRef` nếu prompt còn trong list, hoặc row kế tiếp / `searchInputRef` nếu prompt rời khỏi filter `status="used"`).

4. **TDD Unit Tests (`apps/web`):**
   - Bổ sung `dispatch` & `refresh` vào `useData()` mock của `class-assignments-tab.test.tsx`.
   - Viết đầy đủ unit test cho modal, 3 bề mặt (kể cả phân quyền `ta`, submitted hiding, `paused` class vẫn thu hồi được, `inProgressCount` warning, error 409/404, reconcile, Escape & trả focus trên nested modal/drawer), và mapper/command bus.

## Validation & Rollback

- Validation: `pnpm --filter web test`.
- Rollback: `git checkout -- apps/web/` và xoá các file mới thêm.
