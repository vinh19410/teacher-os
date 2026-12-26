---
title: "Phase 4: Student Portal Score UI"
status: completed
---

# Phase 4: Student Portal Score UI

## Goal
Hiển thị thống nhất phương thức chấm và điểm `XX/100` cho học viên lớp Giao tiếp trên trang kết quả, lịch sử, bảng bài tập và thẻ thống kê lớp, giữ nguyên IELTS.

## Files to Create / Modify
- Modify: `apps/student/src/components/quiz/attempt-grade-card.tsx` (kèm unit test)
- Modify: `apps/student/src/components/history/writing-review.tsx`, `writing-review.test.tsx`
- Modify: `apps/student/src/lib/assignment-status.ts`, `apps/student/test/assignment-status.test.ts`
- Modify: `apps/student/src/components/class/class-assignments-tab.tsx`, `class-assignments-tab.test.tsx`
- Modify: `apps/student/src/components/class/class-detail-view.tsx`, `class-detail-view.test.tsx`

## Tasks
1. Cập nhật `AttemptGradeCard` và `WritingReview` nhận diện `gradeScaleOf(grade)`: hiển thị phương thức `"Giao tiếp · Thang điểm 100"`, `"Điểm tổng"`, `XX/100`, nhãn và điểm tiêu chí thang 100.
2. Cập nhật `deriveAssignmentStatus` hiển thị `"Điểm: XX/100"` khi `gradeScale === "communication_100"`, giữ ẩn Band cho bài cũ trong lớp Giao tiếp.
3. Cập nhật `ClassAssignmentsTab` hiển thị pill `XX/100` và chi tiết 4 tiêu chí thang 100 cho cả Speaking và Writing.
4. Cập nhật `ClassDetailView` hiển thị 4 RingStat cân đối với vòng `"Điểm trung bình"` (`XX/100`) cho lớp Giao tiếp (tuyệt đối không hiện `"Band trung bình"`).

## Verify
- `pnpm --filter student test` exits 0
