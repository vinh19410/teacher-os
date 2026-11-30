---
phase: 1
title: "Phase 1: Shared Domain Contracts & Pure Helpers"
status: pending
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Shared Domain Contracts & Pure Helpers

## Goal

Bổ sung hàm thuần `evaluateClassScheduleEditability` vào `@teacher-os/api/class-start-date` dùng chung cho server và web, cập nhật JSDoc hợp đồng ở `contracts.ts` và `planUnstartedStartDateShift`, kèm unit test TDD đầy đủ.

## Target Files

- Modify: `packages/api/src/class-start-date.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/class-start-date.test.ts`

## Tasks

- [ ] Viết TDD unit tests (Red) cho `evaluateClassScheduleEditability` (nhận `todayVN` và `classSessionDates`; chỉ mở tự do khi `lessons.length === 0 && classSessionDates.length === 0`; `auto` trước ngày khai giảng; `startDate === todayVN` / `startDate < todayVN` → `"opening-date-reached"`; buổi `<= todayVN` khi `todayVN < startDate` → `"class-started"`; buổi đã bắt đầu → `"class-started"`; holiday shift/cancel; legacy/invalid schedule; `manual` trước/tại ngày khai giảng) và `planUnstartedStartDateShift` khi đổi `newSchedule` ở chế độ `materialized`.
- [ ] Cài đặt `ScheduleLockReason`, `ClassScheduleEditability`, `evaluateClassScheduleEditability` trong `packages/api/src/class-start-date.ts`, đồng thời cập nhật JSDoc của `LESSON_REMAP_CHUNK` (`<= 94 <= 100` binds khi kèm `time`/`dur`) và `planUnstartedStartDateShift`.
- [ ] Cập nhật JSDoc ở `packages/api/src/contracts.ts` cho `CLASS_ERROR_CODES.SCHEDULE_LOCKED` và `classUpdateSchema`.

## Verification

- `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types`
- `pnpm exec biome check packages/api/src/class-start-date.ts packages/api/src/class-start-date.test.ts packages/api/src/contracts.ts`
