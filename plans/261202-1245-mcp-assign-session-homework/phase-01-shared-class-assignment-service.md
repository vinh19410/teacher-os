---
title: "Phase 1: Shared Class Assignment Service & HTTP Refactor"
status: completed
priority: P1
effort: "3h"
dependencies: []
---

# Phase 1: Shared Class Assignment Service & HTTP Refactor

## Goal

Tách logic giao bài tập theo lớp/buổi từ `apps/server/src/routes/kernel.ts` (`POST /api/classes/:id/assignments`) sang `apps/server/src/lib/assignments/class-assignment-service.ts`, bổ sung các hàm truy vấn an toàn (`listOrgClasses`, `listClassSessionsForAssignment`, `listClassAssignments`) và giữ nguyên 100% hành vi HTTP hiện hữu.

## Files to Create / Modify

- Create: `apps/server/src/lib/assignments/class-assignment-service.ts`
- Modify: `apps/server/src/routes/kernel.ts`

## Tasks & Steps

### Task 1.1 — Xác minh baseline HTTP tests trước khi tái cấu trúc
- **Goal:** Xác nhận bộ test HTTP giao bài và chi tiết buổi học hiện tại đang xanh trước khi sửa code.
- **Target files and symbols:** `apps/server/src/routes/class-assignment-targets.test.ts`, `apps/server/src/routes/student-session-detail.test.ts`.
- **Steps:**
  1. Chạy `pnpm --filter server exec vitest run src/routes/class-assignment-targets.test.ts src/routes/student-session-detail.test.ts`.
- **Success criteria:** Toàn bộ test trong hai file pass mà không sửa đổi.
- **Verify:** `pnpm --filter server exec vitest run src/routes/class-assignment-targets.test.ts src/routes/student-session-detail.test.ts` exits 0.

### Task 1.2 — Tạo `apps/server/src/lib/assignments/class-assignment-service.ts`
- **Goal:** Cài đặt service dùng chung cho truy vấn lớp/buổi/bài đã giao và nghiệp vụ tạo `class_assignment` với hỗ trợ hai chế độ (`explicit_students` cho HTTP và `whole_class` cho MCP), bảo vệ D1 bind limits và TOCTOU.
- **Target files and symbols:** `apps/server/src/lib/assignments/class-assignment-service.ts` (`CLASS_ASSIGNMENT_LIMIT_PER_CLASS`, `CLASS_ASSIGNMENT_MAX_STUDENTS`, `TARGET_INSERT_CHUNK_SIZE`, `MAX_QUERY_CHUNK`, `isConstraintError`, `listOrgClasses`, `listClassSessionsForAssignment`, `listClassAssignments`, `createClassAssignment`).
- **Steps:**
  1. Định nghĩa các hằng số giới hạn D1 (`TARGET_INSERT_CHUNK_SIZE = 15`, `MAX_QUERY_CHUNK = 50`, `CLASS_ASSIGNMENT_LIMIT_PER_CLASS = 200`, `CLASS_ASSIGNMENT_MAX_STUDENTS = 100`) và helper `isConstraintError` (kiểm cả `err` lẫn `err.cause` theo `/UNIQUE|NOT NULL|FOREIGN KEY/i`), `chunkItems`, `normalizeSearchText`.
  2. Cài đặt `listOrgClasses(db, orgId, opts)` mặc định `status = "active"`, `limit` clamp `1..50` (mặc định 20), `offset >= 0`, lọc `query` theo NFC tiếng Việt trên `name`/`level`, chunk query `enrollment`/`lesson`/`classSession`/`holidaySessionShift` theo `MAX_QUERY_CHUNK = 50` chỉ cho trang hiện tại để tính `activeStudentCount` (loại `demo-student:*`) và `hasAssignableSessions` (`status === "active"` && `1 <= activeStudentCount <= 100` && không phải legacy undated && có ít nhất 1 buổi `sessionAssignable === true` không bị `cancelled` hay `holiday_session_shift.originalDate`). Không trả `tuitionFee`, `notes`, `openingNote` hay thông tin học viên. <!-- Updated: Red-Team #4 -->
  3. Cài đặt `listClassSessionsForAssignment(db, orgId, classId, opts)` kiểm lớp thuộc `orgId`, validate `fromDate`/`toDate` qua `parseStartDateStrict` (và `fromDate <= toDate`), tải song song `lesson` (lấy toàn bộ cột cần thiết không lọc `isNotNull(date)` trước để nhận diện `legacy_undated_class`), `classSession`, `holidaySessionShift`, `enrollment` count, `classAssignment` (`sessionDate IS NOT NULL`, `classStudyPackId IS NULL`), và đọc giáo trình trực tiếp qua `findClassCurriculum` + `syllabusModule` + `syllabusLesson` (chunked `MAX_QUERY_CHUNK = 50`, không dùng `loadClassCurriculumSummary` để tránh query `syllabusLessonMaterial` không chunk). Tính `sessionIndex` (`number | null`, `null` cho buổi `holiday`, `absent + excused_shift`, hoặc `classSession` đã bị dời `holiday_session_shift.originalDate`), `status`, `sessionAssignable` (predicate theo từng ngày buổi khớp 100% SQL guard, độc lập với trạng thái cấp lớp), thứ tự ưu tiên `assignabilityStatus`: `class_paused` → `legacy_undated_class` → `no_persisted_sessions` → `no_active_students` → `roster_limit_exceeded` → `ok`; lọc `fromDate`/`toDate`/`onlyAssignable` (mặc định `true` theo `sessionAssignable`), và phân trang (`limit` default 50 clamp `1..100`). <!-- Updated: Red-Team #4, #6 -->
  4. Cài đặt `listClassAssignments(db, orgId, classId, opts)` kiểm lớp thuộc `orgId`, validate `sessionDate` nếu có, truy vấn `classAssignment` (`isNull(classStudyPackId)`) join `assignmentPrompt` lấy `skill`/`part`, chunk query `classAssignmentTarget` (`notLike(studentId, 'demo-student:%')`) + `quizAttempt` (`mode = 'assignment'`, `status = 'submitted'`, `notLike(studentId, 'demo-student:%')`) theo `MAX_QUERY_CHUNK = 50` để tính `assignedStudentCount` và `submittedCount` theo tập hợp duy nhất `(target.submittedAt IS NOT NULL) ∪ (submitted quizAttempt)` khớp `snapshot.ts` (0 PII học viên). <!-- Updated: Red-Team #5 -->
  5. Cài đặt `createClassAssignment(db, orgId, classId, input, deps: { getNotificationDeps: () => NotificationDeps; now?: () => Date })` hỗ trợ union phân biệt `mode: "explicit_students"` (`requireActiveClass: false`, `rejectDuplicateOnSession: false`) và `mode: "whole_class"` (`requireActiveClass: true`, `rejectDuplicateOnSession: boolean`, `sessionDate` non-null). Thực thi đủ: kiểm class + `paused`, `sessionDate` hợp lệ, `prompt` thuộc org và `status === "ready"`, `due`/`dueTime` (`TIME_REGEX`) theo giờ VN + `note` trim ≤ 2000, roster check (`NO_ACTIVE_STUDENTS` / `ROSTER_LIMIT_EXCEEDED` cho `whole_class`; duplicate / enrolled check cho `explicit_students`), giới hạn 200 lượt giao/lớp (`isNull(classStudyPackId)`), kiểm trùng `(classId, sessionDate, promptId)` kèm `isNull(classAssignment.classStudyPackId)` và tạo `warnings` cho các buổi khác cùng lớp, SQL guard `guardedTitle` (`CASE WHEN ... THEN prompt.title ELSE NULL END`) gộp session guard + `requireActiveClass` + non-duplicate guard (alias tường minh `ca_dup` với `ca_dup.class_study_pack_id IS NULL`), `db.batch` insert + target chunk 15. Khi catch `isConstraintError(err)`: với `whole_class` re-query `classTable`/`assignmentPrompt`/`classAssignment` để phân loại chính xác `404` / `CLASS_PAUSED` / `DUPLICATE_SESSION_ASSIGNMENT` / `INVALID_SESSION` (và không gọi `getNotificationDeps` hay `emitNotifications`); với `explicit_students` giữ 100% HTTP parity `409 session no longer available` (`reason: "invalid-session"`). Sau `db.batch` thành công, chạy catch-up `INSERT OR IGNORE ... RETURNING student_id` bên ngoài `db.batch` khi `targetScope === "class"`, rồi mới gọi `deps.getNotificationDeps()` + `emitNotifications(..., assignmentPublishedEvents(...))`, trả về `notifiedStudentCount: enqueued.createdIds.length`. <!-- Updated: Red-Team #1, #2, #3, #5, #8 -->
- **Success criteria:** File biên dịch sạch type trên `apps/server`, không vi phạm giới hạn D1 bind, không làm rò PII học viên, và `getNotificationDeps` không bao giờ chạy khi request lỗi.
- **Verify:** `pnpm --filter server check-types` exits 0.

### Task 1.3 — Đấu nối `POST /api/classes/:id/assignments` trong `apps/server/src/routes/kernel.ts`
- **Goal:** Tái sử dụng `createClassAssignment` cho HTTP route mà không thay đổi bất kỳ HTTP status code, JSON error shape (`error`, `reason`, `code`), hay hành vi D1 nào.
- **Target files and symbols:** `apps/server/src/routes/kernel.ts` (`POST /classes/:id/assignments`).
- **Steps:**
  1. Thay phần thân inline của `kernel.post("/classes/:id/assignments", ...)` bằng lời gọi `createClassAssignment(deps.getDb(), ctx.orgId, classId, { mode: "explicit_students", ...input, sessionDate: input.sessionDate ?? null, requireActiveClass: false, rejectDuplicateOnSession: false }, { getNotificationDeps: () => notificationDepsFrom(deps), now: deps.now })`. <!-- Updated: Red-Team #1 -->
  2. Ánh xạ kết quả thất bại về đúng status + JSON payload (`{ error, ...(reason ? { reason } : {}) }`) và thành công trả `201` `{ id: result.data.id } satisfies CreatedResponse`.
- **Success criteria:** Toàn bộ test trong `class-assignment-targets.test.ts` và `student-session-detail.test.ts` pass nguyên vẹn không sửa assertion.
- **Verify:** `pnpm --filter server exec vitest run src/routes/class-assignment-targets.test.ts src/routes/student-session-detail.test.ts` exits 0.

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
