---
title: "reading-listening-progress-tracker"
description: "Số hóa Progress Tracker Reading & Listening trực tiếp trên các lượt làm bài trong hệ thống (`quiz_attempt`), kèm sổ lỗi sai, bảng Paraphrase và theo dõi chuyên sâu của giáo viên."
status: pending
priority: P2
effort: "4d"
branch: develop
tags: [feature, student, web, server, database, ui, quiz]
blockedBy: []
blocks: []
created: 2026-12-13
---

# reading-listening-progress-tracker

## Overview

Số hóa toàn bộ quy trình theo dõi tiến độ và phân tích lỗi sai kỹ năng Reading & Listening từ mẫu `[VY NGÔ] PROGRESS TRACKER.xlsx` thành tính năng gắn liền với `quiz_attempt` trong Teacher OS. Học viên thiết lập mục tiêu `/40`, tự phân tích câu sai/bỏ qua ngay tại màn xem lại bài làm (`attempt/$attemptId/detail`) — gồm lý do sai gợi ý theo dạng câu hỏi, nguyên nhân gốc rễ và cặp Paraphrase (Reading) — đồng thời xem thống kê điểm yếu, nhật ký bài làm và bảng Paraphrase tại trang `/tracker` (hoạt động ngay trên PROD độc lập với cờ `VITE_STUDENT_PRACTICE_ENABLED`). Giáo viên theo dõi trạng thái chữa lỗi của từng bài và nhận xét trực tiếp lên từng lỗi sai ngay trong `/students/$studentId` (`tab=tracker`) và `/grading/$attemptId`, tự động gửi thông báo `in_app` cho học viên.

## Locked Scope & Non-Goals

- **Phạm vi đã chốt:** Chỉ theo dõi các lượt làm bài Reading & Listening đã nộp (`status = 'submitted'`) trong hệ thống (`mode = 'assignment'` bao gồm bài tập lớp + Self Study Plan, và `mode = 'practice'`), tự động loại trừ các bài luyện nói đuổi (`isShadowingQuiz`).
- **Giám sát của giáo viên:** Theo dõi trạng thái hoàn tất chữa lỗi theo bài (`no_mistakes | pending | partial | done`), xem bảng tổng hợp điểm yếu ở `/students/$studentId?tab=tracker` và ghi/sửa/xóa `teacherComment` trực tiếp trên từng lỗi sai (từ hồ sơ học viên lẫn `/grading/$attemptId`), phát thông báo `in_app`.
- **Non-Goals:** Không tạo luồng nhập bài làm ngoài hệ thống (sách giấy/web ngoài); không import ngược file `.xlsx`; không sửa cơ chế đếm ngược/overtime của `QuizTimerBadge`; không tự động đẩy cặp Paraphrase vào thẻ ôn từ vựng SRS; không mở rộng sang Writing/Speaking ở bản này.

## Extension Trace

Kiến trúc tách 2 biến thể dữ liệu có thực trong hệ thống: (1) bài luyện ngắn 10–14 câu thuộc Self Study Plan / bài lớp đơn lẻ và (2) bộ đề IELTS 40 câu (`assignment_test`). Công thức đánh giá mục tiêu chuẩn hóa theo tỉ lệ chính xác tương đối `(correctCount / totalCount) / (targetPer40 / 40)` giúp giữ nguyên một contract thống nhất (`evaluateTrackerGoalStatus`) cho mọi độ dài đề mà không cần cột quy đổi riêng; bảng `quiz_mistake_reflection` lưu dữ liệu phẳng độc lập theo `(attemptId, questionIndex)` nên có thể mở rộng thêm kỹ năng (ví dụ `grammar`) hoặc đẩy cặp Paraphrase sang Vocab SRS ở các đợt sau mà không phải migrate cấu trúc bảng. Khả năng chạy xuyên biến thể được kiểm chứng bằng unit test công thức mục tiêu ở Phase 1 và test lọc bài Study Pack / loại trừ shadowing ở Phase 2.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Schema, Migration & Shared Contracts](./phase-01-start.md) | Pending |
| 2 | [Backend APIs & Supervision Service](./phase-02-backend-apis.md) | Pending |
| 3 | [Shared Quiz Review Slot & Student In-Attempt Reflection](./phase-03-student-attempt-reflection.md) | Pending |
| 4 | [Student Progress Tracker Hub (/tracker)](./phase-04-student-tracker-hub.md) | Pending |
| 5 | [Teacher Supervision UI, E2E & Docs](./phase-05-teacher-supervision-and-e2e.md) | Pending |

## Success Criteria

- [ ] Hai bảng `student_tracker_goal` và `quiz_mistake_reflection` cùng migration Drizzle SQL sinh sạch và chạy pass trên D1/libsql.
- [ ] Học viên xem được danh sách bài Reading/Listening đã nộp tại `/tracker` (hiển thị cả trên PROD khi `VITE_STUDENT_PRACTICE_ENABLED=false`), đặt mục tiêu `/40` với 3 ngưỡng màu (`>=95%` xanh, `70–94%` vàng, `<70%` đỏ), lọc sổ lỗi sai và tra cứu Bảng Paraphrase Reading.
- [ ] Tại `attempt/$attemptId/detail`, học viên phân tích được câu sai/bỏ qua (lý do gợi ý theo dạng câu, nguyên nhân gốc rễ, cặp Paraphrase kèm gợi ý lấy nhanh từ `explanationRefs`) và xem được nhận xét của giáo viên.
- [ ] Giáo viên xem được tab `Tiến độ R/L` ở `/students/$studentId` và viết/sửa/xóa nhận xét trực tiếp cho từng câu sai ở cả tab học viên lẫn `/grading/$attemptId`, đồng thời kích hoạt thông báo `in_app`.
- [ ] Toàn bộ gates `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build` và spec E2E `apps/e2e/specs/progress-tracker.spec.ts` đạt 100% pass.

<!-- slug: reading-listening-progress-tracker -->
