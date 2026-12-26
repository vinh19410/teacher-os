# Phase 1: Schema, Migration 0109, API Contracts & Pure Planner

## Goal

Thiết lập nền tảng dữ liệu và hợp đồng dùng chung cho tính năng vắng dời buổi (hạn mức 3 buổi/enrollment): bảng `attendance_absence_shift` kèm migration `0109`, enum/schema trong `@teacher-os/api` (bao gồm guard `.strict()` tương thích deploy skew), và bộ lập lịch thuần `planAbsenceMakeupSlot`.

## Files to Create or Modify

- `packages/db/src/schema/lesson.ts`
- `packages/db/src/migrations/0109_attendance_absence_shift.sql` (new)
- `packages/db/src/migrations/meta/_journal.json`
- `apps/server/src/attendance-absence-shift-migration.test.ts` (new)
- `packages/api/src/contracts.ts`
- `packages/api/src/absence-shift.ts` (new)
- `packages/api/src/absence-shift.test.ts` (new)
- `packages/api/src/attendance.test.ts`

## Tasks & Steps

### Task 1.1 — Thêm bảng `attendance_absence_shift` và migration `0109`
- **Goal:** Lưu vết 1-1 giữa buổi gốc `excused_shift` và buổi bù `upcoming`, chặn trùng ngày bù cho cùng `enrollmentId` ở cấp DB.
- **Target files and symbols:** `packages/db/src/schema/lesson.ts` (export `attendanceAbsenceShift`), `packages/db/src/migrations/0109_attendance_absence_shift.sql`, `packages/db/src/migrations/meta/_journal.json`.
- **Steps:**
  1. Trong `packages/db/src/schema/lesson.ts`, khai báo và export `attendanceAbsenceShift = sqliteTable("attendance_absence_shift", ...)` gồm các cột `id`, `orgId`, `classId`, `enrollmentId`, `sourceLessonId`, `makeupLessonId`, `originalDate`, `makeupDate`, `createdAt` cùng 3 unique index (`attendance_absence_shift_source_uq`, `attendance_absence_shift_makeup_uq`, `attendance_absence_shift_enrollment_makeup_uq` trên `(enrollmentId, makeupDate)`) và 3 index (`attendance_absence_shift_org_idx`, `attendance_absence_shift_enrollment_idx`, `attendance_absence_shift_class_idx`).
  2. Tạo `packages/db/src/migrations/0109_attendance_absence_shift.sql` theo đúng cú pháp Drizzle + `--> statement-breakpoint` của `0047_slim_nightmare.sql`.
  3. Cập nhật `packages/db/src/migrations/meta/_journal.json` thêm entry `idx: 109`, `version: "6"`, `tag: "0109_attendance_absence_shift"`, `breakpoints: true`.
  4. Tạo `apps/server/src/attendance-absence-shift-migration.test.ts` kiểm tra migrate từ các bản pre-0109 qua `0109`, giữ nguyên dữ liệu `lesson` cũ, test 3 unique index và `GET /readyz` trả 200 `{ ok: true }`.
- **Success criteria:** Migration chạy sạch, `readiness.ts` tự nhận bảng + cột mới không lỗi 503.
- **Verify:** `pnpm --filter server exec vitest run src/attendance-absence-shift-migration.test.ts src/readiness.test.ts` exits 0.

### Task 1.2 — Mở rộng API contracts (`@teacher-os/api`)
- **Goal:** Định nghĩa 5 trạng thái điểm danh, `EXCUSED_SHIFT_QUOTA = 3`, schema lưu đơn lẻ `singleLessonAttendanceSaveSchema`, và giữ an toàn `.strict()` khi rolling deploy.
- **Target files and symbols:** `packages/api/src/contracts.ts` (`EXCUSED_SHIFT_QUOTA`, `ATTENDANCE_STATUSES`, `lessonStatusForAttendance`, `singleLessonAttendanceSaveSchema`, `dailyAttendanceResponseSchema`, `overdueAttendanceSessionSchema`, `KernelAbsenceShiftRow`, `KernelSnapshot`, `studentClassLessonSchema`, `LESSON_STATUS_LABEL`).
- **Steps:**
  1. Export `EXCUSED_SHIFT_QUOTA = 3`, thêm `"excused_shift"` vào `ATTENDANCE_STATUSES` (`["present", "late", "excused_shift", "unexcused", "excused"]`).
  2. Cập nhật `lessonStatusForAttendance` trả `"absent"` cho `"excused"` và `"excused_shift"`, `"completed"` cho `"present" | "late" | "unexcused"`.
  3. Export `singleLessonAttendanceSaveSchema` (strict: `attendance`, `note?`).
  4. Thêm `excusedShiftUsed?`, `excusedShiftLimit?`, `makeupDate?` (optional) vào `students[]` của `dailyAttendanceResponseSchema` và `overdueAttendanceSessionSchema`.
  5. Thêm `KernelAbsenceShiftRow` và `absenceShifts?: KernelAbsenceShiftRow[]` vào `KernelSnapshot`.
  6. Thêm `attendance?`, `absenceShiftedToDate?`, `makeupFromDate?` vào `studentClassLessonSchema` (tuyệt đối KHÔNG thêm `attendanceNote`).
  7. Đổi `LESSON_STATUS_LABEL.absent` thành `"Vắng mặt"`.
- **Success criteria:** Toàn bộ contracts compile và test `attendance.test.ts` pass.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/attendance.test.ts` exits 0.

### Task 1.3 — Pure planner `planAbsenceMakeupSlot`
- **Goal:** Tính toán ngày/giờ/thời lượng cho buổi bù cuối khóa của riêng 1 học viên, bỏ qua ngày nghỉ lễ và ngày học viên đã có buổi.
- **Target files and symbols:** `packages/api/src/absence-shift.ts` (`planAbsenceMakeupSlot`, `AbsenceMakeupSlot`), `packages/api/src/absence-shift.test.ts`.
- **Steps:**
  1. Tạo `packages/api/src/absence-shift.ts` không phụ thuộc DB/runtime (thuần UTC ISO strings giống `holiday-plan.ts`).
  2. Nhận `schedulingMode?: "auto" | "manual" | null`. Nếu `schedulingMode !== "manual"`, ưu tiên đọc `parseStoredSchedule(classSchedule)`; nếu là lớp `manual` hoặc không parse được, fallback về `sourceLesson.day`, `sourceLesson.time`, `sourceLesson.dur` (tránh lớp manual dùng lịch giả lúc tạo lớp).
  3. Đặt cursor = `addDaysISO(max(...enrollmentLessonDates, sourceLesson.date, todayISO), 1)`; quét tối đa 364 ngày bỏ qua ngày không thuộc lịch, ngày trong `holidayDates`, ngày trong `enrollmentLessonDates`.
  4. Viết unit test đầy đủ trong `packages/api/src/absence-shift.test.ts`.
- **Success criteria:** Planner trả về slot deterministic trong mọi trường hợp chuẩn, manual, nghỉ lễ, trùng ngày, quá giới hạn 364 ngày.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0.

## Verification

- `pnpm --filter @teacher-os/api test && pnpm --filter server exec vitest run src/attendance-absence-shift-migration.test.ts src/readiness.test.ts` exits 0.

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
