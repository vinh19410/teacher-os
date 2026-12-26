---
title: "Cho phép sửa lịch học (thứ & giờ học) trước ngày khai giảng thực tế"
description: "Mở khóa sửa lịch học (days, start, end) trên EditClassModal và PATCH /api/classes/:id cho lớp chưa đến ngày khai giảng thực tế và chưa bắt đầu (kể cả khi đã chốt khai giảng), đồng bộ nguyên tử lesson, holiday_session_shift/cancel, lesson_material, class_assignment và Zoom."
status: completed
priority: P1
effort: "5h"
tags: [classes, schedule, opening-date, tdd]
created: 2026-11-30
---

# Cho phép sửa lịch học (thứ & giờ học) trước ngày khai giảng thực tế

## Overview

Hiện tại, khi lớp đã có học viên ghi danh kích hoạt (`lesson`) hoặc đã tạo buổi học thủ công (`class_session`), cả `PATCH /api/classes/:id` lẫn `EditClassModal` đều khóa toàn bộ trường `Ngày học` (`days`), `Giờ bắt đầu` (`start`), `Giờ kết thúc` (`end`) và `Tổng số buổi` (`sessionsTotal`) với `409 CLASS_SCHEDULE_LOCKED` — ngay cả khi lớp mới chốt khai giảng và **chưa đến ngày khai giảng thực tế**.

Kế hoạch này kế thừa hạ tầng đồng bộ nguyên tử của #985 (`@teacher-os/api/class-start-date` và `applyClassStartDateChange`) để mở khóa chỉnh sửa **`schedule` (thứ trong tuần + giờ bắt đầu/kết thúc)** trên `EditClassModal` (`PATCH /api/classes/:id`) khi lớp chưa đến ngày khai giảng thực tế và chưa bắt đầu học, đồng thời giữ nguyên mọi bất biến về `sessionsTotal`, quyền `ta`, đồng bộ D1 atomic (`<= 100` binds), Zoom API và chế độ lớp thủ công (`manual`).

## Confirmed Product Decisions (A1–A4)

1. **A1 (Phạm vi trường mở khóa):** Mở khóa **cả `Ngày học` (`days`) và `Giờ bắt đầu` / `Giờ kết thúc` (`start`, `end`)**; **giữ khóa `Tổng số buổi` (`sessionsTotal`)** khi lớp đã có buổi học thực tế (`lesson` hoặc `class_session`).
2. **A2 (Mốc khóa "chưa đến ngày khai giảng thực tế"):**
   - Lớp **0 buổi thực tế** (`lesson.length === 0 && classSession.length === 0`): luôn cho phép sửa `schedule` tự do như cũ.
   - Lớp **đã có buổi thực tế** (`hasRealSessions`): cho phép sửa `schedule` khi VÀ CHỈ KHI:
     1. Lớp chưa bắt đầu học (vượt qua `evaluateClassStartDateEditability`: không có `lesson` `completed`/`absent`/có `attendance`/`attendanceNote` khác rỗng/`cancelled` ngoài `holiday_session_cancel`; không `legacy-undated`; lớp `auto` có `schedule` parse được, `1 <= sessionsTotal <= 52`, đồ thị `holidayShifts` acyclic nhất quán, các enrollment đồng bộ tập ngày gốc), **VÀ**
     2. `startDate` hợp lệ dạng ISO (`parseStartDateStrict`) và **`todayVN < startDate`** (chưa đến ngày khai giảng thực tế; nếu `todayVN >= startDate` hoặc rỗng/legacy thì khóa với lý do `"opening-date-reached"`), **VÀ**
     3. Không có dòng `lesson` đang hoạt động (`status !== "holiday" && status !== "cancelled"` và có `date`) hoặc dòng `class_session` nào có `date <= todayVN` (nếu có → khóa với lý do `"class-started"`).
   - Trạng thái đã chốt khai giảng (`openingConfirmedAt != null` / `openingAnnouncementVersion > 0`) không khóa thêm việc sửa lịch học.
3. **A3 (Màn hình UI):** **Chỉ mở khóa ở modal «Chỉnh sửa lớp học» (`EditClassModal`, gọi `PATCH /api/classes/:id`)**; không sửa `ConfirmOpeningModal` / `POST /api/classes/:id/confirm-opening`. Không tự gửi email/thông báo khi lưu ở `EditClassModal`; hiển thị ghi chú nhắc mở «Thông báo khai giảng» nếu lớp đã từng chốt khai giảng và giáo viên vừa sửa `schedule` hoặc `startDate`.
4. **A4 (Lớp lịch thủ công `manual`):** Khi chưa đến ngày khai giảng thực tế và chưa bắt đầu, cho phép cập nhật `class.schedule` hiển thị (làm mặc định cho buổi thêm mới), **giữ nguyên ngày và giờ của các `class_session` và `lesson` thủ công đã tạo trước đó** (không gọi Zoom `updateMeeting` cho buổi thủ công).
5. **Phân quyền `ta`:** Nhất quán với #985, chặn vai trò `ta` sửa `schedule` trên `PATCH /api/classes/:id` (`403 FORBIDDEN` qua `canManageClassStatusInKernel`) và khóa control `Ngày học` / `Giờ bắt đầu` / `Giờ kết thúc` trên `EditClassModal` khi `!canEditSchedule`.

## Explicit Non-Goals

- Không mở khóa `sessionsTotal` hay thay đổi cấu trúc giáo trình khi đã có buổi học thực tế.
- Không sửa `ConfirmOpeningModal` hoặc `POST /api/classes/:id/confirm-opening`.
- Không ghi đè ngày/giờ các `class_session` và `lesson` của lớp `manual` đã tạo thủ công.
- Không tự động gửi email hoặc `schedule_changed` notification từ `EditClassModal`.

## Architecture / Flow

```mermaid
flowchart TD
    UI["EditClassModal (PATCH /api/classes/:id)"] --> Eval["@teacher-os/api: evaluateClassScheduleEditability()"]
    Eval -->|"0 buổi thực tế"| Free["Mở khóa hoàn toàn schedule + sessionsTotal + startDate"]
    Eval -->|"Chưa đến startDate & chưa bắt đầu"| Server["applyClassStartDateChange()"]
    Server -->|"Manual class"| Manual["CAS update class.schedule only; giữ nguyên class_session & lesson"]
    Server -->|"Auto: chỉ đổi giờ (days & startDate không đổi)"| TimeOnly["CAS + 1 UPDATE lesson (time, dur) giữ nguyên holiday/topic + Zoom updateMeeting"]
    Server -->|"Auto: đổi days hoặc startDate"| FullResched["Atomic db.batch: CAS -> unwind holidays -> 2-phase CASE remap (date, day, time, dur) -> re-apply holidays -> Zoom sync"]
    Eval -->|"todayVN >= startDate hoặc đã bắt đầu"| Locked["409 CLASS_SCHEDULE_LOCKED + khóa UI"]
```

## Phases

| Phase | Name | Status |
|---|---|---|
| 1 | [Phase 1: Shared Domain Contracts & `evaluateClassScheduleEditability`](./phase-01-shared-domain.md) | Done |
| 2 | [Phase 2: Server Atomic Rescheduler & `PATCH /classes/:id`](./phase-02-server-rescheduler.md) | Done |
| 3 | [Phase 3: Web UI, Tests, E2E & POT Verification](./phase-03-web-ui-and-verification.md) | Done |

## Acceptance Criteria

- [x] `evaluateClassScheduleEditability` tại `@teacher-os/api/class-start-date` là nguồn chân lý duy nhất cho server và web: cho phép sửa `schedule` khi 0 buổi thực tế, hoặc khi chưa bắt đầu và `todayVN < startDate` và không có buổi hoạt động `<= todayVN`; khóa đúng lý do (`opening-date-reached`, `class-started`, `legacy-undated`, `invalid-schedule`).
- [x] `PATCH /api/classes/:id` cho phép sửa `schedule` (kể cả lớp đã chốt khai giảng) khi chưa đến ngày khai giảng thực tế, chặn `ta` (`403 FORBIDDEN`), khóa `409 CLASS_SCHEDULE_LOCKED` khi đến ngày khai giảng hoặc đã bắt đầu hoặc khi sửa `sessionsTotal` sau khi có buổi thực tế.
- [x] Lớp `auto` đổi chỉ giờ học cập nhật nguyên tử `class.schedule`, `lesson.time`/`dur` (cho các enrollment `active`, giữ nguyên buổi bù/topic/tài liệu) và gọi Zoom `updateMeeting` với giờ & thời lượng mới.
- [x] Lớp `auto` đổi thứ trong tuần (hoặc đổi đồng thời `schedule` + `startDate`) dời nguyên tử toàn bộ `lesson` (`date`, `day`, `time`, `dur`), `holiday_session_shift`/`cancel`, `lesson_material`, `class_assignment.sessionDate`, `class_session_meeting` (mọi câu SQL `<= 100` binds D1) và đồng bộ Zoom API với giờ/thời lượng mới.
- [x] Lớp `manual` chưa đến ngày khai giảng thực tế chỉ cập nhật `class.schedule` hiển thị, giữ nguyên `class_session` và `lesson` thủ công.
- [x] `EditClassModal` mở khóa `Ngày học`, `Giờ bắt đầu`, `Giờ kết thúc` khi `scheduleLocked === false`, giữ khóa `Tổng số buổi`, hiển thị cảnh báo trùng lịch realtime, nhắc mở «Thông báo khai giảng» nếu lớp đã chốt khai giảng, và khóa cho vai trò `ta`.
- [x] Tất cả local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm test`), spec E2E `edit-class.spec.ts` và kiểm chứng ảnh 3 viewport × light/dark đều xanh.

## Validation & Red-Team Log

### Session — 2026-11-30 (Subagent `code-reviewer` fresh context)
- **Findings:** 1 Critical, 6 High, 4 Medium (tất cả đã được tiếp thu và cập nhật vào Phase 1–3).
- **Critical:** Prop `scheduleLocked` trên `EditClassModal` bắt buộc fallback `scheduleLocked ?? hasRealSessions` (không fallback sang `startDateLocked`) và chỉ gửi `payload.schedule` khi `hasRealSessions && scheduleChanged` để giữ tương thích ngược với unit tests hiện hữu.
- **High:**
  1. `evaluateClassScheduleEditability` phải nhận `todayVN` và `classSessionDates`, chỉ mở tự do khi `lessons.length === 0 && classSessionDates.length === 0`.
  2. Chốt reason `"class-started"` khi `todayVN < startDate` nhưng đã có buổi `lesson`/`class_session` `<= todayVN`, và `"opening-date-reached"` khi `todayVN >= startDate` hoặc `startDate` rỗng/invalid.
  3. Statement 0 CAS chỉ áp `noSessionOnOrBeforeTodaySql` khi `isScheduleChanging && hasRealSessions` (không áp cho lớp 0 buổi); nhánh `isTimeOnlyMaterialized` vẫn chạy `Statement 0b` khi `meetingRows.length > 0` chống race `moveDate` với Zoom.
  4. Cập nhật cả nhánh `catch` retry trong `applyClassStartDateChange` để trả `"schedule-locked"` (thay vì `"start-date-locked"`) khi `isScheduleChanging` thất bại sau race.
  5. So sánh `daysChanged` bằng `parseStoredSchedule` đã chuẩn hóa (sort `days`).
  6. `EditClassModal`: tính `scheduleConflicts` từ draft `days`/`startTime`/`endTime` khi `!effectiveScheduleLocked && scheduleChanged`, và bổ sung `prevScheduleLockedRef` reset draft khi bị lock sau 409 refresh.
- **Medium:** Trần D1 tối đa `94 <= 100` binds ở Step B Pass 1 (cập nhật JSDoc `LESSON_REMAP_CHUNK`), giữ các substring test đang assert trong `use-kernel-form-submit.ts` & `EditClassModal`, giữ `EXISTS (... enrollment.status = 'active')` trong mọi `UPDATE lesson`.
