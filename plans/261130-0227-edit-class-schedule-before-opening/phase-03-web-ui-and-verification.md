---
phase: 3
title: "Phase 3: Web UI, Tests, E2E & POT Verification"
status: pending
priority: P1
effort: "2h"
dependencies: [1, 2]
---

# Phase 3: Web UI, Tests, E2E & POT Verification

## Goal

Mở khóa `Ngày học`, `Giờ bắt đầu`, `Giờ kết thúc` trên `EditClassModal` và `$classId.tsx` theo `evaluateClassScheduleEditability` khi chưa đến ngày khai giảng thực tế (khóa `Tổng số buổi` và vai trò `ta`), cập nhật thông báo lỗi và auto-refresh trong `use-kernel-form-submit.ts`, viết đầy đủ component/route/E2E tests và chụp ảnh kiểm chứng 3 viewport × light/dark.

## Target Files

- Modify: `apps/web/src/lib/use-kernel-form-submit.ts`
- Modify: `apps/web/src/routes/_auth/classes/$classId.tsx`
- Modify: `apps/web/src/components/modals/edit-class-modal.tsx`
- Modify: `apps/web/src/components/modals/edit-class-modal.test.tsx`
- Modify: `apps/web/src/routes/_auth/classes/$classId.test.tsx`
- Modify: `apps/e2e/specs/edit-class.spec.ts`

## Tasks

- [ ] Viết TDD tests (Red) cho `edit-class-modal.test.tsx` và `$classId.test.tsx`.
- [ ] Cập nhật `use-kernel-form-submit.ts` (giữ substring test hiện có + auto-refresh khi `SCHEDULE_LOCKED`), `$classId.tsx` (truyền `scheduleLocked`, `scheduleLockReason`, `canEditSchedule`), `edit-class-modal.tsx` (`rawScheduleLocked = scheduleLocked ?? hasRealSessions`, `canEditSchedule ?? canEditStartDate`, `prevScheduleLockedRef` reset sau 409, omit `schedule` khi `hasRealSessions && !scheduleChanged`, `scheduleConflicts` theo draft mới, giữ substring tương thích test cũ, dùng token `DESIGN.md`).
- [ ] Cập nhật `apps/e2e/specs/edit-class.spec.ts` và chạy spec E2E lẻ kèm `CAPTURE_POT=1` (port 8100–8105), kiểm tra ảnh 3 viewport × light/dark + 320px reflow.
- [ ] Chạy đủ local gates: `pnpm exec biome check . && pnpm check-types && pnpm test`.

## Verification

- `pnpm exec biome check . && pnpm check-types && pnpm test`
- `CAPTURE_POT=1 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/edit-class.spec.ts`
