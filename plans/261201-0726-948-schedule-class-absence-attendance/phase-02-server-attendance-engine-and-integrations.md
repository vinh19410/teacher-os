# Phase 2: Server Atomic Attendance Engine & Integrations

## Goal

Xây dựng engine lưu điểm danh nguyên tử trên D1 (`applyAttendanceChanges`), endpoint đơn lẻ `PUT /api/lessons/:id/attendance`, cổng `?v=2` chống deploy skew, vá 5 điểm tích hợp (Holiday Apply/Undo, `sessionPackage.total`, `moveDate`, `DELETE /enrollments/:id`, khóa hủy/xóa trực tiếp buổi bù), và đồng bộ API Student Portal không lộ `attendanceNote`.

## Files to Create or Modify

- `apps/server/src/lib/attendance-service.ts` (new)
- `apps/server/src/routes/kernel.ts`
- `apps/server/src/routes/holidays.ts`
- `apps/server/src/routes/enrollment-activation.ts`
- `apps/server/src/routes/daily-attendance.ts`
- `apps/server/src/routes/snapshot.ts`
- `apps/server/src/routes/student.ts`
- `apps/server/src/routes/attendance-absence-shift.test.ts` (new)
- `apps/server/src/routes/daily-attendance.test.ts`
- `apps/server/src/routes/holidays.test.ts`

## Tasks & Steps

### Task 2.1 — Xây dựng `applyAttendanceChanges` (`db.batch` + NOT NULL guards)
- **Goal:** Xử lý thống nhất 5 trạng thái (`present`, `late`, `excused_shift`, `unexcused`, `excused`) gồm tạo buổi bù cuối khóa, idempotent re-save, và hoàn tác khi đổi từ `excused_shift` sang trạng thái khác.
- **Target files and symbols:** `apps/server/src/lib/attendance-service.ts` (`applyAttendanceChanges`).
- **Steps:**
  1. Kiểm tra `cls.status === "active"` (`409 CLASS_PAUSED`) và `dateISO <= vietnamTodayISO(now)` (`422 future-session`), dùng `now` được truyền vào.
  2. Chạy vòng retry tối đa 3 lần cho xung đột `UNIQUE(enrollment_id, makeup_date)` khi concurrent requests.
  3. Phân loại từng entry: `unchanged_shift` (chỉ update note, bỏ qua quota & reversal guard), `create_shift` (check quota `< 3`, tính `planAbsenceMakeupSlot`, NOT NULL trip + insert `lesson` copy `sourceLesson.zoom` + insert `attendance_absence_shift`), `reverse_shift` (check `makeup` untouched + không khóa R2 recording sống, NOT NULL trip + `DELETE attendance_absence_shift` tường minh + `DELETE lesson` buổi bù), `normal` (update `lesson` bình thường).
  4. Tách statement guard theo từng học viên để không chạm trần 100 bind params của D1.
- **Success criteria:** Mọi chuyển đổi trạng thái và guard đều nguyên tử trong 1 `db.batch`.
- **Verify:** `pnpm --filter server exec vitest run src/routes/attendance-absence-shift.test.ts` (chạy sau Task 2.5) exits 0.

### Task 2.2 — Gắn routes `kernel.ts` & 5 điểm tích hợp liên phân hệ
- **Goal:** Dùng chung `applyAttendanceChanges` cho `PUT /classes/:id/sessions/:date/attendance` và `PUT /lessons/:id/attendance`, đồng thời chặn toàn bộ xung đột vòng đời buổi bù.
- **Target files and symbols:** `apps/server/src/routes/kernel.ts`, `apps/server/src/routes/holidays.ts`, `apps/server/src/routes/enrollment-activation.ts`.
- **Steps:**
  1. Refactor `PUT /classes/:id/sessions/:date/attendance` gọi `applyAttendanceChanges(..., mode: "session")`.
  2. Thêm `PUT /lessons/:id/attendance` (validate `singleLessonAttendanceSaveSchema`, chặn legacy `date == null` → 422, chặn `cancelled`/`holiday` → 409, gọi `applyAttendanceChanges(..., mode: "single")`). Giữ `POST /lessons/:id/check-in`.
  3. `DELETE /enrollments/:enrollmentId` (`kernel.ts:2074-2084`): xóa tường minh `attendance_absence_shift` cho các buổi bù sắp bị xóa trước khi `DELETE FROM lesson`.
  4. `kernel.ts:4894, 5169` & `enrollment-activation.ts:555`: thêm `AND NOT (lesson.status = 'absent' AND lesson.attendance = 'excused_shift')` khi đếm lại `sessionPackage.total`.
  5. `POST /classes/:id/sessions/:date/edit` (`kernel.ts:4390-4523`): khi `moveDate` đổi ngày bucket, cập nhật cả `attendance_absence_shift.makeup_date` lẫn `original_date`.
  6. `POST /lessons/:id/cancel`, `POST /classes/:id/sessions/:date/cancel`, `DELETE /classes/:id/sessions/:date`: trả `409 absence-makeup-locked` nếu chạm vào `makeup_lesson_id` của `attendance_absence_shift`.
  7. `holidays.ts`: Apply tách buổi bù cá nhân khỏi `planHolidayShift` và dời in-place bằng `planAbsenceMakeupSlot` khi trùng khoảng nghỉ; Undo thêm `NOT EXISTS (... attendance_absence_shift ...)` vào cả guard đếm lẫn `DELETE FROM lesson`.
- **Success criteria:** Không có đường nào làm mất buổi bù, phình `sessionPackage.total`, hoặc kẹt reversal.
- **Verify:** `pnpm --filter server exec vitest run src/routes/holidays.test.ts src/manual-sessions.test.ts src/enrollment-removal.test.ts` exits 0.

### Task 2.3 — Gate `?v=2` trên `/daily` & `/overdue`, `snapshot.ts`, và `student.ts`
- **Goal:** Trả thông tin quota/buổi bù an toàn qua `?v=2`, đưa `absenceShifts` lên snapshot, và đồng bộ API học viên không rò rỉ `attendanceNote`.
- **Target files and symbols:** `apps/server/src/routes/daily-attendance.ts`, `apps/server/src/routes/snapshot.ts`, `apps/server/src/routes/student.ts`.
- **Steps:**
  1. `daily-attendance.ts`: đếm `excusedShiftUsed` và lấy `makeupDate` (batch chunk ≤ 50). Chỉ trả 3 field mới + `"excused_shift"` khi `c.req.query("v") === "2"`; mặc định v1 map `"excused_shift"` → `"excused"` và bỏ 3 field mới.
  2. `snapshot.ts`: query `attendance_absence_shift` theo `orgId` và trả `absenceShifts`.
  3. `student.ts`: đính kèm `attendance` (KHÔNG `attendanceNote`), `absenceShiftedToDate`, `makeupFromDate` và loại `absent + excused_shift` khỏi `teachingDates`.
- **Success criteria:** Client v1 `.strict()` không lỗi ZodError khi deploy trước web; student API không chứa `attendanceNote`.
- **Verify:** `pnpm --filter server exec vitest run src/routes/daily-attendance.test.ts src/student.test.ts` exits 0.

### Task 2.4 — Bộ integration test server toàn diện cho #948
- **Goal:** Bao phủ toàn bộ ma trận cạnh (quota 3/3, concurrent shift, idempotent re-save, reversal + R2 lock, cancel/delete block, holiday apply/undo, moveDate, manual package total, `?v=1` vs `?v=2`, student privacy).
- **Target files and symbols:** `apps/server/src/routes/attendance-absence-shift.test.ts`, `apps/server/src/routes/daily-attendance.test.ts`, `apps/server/src/routes/holidays.test.ts`.
- **Steps:**
  1. Viết test trong `attendance-absence-shift.test.ts` và bổ sung case `?v=2` + Holiday Undo vào `daily-attendance.test.ts`, `holidays.test.ts`.
- **Success criteria:** Toàn bộ test server pass 100%.
- **Verify:** `pnpm --filter server test` exits 0.

## Verification

- `pnpm --filter server test` exits 0.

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
