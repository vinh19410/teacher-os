---
phase: 2
title: "Phase 2: Server Atomic Rescheduler & Route Integration"
status: pending
priority: P1
effort: "2h"
dependencies: [1]
---

# Phase 2: Server Atomic Rescheduler & Route Integration

## Goal

Cập nhật `applyClassStartDateChange` (`apps/server/src/lib/class-start-date-reschedule.ts`) và `PATCH /api/classes/:id` (`apps/server/src/routes/kernel.ts`) để cho phép sửa `schedule` trước ngày khai giảng thực tế: tối ưu nhánh chỉ đổi giờ (`time`/`dur`), hỗ trợ đổi thứ + giờ bằng two-phase remap `<= 100` binds D1, sửa bug `simulateZoomSyncPlan` để gửi giờ/thời lượng mới lên Zoom API, khóa đúng `todayVN >= startDate`, bảo vệ CAS chống race `<= todayVN`, giữ bất biến `manual` và phân quyền `ta`.

## Target Files

- Modify: `apps/server/src/lib/class-start-date-reschedule.ts`
- Modify: `apps/server/src/routes/kernel.ts`
- Modify: `apps/server/src/edit-class.test.ts`

## Tasks

- [ ] Viết integration tests (Red) trong `apps/server/src/edit-class.test.ts`: cập nhật test #5 và bổ sung 8 kịch bản mới (lớp đã chốt khai giảng đổi chỉ giờ, đổi thứ + giờ, đổi `schedule` + `startDate`, khóa tại `todayVN === startDate` và mở lại sau hoãn `startDate`, lớp `manual`, quyền `ta` `403`, 52 buổi `<= 100` binds, concurrent `Promise.all` với `accept`, lớp 0 buổi có auto-Zoom).
- [ ] Cập nhật `applyClassStartDateChange`: tách `requireNoRealSessionsForSessionsTotal`, kiểm tra `evaluateClassScheduleEditability` (truyền `classSessionDates`), bổ sung `noSessionOnOrBeforeTodaySql` vào CAS Statement 0 chỉ khi `isScheduleChanging && hasRealSessions`, cài đặt nhánh `isTimeOnlyMaterialized` (so sánh `daysChanged` qua `parseStoredSchedule` chuẩn hóa, vẫn chạy `Statement 0b` khi `meetingRows.length > 0`, `UPDATE lesson` kèm `enrollment.status = 'active'`), truyền `time`/`dur` vào Step B Pass 1 `UPDATE lesson`, luôn chạy `simulateZoomSyncPlan` khi `projected` có `isScheduleChanging`, sửa `simulateZoomSyncPlan` dùng `fallbackTime`/`fallbackDur` khi `input.scheduleChanged`, và cập nhật khối `catch` retry trả đúng `"schedule-locked"` khi `isScheduleChanging` bị khóa sau race.
- [ ] Cập nhật `PATCH /api/classes/:id` trong `kernel.ts`: role gate `(startDateChanged || scheduleChanged)`, điều hướng vào `applyClassStartDateChange`, cập nhật copy `scheduleLockedResponse` và `recording-locked`. Giữ nguyên `POST /classes/:id/confirm-opening`.

## Verification

- `pnpm --filter server test -- src/edit-class.test.ts src/confirm-opening.test.ts src/class-status.test.ts src/routes/holidays.test.ts src/routes/zoom-meeting.test.ts && pnpm --filter server check-types`
- `pnpm exec biome check apps/server/src/lib/class-start-date-reschedule.ts apps/server/src/routes/kernel.ts apps/server/src/edit-class.test.ts`
