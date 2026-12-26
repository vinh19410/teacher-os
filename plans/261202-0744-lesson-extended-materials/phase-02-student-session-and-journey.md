---
phase: 2
title: "Phase 2: Student SessionDetailView & ClassLessonList (TDD)"
status: done
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Student SessionDetailView & ClassLessonList (TDD)

## Goal
Tách hiển thị phía học viên thành 3 phần độc lập (`Bài giảng`, `Tài liệu mở rộng`, `Bài tập được giao`) ở cả trang chi tiết buổi học (`SessionDetailView`) và danh sách hành trình học (`ClassLessonList`) theo đúng TDD.

## Files to Create / Modify
- Modify: `apps/student/src/components/class/session-detail-view.test.tsx`
- Modify: `apps/student/src/components/class/class-lesson-list.test.tsx`
- Modify: `apps/student/src/components/class/session-detail-view.tsx`
- Modify: `apps/student/src/components/class/class-lesson-list.tsx`

## Tasks & Steps

### Task 2.1 — TDD Red Phase cho `SessionDetailView` và `ClassLessonList`
- **Goal:** Viết/cập nhật test thất bại cho 3 section độc lập và 3 pill đếm tách biệt.
- **Target files and symbols:**
  - `apps/student/src/components/class/session-detail-view.test.tsx`
  - `apps/student/src/components/class/class-lesson-list.test.tsx`
- **Steps:**
  1. Trong `session-detail-view.test.tsx`: cập nhật test render chính để kiểm tra đúng thứ tự 3 section (`session-lectures-section`, `session-extended-materials-section`, `session-assignments-section`), kiểm tra tách biệt nội dung giữa section 2 và section 3, kiểm tra `aria-hidden="true"` trên 3 badge đếm; cập nhật test empty state (`session-lectures-empty`, `session-extended-materials-empty`, `session-assignments-empty` dạng dashed thay cho `OverviewEmptyState`); thêm test trạng thái lệch (có tài liệu mở rộng nhưng chưa giao bài tập, và ngược lại).
  2. Trong `class-lesson-list.test.tsx`: cập nhật assertion ở 2 test đếm pill (`2 bài giảng`, `1 tài liệu mở rộng`, `2 bài tập` thay vì `3 bài tập`; `1 bài giảng`, `1 tài liệu mở rộng`, `2 bài tập`), thêm test buổi chỉ có tài liệu mở rộng (`lectureCount: 0, homeworkCount: 2, assignmentCount: 0`) hiển thị `"2 tài liệu mở rộng"` và không hiển thị `"bài tập"`.
- **Success criteria:** Test chạy và fail đúng các assertion mới.
- **Verify:** `pnpm --filter student exec vitest run src/components/class/session-detail-view.test.tsx src/components/class/class-lesson-list.test.tsx` exits non-zero with assertion failure (passing test is a failure).

### Task 2.2 — Cài đặt `SessionDetailView`
- **Goal:** Tách `SessionDetailView` thành 3 `<section>` luôn hiển thị theo thứ tự `Bài giảng` → `Tài liệu mở rộng` → `Bài tập được giao`.
- **Target files and symbols:**
  - `apps/student/src/components/class/session-detail-view.tsx` (`SessionDetailView`)
- **Steps:**
  1. Import `FileText` từ `lucide-react`; xóa `totalHomework`.
  2. Cập nhật text banner lớp tạm dừng và buổi đã hủy cho khớp 3 phần nội dung.
  3. Thêm `aria-hidden="true"` vào badge đếm của `session-lectures-section`.
  4. Thay `session-homework-section` bằng 2 section độc lập:
     - `session-extended-materials-section` (`id="session-extended-materials-heading"`, icon `FileText`, tiêu đề `"Tài liệu mở rộng"`, badge `{homeworkMaterials.length}` có `aria-hidden="true"`, empty state `data-testid="session-extended-materials-empty"`, list `aria-label="Danh sách tài liệu mở rộng"`, `testId="session-extended-material-item"`).
     - `session-assignments-section` (`id="session-assignments-heading"`, icon `ClipboardList`, tiêu đề `"Bài tập được giao"`, badge `{assignments.length}` có `aria-hidden="true"`, empty state `data-testid="session-assignments-empty"` khi `assignments.length === 0`, hoặc `<ClassAssignmentTable ... />` khi `assignments.length > 0`).
- **Success criteria:** `session-detail-view.test.tsx` pass hoàn toàn.
- **Verify:** `pnpm --filter student exec vitest run src/components/class/session-detail-view.test.tsx` exits 0.

### Task 2.3 — Cài đặt `ClassLessonList` & chạy full unit/lint/typecheck gates
- **Goal:** Tách 3 pill đếm và cập nhật mô tả chi tiết trong `ClassLessonList`, rồi kiểm tra toàn bộ unit test + check + check-types.
- **Target files and symbols:**
  - `apps/student/src/components/class/class-lesson-list.tsx` (`LessonDetailPanel`, `LessonRow`)
- **Steps:**
  1. Import `FileText` từ `lucide-react`.
  2. Cập nhật dòng mô tả trong `LessonDetailPanel` (`~712`): `"Xem đầy đủ bài giảng và tài liệu mở rộng trên trang chi tiết buổi học."` và nhãn mục bài tập (`~731`): `"Bài tập được giao"`.
  3. Trong `LessonRow`: đổi `homeworkFileCount` thành `extendedMaterialCount`, xóa `homeworkTotal`, giữ `showSessionMaterialsBlock` dùng `lectureCount > 0 || extendedMaterialCount > 0 || ...`.
  4. Render 3 pill tách biệt với icon riêng (`BookOpen` cho `X bài giảng`, `FileText` cho `Y tài liệu mở rộng`, `ClipboardList` cho `Z bài tập`).
- **Success criteria:** Toàn bộ unit tests `web`, `student`, `@teacher-os/api`, `pnpm check`, `pnpm check-types` đều xanh.
- **Verify:** `pnpm --filter student exec vitest run src/components/class/class-lesson-list.test.tsx && pnpm --filter web test && pnpm --filter student test && pnpm check && pnpm check-types` exits 0.

## Verification
- `pnpm --filter student test` exits 0
- `pnpm --filter web test` exits 0
- `pnpm check` exits 0
- `pnpm check-types` exits 0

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
