# Phase 3: Teacher Web UI — Attendance (3 Screens), Schedule Views & Class Detail Buttons

## Goal

Cập nhật đầy đủ phía giáo viên (`apps/web`): sửa cứng enum/snapshot/progress selectors, nâng cấp 5 lựa chọn điểm danh kèm hạn mức `X/3` trên cả 3 màn hình, tái cấu trúc View Ngày `/schedule` thành 3 khung giờ + thu gọn khoảng trống View Tuần/Ngày, và làm rõ tên + mô tả 2 nút trong tab Buổi học của lớp.

## Files to Create or Modify

- `apps/web/src/lib/repos/lessons.ts`
- `apps/web/src/lib/repos/kernel.ts`
- `apps/web/src/lib/repos/daily-attendance.ts`
- `apps/web/src/lib/repos/classes.ts`
- `apps/web/src/lib/data-actions.ts`
- `apps/web/src/lib/data-store-reducer.ts`
- `apps/web/src/lib/kernel-outcome.ts`
- `apps/web/src/lib/mock-data.ts`
- `apps/web/src/test/kernel-harness.ts`
- `apps/web/src/lib/class-sessions.ts`
- `apps/web/src/components/attendance/attendance-status-picker.tsx`
- `apps/web/src/components/attendance/attendance-session-row.tsx`
- `apps/web/src/routes/_auth/attendance.tsx`
- `apps/web/src/components/class-detail/class-sessions-section.tsx`
- `apps/web/src/components/class-detail/session-attendance-modal.tsx`
- `apps/web/src/components/modals/add-class-session-modal.tsx`
- `apps/web/src/routes/_auth/classes/$classId.tsx`
- `apps/web/src/components/schedule/class-session-modal.tsx`
- `apps/web/src/lib/schedule-day.ts`
- `apps/web/src/components/schedule/schedule-day-view.tsx`
- `apps/web/src/components/schedule/schedule-week-view.tsx`
- Affected test files (`attendance-session-row.test.tsx`, `attendance.test.tsx`, `schedule-day.test.ts`, `schedule.test.tsx`, `$classId.test.tsx`, `$classId.sessions.test.tsx`, `class-sessions.test.ts` if any)

## Tasks & Steps

### Task 3.1 — Repos, Data Actions & Pure Selectors (`apps/web/src/lib`)
- **Goal:** Đồng bộ enum 5 trạng thái, `?v=2`, `absenceShifts`, `set-lesson-attendance`, manual merge buổi bù, `sessionAttendanceTally`, và `sessionsElapsed`.
- **Target files and symbols:** `lessons.ts`, `kernel.ts`, `daily-attendance.ts`, `classes.ts`, `data-actions.ts`, `data-store-reducer.ts`, `kernel-outcome.ts`, `mock-data.ts`, `kernel-harness.ts`, `class-sessions.ts`.
- **Steps:**
  1. `lessons.ts`: thay `ATTENDANCE_VALUES` bằng `ATTENDANCE_STATUSES` từ `@teacher-os/api/contracts`.
  2. `kernel.ts`, `mock-data.ts`, `kernel-harness.ts`: thêm `"absenceShifts"` vào `OPTIONAL_SNAPSHOT_COLLECTION_KEYS`, map `absenceShifts: snapshot.absenceShifts ?? []`, thêm case `set-lesson-attendance` (`PUT /api/lessons/:id/attendance`).
  3. `daily-attendance.ts`: gắn `&v=2` / `?v=2` ở `fetchDailyAttendance` và `fetchOverdueAttendance`.
  4. `classes.ts`: loại `row.status === "absent" && row.attendance === "excused_shift"` khỏi `elapsedByClass`.
  5. `class-sessions.ts`: merge ngày lesson có `date != null` chưa nằm trong `classSessionsList` vào nhánh manual của `buildClassSessions`; sửa `sessionAttendanceTally` phân loại theo `row.attendance` trước rồi mới fallback `row.status`; mở rộng `occurrenceSidStates` với `lessonId` và `canEditAttendance` cho dòng có ngày.
  6. `kernel-outcome.ts`: thêm thông báo rõ ràng cho `absence-quota-exceeded`, `no-makeup-slot`, `makeup-touched`, `absence-makeup-locked`.
- **Success criteria:** Typecheck và unit tests của `lib/` pass sạch.
- **Verify:** `pnpm --filter web exec vitest run src/lib/` exits 0.

### Task 3.2 — Nâng cấp điểm danh 5 lựa chọn trên `/attendance`, Tab Buổi học lớp & Popup `/schedule`
- **Goal:** Cho phép giáo viên chọn đủ 5 trạng thái (gồm 3 lựa chọn vắng) kèm hạn mức `X/3` ở cả 3 bề mặt, giữ mobile ≥ 44px và không tràn ngang ở 320px/375px.
- **Target files and symbols:** `attendance-status-picker.tsx`, `attendance-session-row.tsx`, `attendance.tsx`, `class-sessions-section.tsx`, `session-attendance-modal.tsx`, `$classId.tsx`, `class-session-modal.tsx`.
- **Steps:**
  1. `AttendanceStatusPicker`: 5 nút theo thứ tự `Có mặt`, `Đi muộn`, `Vắng dời buổi` (kèm `<span aria-hidden="true">({used}/{limit})</span>` và disable khi đạt hạn mức nếu chưa chọn `excused_shift`), `Vắng không bù`, `Bảo lưu buổi`; dùng `flex-wrap`, `min-h-11 lg:min-h-8`, roving tabindex bỏ qua nút `disabled`.
  2. `AttendanceSessionRow` & `attendance.tsx`: hiển thị dòng chú thích 3 lựa chọn vắng, badge `Đã dời sang dd/MM` khi có `makeupDate`, và xử lý lỗi quota/makeup-touched.
  3. `ClassSessionsSection`, `SessionAttendanceModal`, `$classId.tsx`: truyền `absenceShifts` + `allClassLessons`; cho phép mở `SessionAttendanceModal` cho cả lớp 1:1 có ngày (`v2`) lẫn nhóm; giữ nút 1-click `Điểm danh` và thêm nút `"Vắng / Khác"` / `"Sửa"` mở `AttendanceStatusPicker` gọi `set-lesson-attendance`.
  4. `ClassSessionModal`: giữ nguyên nút `Sửa buổi học`, `Hủy`, `Điểm danh`, thêm nút `"Vắng"` / `"Sửa điểm danh"` mở inline `AttendanceStatusPicker` với hạn mức `X/3` của `(classId, sid)` và hiển thị badge 5 trạng thái + ngày buổi bù.
- **Success criteria:** Cả 3 màn điểm danh hoạt động đồng nhất, không vỡ test `schedule-session-modal` hoặc `1:1 check-in` cũ.
- **Verify:** `pnpm --filter web exec vitest run src/components/attendance/ src/routes/_auth/attendance.test.tsx src/routes/_auth/schedule.test.tsx src/routes/_auth/classes/\$classId.sessions.test.tsx` exits 0.

### Task 3.3 — Làm rõ 2 nút Tab Buổi học & Tái cấu trúc Trang Lịch (`/schedule`)
- **Goal:** Đổi tên + thêm mô tả 2 nút trong `ClassSessionsSection` (và mô tả `AddClassSessionModal`), chia 3 khung Sáng/Trưa-Chiều/Tối ở View Ngày kèm thông tin ca, và thu gọn khoảng trống thừa ở View Tuần & Ngày.
- **Target files and symbols:** `class-sessions-section.tsx`, `add-class-session-modal.tsx`, `schedule-day.ts`, `schedule-day-view.tsx`, `schedule-week-view.tsx`.
- **Steps:**
  1. `ClassSessionsSection`: đổi `"Tạo Zoom hàng loạt"` → `"Tạo link Zoom tự động"` kèm badge `<span aria-hidden="true">({missingZoomCount})</span>` + `title`; đổi `"+ Thêm buổi"` → `"+ Thêm buổi thủ công"` + `title`; thêm dòng giải thích 1 dòng dưới header `Section` khi nút hiển thị; xử lý toast khi `missingZoomCount > res.created`.
  2. `AddClassSessionModal`: thêm mô tả 1 dòng đầu form giải thích thêm buổi riêng lẻ / phụ đạo ngoài lịch cố định.
  3. `schedule-day.ts` & `schedule-day-view.tsx`: thêm `dayPeriodForTime` + `groupDayAgendaByPeriod` (`Sáng < 12:00`, `Trưa / Chiều 12:00–17:59`, `Tối >= 18:00`), render header tóm tắt ngày, 3 nhóm khung giờ (`data-testid="schedule-day-period-morning|afternoon|evening"`), và làm giàu thẻ ca (sĩ số, `Online`/`Offline`, trạng thái điểm danh, chỉ báo Zoom).
  4. `schedule-week-view.tsx`: đổi `min-h-[220px]` → `min-h-[120px] max-app:min-h-0`, thêm số ca trên header ngày và chữ `"Trống"` gọn khi không có mục nào.
- **Success criteria:** Mọi unit test web pass, giữ nguyên testid và hành vi core cũ của schedule.
- **Verify:** `pnpm --filter web test` exits 0.

## Verification

- `pnpm --filter web test` exits 0.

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
