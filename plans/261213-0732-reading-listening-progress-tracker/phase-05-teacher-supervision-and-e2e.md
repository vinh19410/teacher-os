---
phase: 5
title: "Phase 5: Teacher Supervision UI, E2E & Docs"
status: todo
priority: P2
effort: "0.75d"
dependencies: [2, 3, 4]
---

# Phase 5: Teacher Supervision UI, E2E & Docs

## Goal

Đưa góc nhìn giám sát chuyên sâu sang cổng giáo viên tại `/students/$studentId` (`tab=tracker`) và `/grading/$attemptId` (`AutoSubmissionView`) — cho phép giáo viên xem tổng hợp điểm yếu, chỉnh mục tiêu nếu cần, xem phân tích lỗi của học viên và viết/sửa/xóa nhận xét trực tiếp lên từng câu sai — đồng thời hoàn thiện kiểm thử E2E end-to-end và cập nhật tài liệu điều hướng.

## Key Invariants & Pitfalls

- **Giới hạn quyền theo vai trò:** Kiểm tra `canPublishGrade(data.viewer?.role)` ở UI lẫn server trước khi mở form lưu/xóa nhận xét giáo viên hoặc đặt mục tiêu.
- **Không làm hỏng luồng `/grading/$attemptId` cho Writing/Speaking/Shadowing:** Chỉ tải và hiển thị `TeacherMistakeReviewBox` + banner chữa lỗi khi `submission.kind === "auto"`, `(skill === "reading" || skill === "listening")`, và `!isShadowing`.
- **Quy ước E2E cục bộ (`AGENTS.md`):** Chỉ chạy file spec lẻ `apps/e2e/specs/progress-tracker.spec.ts` với port override (`8100..8105`), tuyệt đối không chạy full E2E suite ở local.
- **Không trùng lặp UI vô ích:** Tái sử dụng biểu đồ/card trình bày điểm yếu và màu mục tiêu từ contract chung `progress-tracker-contracts.ts` để số liệu giữa Teacher app và Student app khớp 100%.

## Files to Create / Modify

- Create: `apps/web/src/lib/repos/progress-tracker.ts`
- Create: `apps/web/src/components/students/student-tracker-tab.tsx`
- Create: `apps/web/src/components/students/student-tracker-tab.test.tsx`
- Create: `apps/web/src/components/grading/teacher-mistake-review-box.tsx`
- Create: `apps/web/src/components/grading/teacher-mistake-review-box.test.tsx`
- Create: `apps/e2e/specs/progress-tracker.spec.ts`
- Modify: `apps/web/src/routes/_auth/students/$studentId.tsx`
- Modify: `apps/web/src/routes/_auth/students/$studentId.test.tsx`
- Modify: `apps/web/src/components/grading/auto-submission-view.tsx`
- Modify: `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- Modify: `docs/codebase-summary.md`

## Requirements

- [ ] Tạo `apps/web/src/lib/repos/progress-tracker.ts` kết nối các endpoint `/api/progress-tracker/*` với React Query cache invalidation.
- [ ] Thêm tab `"Tiến độ R/L"` (`tab === "tracker"`) vào `apps/web/src/routes/_auth/students/$studentId.tsx`, hiển thị tổng quan mục tiêu, biểu đồ điểm yếu, bảng bài làm kèm trạng thái chữa lỗi, danh sách lỗi sai có thể mở xem/viết nhận xét trực tiếp và bảng Paraphrase Reading.
- [ ] Tích hợp `TeacherMistakeReviewBox` qua slot `reviewFooter` trong `AutoSubmissionView` (`/grading/$attemptId`) kèm thanh tiến độ chữa lỗi và bộ lọc `"Chỉ xem câu sai"`.
- [ ] Viết `apps/e2e/specs/progress-tracker.spec.ts` kiểm chứng luồng khép kín: giáo viên giao bài Reading -> học viên nộp bài có câu sai -> phân tích lỗi + lưu Paraphrase tại `attempt/$attemptId/detail` -> kiểm tra thống kê tại `/tracker` (hoạt động cả khi `VITE_STUDENT_PRACTICE_ENABLED` mặc định) -> giáo viên vào `/students/$studentId?tab=tracker` và `/grading/$attemptId` xem & gửi nhận xét -> học viên nhận thông báo `in_app` và thấy nhận xét trên bài làm.
- [ ] Cập nhật `docs/codebase-summary.md` trỏ đúng vào các file đầu mối mới của Progress Tracker.

## Tasks & Steps

1. **Repo & Component Giáo viên (`apps/web`):**
   - Tạo `apps/web/src/lib/repos/progress-tracker.ts` (`useStudentTrackerOverview`, `useStudentTrackerMistakes`, `useStudentTrackerParaphrases`, `useTeacherAttemptReflections`, `useSetStudentTrackerGoals`, `useSaveTeacherMistakeComment`).
   - Tạo `teacher-mistake-review-box.tsx`: hiển thị phần học viên đã phân tích (`Lý do sai`, `Nguyên nhân gốc rễ`, `Paraphrase`) hoặc trạng thái `"Học viên chưa phân tích câu này"`, kèm form cho giáo viên viết/cập nhật/xóa nhận xét (disable hoặc ẩn nút ghi nếu thiếu `canPublishGrade`).
   - Tạo `student-tracker-tab.tsx`: chia 2 kỹ năng Reading | Listening, tổng quan mục tiêu (có nút sửa mục tiêu giúp học viên), top dạng câu & lý do sai, bảng bài làm (click mở `/grading/$attemptId?from=student`), danh sách lỗi sai cho phép nhận xét nhanh ngay tại tab và danh sách Paraphrase.
2. **Tích hợp vào trang Học viên & trang Chấm bài:**
   - Sửa `$studentId.tsx`: thêm `"tracker"` vào `StudentDetailTab`, `validateStudentDetailSearch`, `Tabs` và render `<StudentTrackerTab studentId={student.id} />`. Cập nhật `$studentId.test.tsx`.
   - Sửa `auto-submission-view.tsx` và `grading/$attemptId.tsx`: với Reading/Listening non-shadowing, fetch `useTeacherAttemptReflections`, gắn `<TeacherMistakeReviewBox />` vào `reviewFooter` của từng câu sai/bỏ qua, thêm thanh tiến độ chữa lỗi + toggle lọc câu sai.
3. **E2E Spec & Visual Verification (`apps/e2e/specs/progress-tracker.spec.ts`):**
   - Chạy kịch bản end-to-end qua API/UI thật trên port E2E `8100..8105`.
   - Kiểm tra hiển thị responsive tại 3 viewport (`1440×900`, `768×1024`, `375×812`), dark mode và keyboard navigation theo `REVIEW.md`.
4. **Cập nhật tài liệu (`docs/codebase-summary.md`) & chạy toàn bộ gate:**
   - Thêm dòng dẫn hướng ngắn gọn cho Progress Tracker vào mục `Main entry points` / `Where to look first` trong `docs/codebase-summary.md`.
   - Chạy đầy đủ các lệnh kiểm chứng trước khi bàn giao.

## Verification

- `pnpm --filter web test`
- `pnpm --filter lms test`
- `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/progress-tracker.spec.ts`
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm test`
- `pnpm build`
