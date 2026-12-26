---
phase: 2
title: "Phase 2: Backend APIs & Supervision Service"
status: todo
priority: P2
effort: "1d"
dependencies: [1]
---

# Phase 2: Backend APIs & Supervision Service

## Goal

Xây dựng tầng service dùng chung và bộ API hoàn chỉnh cho cả Học viên (`/api/student/*`) lẫn Giáo viên (`/api/progress-tracker/*`) để tổng hợp tiến độ Reading/Listening từ `quiz_attempt`, lưu/xóa phân tích lỗi sai của học viên và nhận xét trực tiếp của giáo viên kèm phát thông báo `in_app`.

## Key Invariants & Pitfalls

- **Tương thích ngược wire schema:** Không sửa shape strict của `GET /api/student/attempts/:attemptId/detail` hay `GET /api/grading/:attemptId?v=2` — dữ liệu phản ánh lỗi được tải qua endpoint `/reflections` riêng để tránh lỗi `.strict()` khi deploy lệch nhịp giữa `server` và `lms`.
- **Giới hạn body write cho tiếng Việt UTF-8:** `createQuizWriteGuard` trong `apps/server/src/routes/student.ts` đang đặt cap `4096` byte cho JSON thường. Phân tích lỗi gồm `rootCause` (tối đa 1500 ký tự tiếng Việt có dấu ≈ 4.5 KB) + 2 ô Paraphrase có thể vượt `4096` byte. Write guard cho các route `/progress-tracker*` và `/attempts/:attemptId/reflections*` phải đặt trần `16_384` byte (và kiểm Origin + `application/json`).
- **Xử lý D1 an toàn:** Luôn alias tường minh các cột trùng tên trong query join/batch (theo tiền lệ commit `70180d60`) và chia nhỏ `inArray` thành từng chunk tối đa 50 phần tử (`D1_IN_ARRAY_CHUNK = 50`).
- **Nguồn `quiz_attempt` hợp lệ:** Hợp nhất `mode = 'assignment'` (áp dụng `accessibleAssignmentFilter(now)` để không lộ bài chưa tới `availableAt`) và `mode = 'practice'` (xử lý được trường hợp `testId IS NULL` khi đề luyện đã bị xóa); chỉ nhận `skill` là `reading` hoặc `listening`, `status = 'submitted'`, và loại bỏ `isShadowingQuiz(questions, promptType)`.
- **Dual-ownership & xóa an toàn:** Khi học viên gửi toàn bộ trường rỗng (`reasonCode=""`, `rootCause=""`, `paraphrase*=""`), nếu `teacherComment === ""` thì xóa hẳn dòng DB; nếu đã có `teacherComment` thì chỉ xóa phần học viên và đặt `studentUpdatedAt = null` để bảo toàn nhận xét của giáo viên. Tương tự ở chiều ngược lại khi giáo viên xóa nhận xét (`comment=""`).

## Files to Create / Modify

- Create: `apps/server/src/lib/progress-tracker-service.ts`
- Create: `apps/server/src/routes/student-progress-tracker.ts`
- Create: `apps/server/src/routes/progress-tracker.ts`
- Create: `apps/server/src/routes/student-progress-tracker.test.ts`
- Create: `apps/server/src/routes/teacher-progress-tracker.test.ts`
- Modify: `apps/server/src/app.ts`
- Modify: `apps/server/src/routes/kernel.ts`

## Requirements

- [ ] Xây dựng `progress-tracker-service.ts` tái sử dụng chung giữa portal Học viên và portal Giáo viên (tải danh sách attempt hợp lệ, chấm verdict theo `gradeQuiz` từ `questionsSnapshot` + `answers`, tổng hợp thống kê điểm yếu theo `questionType` & `reasonCode`, truy vấn phân trang sổ lỗi sai & bảng Paraphrase).
- [ ] Cung cấp 6 endpoints học viên dưới `/api/student` với `createStudentGuard` + CSRF/Origin/16KB body guard.
- [ ] Cung cấp 6 endpoints giáo viên dưới `/api/progress-tracker` (trong `kernelRoutes`) với kiểm tra `orgId`, phân quyền `canPublishGrade(ctx.role)` cho thao tác ghi, và gọi `emitNotifications` fail-open khi lưu nhận xét mới/cập nhật.

## Tasks & Steps

1. **Service lõi (`apps/server/src/lib/progress-tracker-service.ts`):**
   - Viết `loadTrackerAttemptContext(db, attemptId, orgId, studentId?)`: kiểm tra tồn tại (`404`), kiểm tra `status === 'submitted'` (`409` nếu `in_progress`), kiểm tra `skill in ('reading', 'listening')` và `!isShadowingQuiz` (`400`), trả về `questionsSnapshot`, `answers`, `gradeQuiz` verdicts, `effectiveTypes` (qua `inferQuestionTypes` + `canonicalizePracticeType`), và `title`.
   - Viết `buildProgressTrackerOverview(db, { orgId, studentId, skill, now })`: truy vấn các `quiz_attempt` Reading/Listening đã nộp, loại shadowing, ghép với `quiz_mistake_reflection` (chunk 50 `attemptId`), suy ra `wrongOrSkippedCount`, `reflectedCount`, `teacherCommentCount`, `reviewStatus`, `elapsedSeconds`, `goalStatus`, và bảng xếp hạng `weaknessByType` / `weaknessByReason`.
   - Viết `listTrackerMistakes`, `listTrackerParaphrases`, `upsertStudentReflection`, `upsertTeacherMistakeComment`, `upsertTrackerGoals`.
2. **Router Học viên (`apps/server/src/routes/student-progress-tracker.ts`) & mount trong `apps/server/src/app.ts`:**
   - `GET /progress-tracker?skill=reading|listening`
   - `PUT /progress-tracker/goals`
   - `GET /progress-tracker/mistakes?skill=&type=&reason=&feedback=&page=`
   - `GET /progress-tracker/paraphrases?q=&page=`
   - `GET /attempts/:attemptId/reflections`
   - `PUT /attempts/:attemptId/reflections/:questionIndex` (chặn `400 QUESTION_NOT_WRONG` nếu câu trả lời đúng; ép rỗng `paraphrase*` nếu `skill === 'listening'`).
3. **Router Giáo viên (`apps/server/src/routes/progress-tracker.ts`) & mount tại `/progress-tracker` trong `apps/server/src/routes/kernel.ts`:**
   - `GET /students/:studentId?skill=reading|listening`
   - `GET /students/:studentId/mistakes?skill=&type=&reason=&feedback=&page=`
   - `GET /students/:studentId/paraphrases?q=&page=`
   - `PUT /students/:studentId/goals` (yêu cầu `canPublishGrade(ctx.role)`)
   - `GET /attempts/:attemptId/reflections`
   - `PUT /attempts/:attemptId/reflections/:questionIndex/comment` (yêu cầu `canPublishGrade(ctx.role)`; khi `comment !== ""`, phát thông báo `mistakeFeedbackEvent` qua `emitNotifications` trong `try/catch` fail-open).
4. **Kiểm thử API (`student-progress-tracker.test.ts` & `teacher-progress-tracker.test.ts`):**
   - Test học viên: từ chối `409` với attempt `in_progress`, từ chối `400` với câu đúng hoặc bài shadowing/writing, tách org/student chéo (`404`), lưu & xóa phân tích mà vẫn bảo toàn `teacherComment`, kiểm body > 4KB tiếng Việt vẫn lưu thành công (và > 16KB bị `413`), kiểm Study Pack bài tập `availableAt` tương lai không lọt vào overview.
   - Test giáo viên: đọc overview/mistakes/paraphrases theo `orgId`, chặn org khác (`404`), viết/sửa/xóa nhận xét cả trước lẫn sau khi học viên chữa lỗi, xác minh phát bản ghi `notification_record` (`channels = 'in_app'`) và bảo vệ role qua `canPublishGrade`.

## Verification

- `pnpm --filter server test`
- `pnpm check-types`
- `pnpm exec biome check .`
