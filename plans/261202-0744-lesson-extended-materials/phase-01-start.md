---
phase: 1
title: "Phase 1: Backend Comments & Teacher SessionMaterialsModal (TDD)"
status: done
priority: P1
effort: "1.5h"
dependencies: []
---

# Phase 1: Backend Comments & Teacher SessionMaterialsModal (TDD)

## Goal
Cập nhật JSDoc ở schema/contracts/server (không đổi runtime/DB) và tái cấu trúc `SessionMaterialsModal` theo TDD để đổi tab `"Bài tập buổi học"` sang `"Tài liệu mở rộng"`, đồng thời tách `"Bài tập đã giao cho buổi này"` xuống section riêng bên dưới.

## Files to Create / Modify
- Modify: `packages/db/src/schema/material.ts`
- Modify: `packages/api/src/material-contracts.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/web/src/components/class-detail/session-materials-modal.test.tsx`
- Modify: `apps/web/src/components/class-detail/session-materials-modal.tsx`

## Tasks & Steps

### Task 1.1 — Cập nhật JSDoc schema, contracts và server route (comment-only)
- **Goal:** Ghi rõ `category = "homework"`, `homeworkCount`, `homeworkMaterials` ứng với `"Tài liệu mở rộng"` trong UI mà giữ nguyên tên field/enum cũ.
- **Target files and symbols:**
  - `packages/db/src/schema/material.ts` (`lessonMaterial.category`, dòng ~114)
  - `packages/api/src/material-contracts.ts` (`LESSON_MATERIAL_CATEGORIES`, dòng ~18)
  - `packages/api/src/contracts.ts` (`studentClassLessonSchema` dòng ~2837-2839, `studentSessionDetailResponseSchema` dòng ~2931-2933)
  - `apps/server/src/routes/student.ts` (route `GET /classes/:classId/sessions/:date` JSDoc, dòng ~1497-1499)
- **Steps:**
  1. Cập nhật JSDoc ở 4 file trên theo nội dung comment tiếng Việt đã thống nhất, tuyệt đối không đổi runtime code hay Zod schema.
- **Success criteria:** Chỉ các dòng comment được sửa; không có thay đổi hành vi runtime hay DB schema.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0.

### Task 1.2 — TDD Red Phase cho `SessionMaterialsModal`
- **Goal:** Viết/cập nhật test thất bại chứng minh hành vi mới của tab `"Tài liệu mở rộng"` và section `"Bài tập đã giao cho buổi này"`.
- **Target files and symbols:**
  - `apps/web/src/components/class-detail/session-materials-modal.test.tsx`
- **Steps:**
  1. Cập nhật test chuyển category/link (`lines ~740-877`) sang tab `"Tài liệu mở rộng"` (badge chỉ đếm `homeworkItems.length` = 1, không cộng `sessionAssignments`), nút `"Sang mở rộng"` (`aria-label` `"Chuyển Bài giảng mở bài sang tài liệu mở rộng"`), modal title `"Thêm liên kết tài liệu mở rộng"`, toast `"Đã chuyển sang mục Tài liệu mở rộng."` và `"Đã thêm liên kết tài liệu mở rộng vào buổi học."`.
  2. Kiểm tra `session-assigned-section` (`"Bài tập đã giao cho buổi này"`) và nút `"Giao bài từ ngân hàng đề"` hiển thị ngay ở tab `"Bài giảng"` lẫn tab `"Tài liệu mở rộng"`.
  3. Thêm test cho trạng thái rỗng (`session-extended-materials-empty`, `session-assigned-empty`), vai trò read-only `ta` (ẩn nút `"Giao bài từ ngân hàng đề"` nhưng vẫn hiện `sessionAssignments`), và lỗi `sessionQuery` (section bài tập vẫn hiển thị bình thường).
- **Success criteria:** Test chạy và fail đúng các assertion về nhãn/cấu trúc mới.
- **Verify:** `pnpm --filter web exec vitest run src/components/class-detail/session-materials-modal.test.tsx` exits non-zero with assertion failure (passing test is a failure).

### Task 1.3 — Cài đặt `SessionMaterialsModal`
- **Goal:** Hoàn thiện thay đổi UI/copy/a11y/reflow cho `SessionMaterialsModal` để pass toàn bộ test Phase 1.
- **Target files and symbols:**
  - `apps/web/src/components/class-detail/session-materials-modal.tsx` (`SessionMaterialsModal`)
- **Steps:**
  1. Import `FileText` từ `lucide-react`; thêm `const assignedHeadingId = useId();`; cập nhật JSDoc đầu component.
  2. Cập nhật 6 thông báo `toast.success` của `homeworkQueue`, `attach`, `switchCategory`, `createLink` sang `"tài liệu mở rộng"` / `"Tài liệu mở rộng"`.
  3. Đổi `homeworkTotal` thành `const extendedTotal = homeworkItems.length;`.
  4. Cập nhật modal title cho `pick`/`link` khi `activeTab === "homework"`, và placeholder input tiêu đề liên kết.
  5. Thêm `max-w-full flex-wrap` cho `role="tablist"` và `min-w-0` cho 2 tab button; đổi icon tab 2 sang `FileText`, nhãn sang `"Tài liệu mở rộng"`, badge đếm `{extendedTotal}` có `aria-hidden="true"`.
  6. Gỡ nút `"Giao bài từ ngân hàng đề"` khỏi action toolbar của tab 2; cập nhật helper text tab 2; đổi nút chuyển tab trên `MaterialItem` tab 1 sang `aria-label={`Chuyển ${item.title} sang tài liệu mở rộng`}`, `title="Chuyển sang Tài liệu mở rộng"`, visible span `"Sang mở rộng"`.
  7. Bọc phần `sessionQuery` (loading / error / tabpanel) trong `<div role="tabpanel">`, cập nhật empty state `session-extended-materials-empty`, và list `"Tài liệu mở rộng đã gắn"` (bỏ `sessionAssignments` và subheading `"Tài liệu & liên kết bài tập"` khỏi tab 2).
  8. Thêm `<section aria-labelledby={assignedHeadingId} data-testid="session-assigned-section" className="flex flex-col gap-2.5 border-t pt-4">` ngay sau `tabpanel` (bên trong `activeView === "list"`) khi `sessionAssignments.length > 0 || Boolean(onOpenAssignPrompt)`, kèm nút `{canWrite && onOpenAssignPrompt && (<Button ... disabled={busy} ...>Giao bài từ ngân hàng đề</Button>)}` và `data-testid="session-assigned-empty"` khi rỗng.
- **Success criteria:** Toàn bộ test trong `session-materials-modal.test.tsx` pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/class-detail/session-materials-modal.test.tsx` exits 0 and prints all tests passed.

## Verification
- `pnpm --filter @teacher-os/api test` exits 0
- `pnpm --filter web exec vitest run src/components/class-detail/session-materials-modal.test.tsx` exits 0

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
