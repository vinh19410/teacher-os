---
title: "feat(attendance,schedule,classes): làm rõ nút Tạo Zoom tự động, Thêm buổi thủ công, chia khung Lịch ngày và điểm danh vắng 3 lựa chọn (#948)"
description: "Làm rõ nhãn 2 nút tab Buổi học, tái cấu trúc Lịch Ngày theo 3 khung giờ (Sáng/Trưa-Chiều/Tối) kèm thu gọn khoảng trống View Ngày/Tuần, và hoàn thiện 3 lựa chọn điểm danh vắng (Vắng dời buổi hạn mức 3 + tự thêm buổi cuối khóa, Vắng không bù, Bảo lưu buổi)."
status: completed
priority: P1
effort: "1d"
issue: 948
branch: vinh19410/l-ch-v-l-p-h-c-l-m-r-n-t-t-o-zoom-h-ng-lo-t-th-m
tags: [attendance, schedule, classes, student, d1, migration, advice]
created: 2026-12-01
---

# feat(attendance,schedule,classes): Issue #948 — Lịch, Buổi học & Điểm danh vắng 3 lựa chọn

## Outcome

- Giáo viên nhìn vào tab **Buổi học** của lớp hiểu ngay chức năng của 2 nút: **Tạo link Zoom tự động** (hiển thị số buổi Online thiếu Zoom và mô tả rõ chạy nền tạo link cho các buổi đã chốt lịch) và **+ Thêm buổi thủ công** (kèm mô tả dùng cho buổi riêng lẻ/phụ đạo ngoài lịch cố định).
- Trang **Lịch dạy** (`/schedule`) ở view **Ngày** được tổ chức thành 3 khung giờ **Sáng (< 12:00)** · **Trưa / Chiều (12:00–17:59)** · **Tối (≥ 18:00)**, thẻ ca hiển thị thông tin hữu ích (sĩ số, hình thức, thời lượng, trạng thái điểm danh, Zoom), và khoảng trống thừa ở cả view Ngày & Tuần được thu gọn hợp lý mà không phá grid 7 cột.
- Điểm danh trên cả 3 màn hình (`/attendance`, tab Buổi học của lớp cho cả 1:1 & nhóm, và popup ca học `/schedule`) hỗ trợ đủ **3 lựa chọn vắng** (`Vắng dời buổi` ≤ 3 buổi/enrollment tự thêm 1 buổi cuối khóa, `Vắng không bù` trừ 1 buổi, `Bảo lưu buổi` không trừ buổi và không tính hạn mức 3), đồng bộ bộ đếm ở giáo viên lẫn Student Portal.

## Advisor Scope Lock

- **Locked Scope:**
  - `packages/db`: thêm bảng `attendance_absence_shift` (kèm unique `(source_lesson_id)`, `(makeup_lesson_id)`, `(enrollment_id, makeup_date)`) và migration `0109_attendance_absence_shift.sql`.
  - `packages/api`: thêm `"excused_shift"` vào `ATTENDANCE_STATUSES`, hằng `EXCUSED_SHIFT_QUOTA = 3`, `singleLessonAttendanceSaveSchema`, optional `?v=2` fields trên `/daily` & `/overdue`, `absenceShifts` trên `KernelSnapshot`, student-safe fields (`attendance`, `absenceShiftedToDate`, `makeupFromDate`) trên `studentClassLessonSchema`, và pure planner `packages/api/src/absence-shift.ts`.
  - `apps/server`: shared atomic `applyAttendanceChanges` (`db.batch` + NOT NULL guards + idempotent re-save + retry), `PUT /api/lessons/:id/attendance`, `?v=2` gate ở `/daily` & `/overdue`, `absenceShifts` trong `/api/kernel`, 5 tích hợp bắt buộc (`holidays.ts` Apply/Undo 2-way guard, `sessionPackage.total` manual recount, `moveDate`, `DELETE /enrollments/:id`, chặn hủy/xóa trực tiếp buổi bù), và đồng bộ `routes/student.ts` (tuyệt đối không lộ `attendanceNote`).
  - `apps/web`: sửa `ATTENDANCE_VALUES` ở `lessons.ts`, `OPTIONAL_SNAPSHOT_COLLECTION_KEYS` ở `kernel.ts`, `?v=2` ở `daily-attendance.ts`, `sessionsElapsed` ở `classes.ts`, manual merge & `sessionAttendanceTally` ở `class-sessions.ts`; nâng cấp `AttendanceStatusPicker` (5 lựa chọn + `X/3` `aria-hidden` + khóa ở `3/3`), `/attendance`, `ClassSessionsSection` + `SessionAttendanceModal` (cả 1:1 & nhóm), `ClassSessionModal`, `ScheduleDayView` (3 khung giờ + metadata), `ScheduleWeekView` (thu gọn khoảng trống), và làm rõ 2 nút tab Buổi học + `AddClassSessionModal`.
  - `apps/student`: đồng bộ `computeRingStats` (loại `excused_shift` gốc khỏi mẫu số) và nhãn trạng thái/badge buổi bù trên `ClassLessonList` & `StudentScheduleView`.
  - Tests & Ship Beta: cập nhật/thêm unit/integration tests, chạy E2E lẻ mục tiêu (port `8100–8105`), kiểm tra 3 viewport + 320px Light/Dark, chụp ảnh POT, review cục bộ, đồng bộ docs, mở PR vào `develop`, review/fix/reply, merge, canh CI staging xanh và đăng POT + Kongming assessment lên `#948`.
- **Explicit Non-Goals:**
  - Không bỏ chọn kỹ năng lẻ trong `AddClassModal` / `EditClassModal`.
  - Không mở nút thêm buổi cho lớp đã gắn giáo trình.
  - Không gọi Zoom API tạo phòng ngay trong luồng lưu điểm danh.
  - Không expose `attendanceNote` sang Student Portal (`/api/student/*`).
  - Không chạy full E2E suite ở local.

## Architecture / Flow

```mermaid
flowchart TD
    UI["3 Màn Điểm Danh (/attendance, ClassSessionsSection, ClassSessionModal)"] -->|PUT /sessions/:date/attendance hoặc /lessons/:id/attendance| Engine["applyAttendanceChanges (db.batch + NOT NULL guards)"]
    Engine -->|excused_shift & used < 3| Planner["planAbsenceMakeupSlot (skip holidays & occupied)"]
    Planner -->|INSERT makeup lesson + shift| DB[("D1: lesson + attendance_absence_shift")]
    Engine -->|reverse_shift & untouched & no live R2| Cleanup["DELETE shift + DELETE makeup lesson"]
    DB --> Snapshot["GET /api/kernel (?absenceShifts) & GET /api/attendance/* (?v=2)"]
    DB --> Student["GET /api/student/* (không AttendanceNote, giữ nguyên mẫu số)"]
    Holidays["holidays.ts Apply/Undo"] <-->|In-place shift / NOT EXISTS guard| DB
```

## Acceptance Criteria

- [x] Hai nút trong tab Buổi học của lớp có tên và mô tả rõ chức năng (`Tạo link Zoom tự động` kèm số buổi thiếu, `+ Thêm buổi thủ công` kèm mô tả 1 dòng + phụ đề modal).
- [x] Trang Lịch (`/schedule`) view Ngày chia 3 khung `Sáng (< 12:00)`, `Trưa / Chiều (12:00–17:59)`, `Tối (≥ 18:00)` với thông tin ca đầy đủ; view Tuần & Ngày thu gọn khoảng trống thừa.
- [x] Điểm danh vắng có đủ 3 lựa chọn (`Vắng dời buổi` ≤ 3 buổi/enrollment tự thêm buổi cuối khóa, `Vắng không bù` trừ 1 buổi, `Bảo lưu buổi` không trừ & không tính hạn mức 3) hoạt động nhất quán trên `/attendance`, tab Buổi học lớp (1:1 & nhóm), popup `/schedule` và Student Portal.
- [x] Không lỗi deploy skew (`.strict()` + `?v=2`), không va chạm Holiday Apply/Undo, không phình `sessionPackage.total` trên lớp manual, không lộ `attendanceNote` sang học viên.
- [x] Kiểm tra 3 viewport (`1440×900`, `768×1024`, `375×812`) + `320px` Light/Dark; `pnpm exec biome check .`, `pnpm check-types`, unit/integration tests và E2E lẻ mục tiêu đều pass; POT & Kongming review được đăng lên `#948` và staging deploy xanh.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Schema, Migration 0109, Contracts & Pure Planner](./phase-01-schema-contracts-planner.md) | Completed |
| 2 | [Phase 2: Server Atomic Attendance Engine & Integrations](./phase-02-server-attendance-engine-and-integrations.md) | Completed |
| 3 | [Phase 3: Teacher Web UI — Attendance, Schedule & Class Buttons](./phase-03-web-attendance-schedule-and-class-buttons.md) | Completed |
| 4 | [Phase 4: Student Portal Sync & Targeted E2E](./phase-04-student-portal-and-tests.md) | Completed |
| 5 | [Phase 5: Verify Gates, POT, Review, Docs & Ship Beta](./phase-05-verify-pot-review-and-ship-beta.md) | Completed |
