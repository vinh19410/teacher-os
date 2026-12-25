---
phase: 1
title: "Phase 1: Schema, Migration & Shared Contracts"
status: todo
priority: P2
effort: "0.5d"
dependencies: []
---

# Phase 1: Schema, Migration & Shared Contracts

## Goal

Định nghĩa lớp dữ liệu bền vững cho mục tiêu cá nhân và sổ phân tích lỗi sai Reading/Listening (`student_tracker_goal`, `quiz_mistake_reflection`), bộ danh mục lý do sai chuẩn hóa theo dạng câu hỏi, công thức đánh giá mục tiêu và sự kiện thông báo `mistake_feedback`.

## Key Invariants & Pitfalls

- **Tách `student_tracker_goal` khỏi bảng `student`:** Không sửa cột trên `student` để tránh ảnh hưởng payload snapshot/onboarding và hàng loạt test harness hiện tại của `student`.
- **Phân tách quyền sở hữu trên `quiz_mistake_reflection`:** Giáo viên có thể nhận xét lên câu sai kể cả khi học viên chưa tự phân tích. Do đó `studentUpdatedAt` (nullable) đại diện cho lần ghi gần nhất của học viên, tách hẳn khỏi `teacherComment*`; helper `isStudentReflected` chỉ tính `reasonCode.trim() !== "" || rootCause.trim() !== ""` để không đếm nhầm nhận xét của giáo viên thành "học viên đã chữa lỗi".
- **Tránh lỗi ép kiểu Excel:** Mọi `studentAnswer` / `correctAnswer` và `paraphrase*` lưu kiểu `text` thuần, giữ nguyên `TRUE`/`FALSE`/`NOT GIVEN` hay phân số/số thập phân.
- **Công thức mục tiêu chuẩn hóa:** Tính tỉ lệ chính xác tương đối `(correctCount / totalCount) / (targetPer40 / 40)` với 3 dải khít nhau (`green >= 0.95`, `yellow >= 0.70`, `red < 0.70`), giải quyết dứt điểm khe hở `90–95%` và áp dụng đồng nhất cho cả bài 13 câu lẫn Full Test 40 câu.

## Files to Create / Modify

- Create: `packages/db/src/schema/progress-tracker.ts`
- Create: `packages/db/drizzle/0128_*.sql` (sinh tự động bằng `pnpm run db:generate`)
- Create: `packages/api/src/progress-tracker-contracts.ts`
- Create: `packages/api/src/progress-tracker-contracts.test.ts`
- Modify: `packages/db/src/schema/index.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `apps/server/src/lib/notifications/templates.ts`

## Requirements

- [ ] Định nghĩa 2 bảng `student_tracker_goal` và `quiz_mistake_reflection` kèm `CHECK` và index tối ưu cho truy vấn org/student/attempt.
- [ ] Sinh migration SQL mới trong `packages/db/drizzle/` qua `pnpm run db:generate`.
- [ ] Xây dựng `packages/api/src/progress-tracker-contracts.ts` với đầy đủ Zod schema, danh mục 11 lý do Reading + 23 lý do Listening, hàm `recommendedMistakeReasons`, `evaluateTrackerGoalStatus`, `isStudentReflected`, và `deriveAttemptReviewStatus`.
- [ ] Bổ sung `mistake_feedback` vào `NOTIFICATION_EVENT_TYPES` / `NOTIFICATION_EVENT_GROUP_BY_TYPE` trong `packages/api/src/contracts.ts` và thêm builder `mistakeFeedbackEvent` (`channels: "in_app"`) trong `apps/server/src/lib/notifications/templates.ts`.

## Tasks & Steps

1. **Thiết kế schema Drizzle (`packages/db/src/schema/progress-tracker.ts`):**
   - `studentTrackerGoal` (`student_tracker_goal`):
     - `studentId` (`text("student_id").primaryKey().references(() => student.id, { onDelete: "cascade" })`)
     - `orgId` (`text("org_id").notNull().references(() => organization.id, { onDelete: "cascade" })`)
     - `readingTarget` (`integer("reading_target")`) + `listeningTarget` (`integer("listening_target")`), đều có `check` cho phép `NULL` hoặc `1..40`.
     - `updatedAt` (`integer("updated_at", { mode: "timestamp_ms" }).notNull()`)
     - Index `student_tracker_goal_org_idx` trên `orgId`.
   - `quizMistakeReflection` (`quiz_mistake_reflection`):
     - `id` PK, `orgId` FK -> `organization.id`, `attemptId` FK -> `quizAttempt.id`, `studentId` FK -> `student.id` (tất cả `onDelete: "cascade"`).
     - `skill` (`'reading' | 'listening'` kèm `check`), `questionIndex` (`>= 0`), `questionNumber` (`>= 1`), `questionType` (canonical string snapshot), `studentAnswer`, `correctAnswer`.
     - Trường của học viên: `reasonCode`, `rootCause`, `paraphraseQuestion`, `paraphrasePassage`, `studentUpdatedAt` (nullable `timestamp_ms`).
     - Trường của giáo viên: `teacherComment` (default `""`), `teacherCommentedBy` (nullable `text`, không FK cứng như `library_test.createdBy`), `teacherCommentedAt` (nullable `timestamp_ms`).
     - `createdAt`, `updatedAt` (`timestamp_ms`).
     - Ràng buộc & index: `uniqueIndex("quiz_mistake_reflection_attempt_q_uq").on(table.attemptId, table.questionIndex)`, `index("quiz_mistake_reflection_org_student_skill_idx").on(table.orgId, table.studentId, table.skill, table.updatedAt)`, `index("quiz_mistake_reflection_org_attempt_idx").on(table.orgId, table.attemptId)`.
2. **Export schema & sinh migration:**
   - Thêm `export * from "./progress-tracker";` vào `packages/db/src/schema/index.ts`.
   - Chạy `pnpm run db:generate` và kiểm tra file SQL mới sinh trong `packages/db/drizzle/`.
3. **Contracts & pure helpers (`packages/api/src/progress-tracker-contracts.ts`):**
   - Định nghĩa `TRACKER_SKILLS = ["reading", "listening"] as const`, `TRACKER_PAGE_SIZE = 20`, giới hạn độ dài `ROOT_CAUSE_MAX = 1500`, `PARAPHRASE_MAX = 500`, `TEACHER_COMMENT_MAX = 1500`.
   - Định nghĩa `READING_MISTAKE_REASONS` (11 mã) và `LISTENING_MISTAKE_REASONS` (23 mã) kèm nhãn tiếng Việt chuẩn từ file Excel mẫu.
   - Viết `recommendedMistakeReasons(skill, canonicalQuestionType)` trả về `{ recommended, others }` (5 lý do sát nhất cho từng dạng bài như `tfng`/`ynng`, `headings`/`info`/`features`/`sentend`, `summary`, `mcq`/`mcq_many`, `form`, `notes`, `tablecomp`, `flow`, `map`/`diagram`, `sent`, `shortans`).
   - Viết `evaluateTrackerGoalStatus`, `isStudentReflected`, `deriveAttemptReviewStatus`, và các Zod schemas (`trackerGoalUpdateSchema`, `studentMistakeReflectionUpsertSchema`, `teacherMistakeCommentUpsertSchema`, `attemptReflectionItemSchema`, `progressTrackerOverviewResponseSchema`, `progressTrackerMistakeListResponseSchema`, `progressTrackerParaphraseListResponseSchema`).
4. **Thông báo phản hồi lỗi sai:**
   - Trong `packages/api/src/contracts.ts`, thêm `"mistake_feedback"` vào `NOTIFICATION_EVENT_TYPES` và ánh xạ `"assignment"` trong `NOTIFICATION_EVENT_GROUP_BY_TYPE`.
   - Trong `apps/server/src/lib/notifications/templates.ts`, thêm `mistakeFeedbackEvent` tạo thông báo `channels: "in_app"`, `idempotencyKey` gắn theo `attemptId`, `questionIndex` và mốc `updatedAt` (hoặc truyền timestamp rõ ràng) trỏ tới `/learn/quizzes/attempt/${attemptId}/detail#quiz-q-${questionNumber}`.
5. **Viết unit test (`packages/api/src/progress-tracker-contracts.test.ts`):**
   - Kiểm tra công thức ngưỡng màu `green/yellow/red/none` cho cả bài 13 câu và 40 câu, kiểm tra gợi ý lý do sai theo dạng câu hỏi, kiểm tra `isStudentReflected` không nhận nhầm dòng chỉ có `teacherComment`, và kiểm tra validate Zod biên độ dài/mã lý do sai theo `skill`.

## Verification

- `pnpm --filter @teacher-os/api test`
- `pnpm check-types`
- `pnpm exec biome check .`
