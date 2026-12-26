---
title: "Phase 3: Teacher Web Grading UI"
status: completed
---

# Phase 3: Teacher Web Grading UI

## Goal
Hiển thị riêng phương thức chấm và thang điểm 100 + Rubric FOU&FT cho lớp Giao tiếp trên toàn bộ UI giáo viên, giữ nguyên IELTS Band 0–9.

## Files to Create / Modify
- Create: `apps/web/src/components/grading/communication-score-input.tsx`, `communication-score-input.test.tsx`
- Create: `apps/web/src/components/grading/communication-rubric-modal.tsx`, `communication-rubric-modal.test.tsx`
- Modify: `apps/web/src/components/grading/grade-form.tsx`, `grade-form.test.tsx`
- Modify: `apps/web/src/components/grading/publish-grade-confirm-modal.tsx`, `publish-grade-confirm-modal.test.tsx`
- Modify: `apps/web/src/components/grading/ai-draft-panel.tsx`, `ai-draft-panel.test.tsx`
- Modify: `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- Modify: `apps/web/src/routes/_auth/grading/index.tsx`, `index.test.tsx`
- Modify: `apps/web/src/components/classes/class-assignments-tab.tsx`, `class-assignments-tab.test.tsx`
- Modify: `apps/web/src/lib/repos/student-assignments.ts`, `student-assignments.test.ts`
- Modify: `apps/web/src/routes/_auth/students/$studentId.tsx`, `$studentId.test.tsx`

## Tasks
1. Tạo `CommunicationScoreInput` (slider bước 5/1, input số nguyên 0–100, nút chọn nhanh 0/20/40/60/80/100, mô tả Rubric sống) và `CommunicationRubricModal`.
2. Cập nhật `GradeForm`, `PublishGradeConfirmModal`, `AiDraftPanel`, `/grading/$attemptId` theo `gradingScale`, kèm bảo vệ khi bài cũ từng chấm lệch thang (`legacyScaleGrade`).
3. Cập nhật `/grading` thêm bộ lọc `Phương thức` (`Tất cả / IELTS / Giao tiếp`), nhãn chương trình ở cột Nguồn/Lớp và trạng thái `Đã chấm · XX/100`.
4. Cập nhật tab Bài tập lớp và trang chi tiết học viên hiển thị `XX/100` khi `gradeScale === "communication_100"`.

## Verify
- `pnpm --filter web test` exits 0
