---
title: "Phase 3: Backend Teacher Notifications & Submission Triggers"
status: done
---

# Phase 3: Backend Teacher Notifications & Submission Triggers

## Goal

Xây dựng API contracts, service phát thông báo cho giáo viên (`teacher_notification` + email không PII, idempotent, fail-open), router `/api/teacher-notifications` có RBAC parity, và nối vào 3 luồng nộp bài (bài tập lớp, bộ đề tự học, placement test logged-in & public).

## Files to Create or Modify

- Modify: `packages/api/src/contracts.ts`
- Create: `apps/server/src/lib/notifications/teacher-submission-notify.ts`
- Create: `apps/server/src/routes/teacher-notifications.ts`
- Modify: `apps/server/src/routes/kernel.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/student-placement-test.ts`
- Modify: `apps/server/src/routes/public-placement-test.ts`
- Create: `apps/server/src/routes/teacher-notifications.test.ts`
- Modify: `apps/server/src/routes/student-placement-test.test.ts`
- Modify: `apps/server/src/routes/placement-ai-grading.test.ts`

## Requirements

- [x] 4 `event_type`: `assignment_submitted`, `study_pack_submitted`, `student_placement_submitted`, `public_placement_submitted`.
- [x] RBAC parity giữa `GET /`, `POST /:id/read`, `POST /read-all` dùng chung 1 hàm predicate: `!canAccessFinance(role)` lọc bỏ `public_placement_submitted`, VÀ `!canPublishGrade(role)` lọc bỏ `student_placement_submitted` (đồng bộ quyền `ta` với `/api/students/:id/placement-submission`).
- [x] `unread` tính bằng `SELECT count(*)` từ DB (không đếm trên slice `LIMIT 50`).
- [x] Mọi trigger nộp bài bỏ qua `demo-student:*` và `mode === "practice"`; chỉ gửi email khi `INSERT ... ON CONFLICT DO NOTHING RETURNING id` tạo dòng mới; dùng `resolveMailer(deps)`; lọc `user.role` loại `student`/`admin`; gửi tuần tự từng người nhận với `idempotencyKey` riêng theo người nhận và pacing `resolveNotificationSendIntervalMs(deps)` (550ms khi chạy nền); nội dung email dùng subject an toàn (tên được sanitize ký tự điều khiển), không chứa PII và escape HTML. <!-- Updated: Red Team Review -->

## Tasks & Steps

### Task 3.1 — Contracts & Integration Tests (TDD Red)

- **Goal:** Định nghĩa Zod contracts cho `/api/teacher-notifications` và viết integration test matrix trước khi viết service/routes.
- **Target files and symbols:**
  - `packages/api/src/contracts.ts` (`TEACHER_NOTIFICATION_EVENT_TYPES`, `TeacherNotificationEventType`, `teacherNotificationItemSchema`, `TeacherNotificationItem`, `teacherNotificationInboxResponseSchema`, `TeacherNotificationInboxResponse`, `teacherNotificationReadResponseSchema`, `teacherNotificationReadAllResponseSchema`)
  - `apps/server/src/routes/teacher-notifications.test.ts`
- **Steps:**
  1. Thêm Zod schemas & exported types cho teacher notifications vào `packages/api/src/contracts.ts`.
  2. Viết `apps/server/src/routes/teacher-notifications.test.ts` kiểm chứng toàn bộ hành vi:
     - Nộp bài tập lớp (Writing/Speaking/Hybrid qua `hasGradableTask` → "Chờ chấm", Reading/Listening thuần → "X/Y câu đúng") tạo 1 dòng `assignment_submitted` (`linkPath: /grading/:attemptId`) + gửi email tới `teacher`/`owner`/`admin`/`class_teacher` (không gửi `ta`); double-submit và nhánh self-heal sau lỗi `db.batch` không nhân bản DB/email.
     - Nộp bài bộ đề tự học (`classStudyPackId !== null`) tạo `study_pack_submitted` (`linkPath: /grading/:attemptId`).
     - Nộp bài tự luyện (`mode: "practice"`) và `demo-student:*` không tạo notification và không gửi email.
     - Nộp bài placement test học viên đã đăng nhập (`POST /api/student/placement-test/submissions`) tạo `student_placement_submitted` (`linkPath: /students/:id?tab=profile`).
     - Nộp bài placement test công khai (`POST /public/placement-test/submissions`) tạo `public_placement_submitted` (`linkPath: /leads?status=new` khi lead là `"new"`, hoặc `/leads` khi merge vào lead `status !== "new"`), subject tĩnh an toàn `"Bài kiểm tra đầu vào mới"` (không nhúng raw input chứa `\r\n` hay URL), không lộ SĐT/email/bài viết trong mail, chỉ gửi `canAccessFinance`.
     - RBAC parity: `ta` và `class_teacher` không thấy `public_placement_submitted`, và `ta` không thấy `student_placement_submitted` trong `GET /`, `unread` không đếm chúng, `POST /:id/read` trả 404, `POST /read-all` không đánh dấu read các dòng đó; cross-org trả 404.
     - Email chỉ gửi tới thành viên có `user.role` không phải `student`/`admin`; khi có >= 2 người nhận mỗi thư mang `idempotencyKey` riêng biệt.
     - `unread` trả đúng tổng > 50 dù `items` giới hạn 50 dòng mới nhất.
     - Lazy `deps.mailer` getter throw hoặc mailer send throw không làm fail request nộp bài.
     - Hybrid mailer end-to-end: email giáo viên (verified) đi qua Cloudflare binding, email học viên (unverified) đi qua primary mailer. <!-- Updated: Red Team Review -->
  3. Chạy `pnpm --filter server test src/routes/teacher-notifications.test.ts` (Red).
- **Success criteria:** Contracts compile sạch và test suite mới tái hiện đầy đủ các kịch bản cần cài đặt.
- **Verify:** `pnpm --filter server test src/routes/teacher-notifications.test.ts` exits non-zero (Red trước cài đặt).

### Task 3.2 — Cài đặt Service, Routes và Nối 3 Trigger Nộp Bài

- **Goal:** Cài đặt service `teacher-submission-notify.ts`, route `teacher-notifications.ts`, mount vào `kernel.ts`, và nối trigger vào `student.ts`, `student-placement-test.ts`, `public-placement-test.ts`.
- **Target files and symbols:**
  - `apps/server/src/lib/notifications/teacher-submission-notify.ts` (`emitTeacherSubmissionNotification`, `buildAssignmentSubmissionNotification`, `buildStudentPlacementNotification`, `buildPublicPlacementNotification`)
  - `apps/server/src/routes/teacher-notifications.ts` (`teacherNotificationRoutes`, `teacherNotificationVisibilityWhere`)
  - `apps/server/src/routes/kernel.ts`
  - `apps/server/src/routes/student.ts` (`StudentRouteDeps`, `POST /attempts/:attemptId/submit`)
  - `apps/server/src/routes/student-placement-test.ts` (`StudentPlacementTestRouteDeps`, `POST /placement-test/submissions`)
  - `apps/server/src/routes/public-placement-test.ts` (`PublicPlacementTestRouteDeps`, `POST /submissions`)
- **Steps:**
  1. Tạo `apps/server/src/lib/notifications/teacher-submission-notify.ts`:
     - Helper `buildAssignmentSubmissionNotification` (dùng `hasGradableTask` cho cả Writing/Speaking thuần và hybrid Reading/Listening+Writing), `buildStudentPlacementNotification`, `buildPublicPlacementNotification` (sanitize tên học viên/khách loại bỏ ký tự điều khiển + cắt ngắn an toàn, subject tĩnh `"Bài kiểm tra đầu vào mới"` cho public placement để chống spam/phishing, link `/leads?status=new` khi lead `status === "new"` hoặc `/leads` khi merge lead khác trạng thái).
     - `emitTeacherSubmissionNotification(deps, input)`: bỏ qua `demo-student:*`; `INSERT ... ON CONFLICT DO NOTHING RETURNING id` trong `try/catch`; nếu insert tạo row mới → lấy `mailer = resolveMailer(deps)`, query email thành viên org (`membership INNER JOIN user`) lọc thêm `or(isNull(user.role), notInArray(user.role, ["student", "admin"]))` và lọc `membership.role` theo `canAccessFinance` (cho `public_placement_submitted`) hoặc `canPublishGrade` (cho 3 loại còn lại), render HTML an toàn (`renderHtml` + `renderText`) với link `${normalizedAppOrigin}${linkPath}`, gửi tuần tự trong `try/catch` từng người nhận kèm `idempotencyKey` riêng theo người nhận (`${notifId}:${recipientIdx}:${hash}`) và pacing `resolveNotificationSendIntervalMs(deps)` qua `runInBackground` (hoặc `await` nếu vắng `runInBackground`).
  2. Tạo `apps/server/src/routes/teacher-notifications.ts` dùng chung `teacherNotificationVisibilityWhere(orgId, role)` (`!canAccessFinance(role)` ẩn `public_placement_submitted`, `!canPublishGrade(role)` ẩn `student_placement_submitted`) cho `GET /`, `POST /:id/read`, `POST /read-all`.
  3. Mount `kernel.route("/teacher-notifications", teacherNotificationRoutes(deps));` trong `apps/server/src/routes/kernel.ts`.
  4. Mở rộng deps và nối trigger trong:
     - `apps/server/src/routes/student.ts` (`StudentRouteDeps` thêm `mailer`, `appOrigin`, `notificationSendIntervalMs`; chạy **sau** `await db.batch(statements)` khi `!isPractice && attempt.assignmentId !== null && (flipped.length > 0 || selfHealed)`, query `classAssignment.title` + `classTable.name` theo `attempt.assignmentId + orgId`).
     - `apps/server/src/routes/student-placement-test.ts` (`StudentPlacementTestRouteDeps` thêm `appOrigin`; chạy sau `inserted.length > 0`).
     - `apps/server/src/routes/public-placement-test.ts` (`PublicPlacementTestRouteDeps` thêm `mailer`, `appOrigin`, `notificationSendIntervalMs`; select `status: lead.status` trên `mergeCandidate` để tính `linkPath`, chạy sau khi commit `submissionId`).
  5. Cập nhật assertions về `sentEmails` / `sent` trong `apps/server/src/routes/student-placement-test.test.ts` và `apps/server/src/routes/placement-ai-grading.test.ts` (lọc email học viên thay vì giả định tổng độ dài bằng 1 khi org có giáo viên nhận thông báo nộp bài).
- **Success criteria:** Toàn bộ test mới và test regression của student/placement/kernel pass 100%.
- **Verify:** `pnpm --filter server test src/routes/teacher-notifications.test.ts src/routes/student-quiz.test.ts src/routes/student-placement-test.test.ts src/routes/placement-ai-grading.test.ts src/routes/leads-placement-submission.test.ts src/kernel.test.ts` exits 0. <!-- Updated: Red Team Review -->

## Todo

- [x] Thêm Zod contracts vào `packages/api/src/contracts.ts`
- [x] Viết test tích hợp `teacher-notifications.test.ts` (Red)
- [x] Tạo `teacher-submission-notify.ts` & `teacher-notifications.ts`, mount ở `kernel.ts`
- [x] Nối 3 trigger trong `student.ts`, `student-placement-test.ts`, `public-placement-test.ts`
- [x] Chạy toàn bộ test backend liên quan (Green)

## Verification

```bash
pnpm --filter server test src/routes/teacher-notifications.test.ts src/routes/student-quiz.test.ts src/routes/student-placement-test.test.ts src/routes/placement-ai-grading.test.ts src/routes/leads-placement-submission.test.ts src/kernel.test.ts
```

## Success Criteria

Tất cả assertion về idempotency, RBAC parity, không PII, exclusion `practice`/`demo-student:*`, fail-open mailer, và hybrid delivery pass.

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
