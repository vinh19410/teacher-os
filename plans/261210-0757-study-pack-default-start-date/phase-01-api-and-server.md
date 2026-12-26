---
title: "Phase 1: Pure Helper, API Contract & Server Default"
status: in_progress
---

# Phase 1: Pure Helper, API Contract & Server Default

## Files
- `packages/api/src/study-pack-start-date.ts` (create)
- `packages/api/src/study-pack-start-date.test.ts` (create — TDD first)
- `packages/api/src/contracts.ts` (modify `assignStudyPackSchema`)
- `apps/server/src/study-pack-migration.test.ts` (modify)
- `apps/server/src/lib/study-pack-assign.ts` (modify `AssignStudyPackParams`, `assignStudyPackToClass`)
- `apps/server/src/lib/study-pack-assign.test.ts` (modify)
- `apps/server/src/routes/study-pack.test.ts` (modify)

## Requirements
- [x] Viết test trước trong `packages/api/src/study-pack-start-date.test.ts` kiểm 7 thứ trong tuần, đẩy Chủ Nhật sang Thứ Hai, biên tháng/năm/năm nhuận, whitespace, và fallback hôm nay (kể cả khi hôm nay là Chủ Nhật).
- [x] Implement `resolveDefaultStudyPackStartDate` trong `packages/api/src/study-pack-start-date.ts`.
- [x] Cho phép `startDate` optional trong `assignStudyPackSchema` (`packages/api/src/contracts.ts`) và kiểm tra trong `apps/server/src/study-pack-migration.test.ts`.
- [x] Cập nhật `assignStudyPackToClass` (`apps/server/src/lib/study-pack-assign.ts`) select `classTable.startDate` và resolve mặc định khi `params.startDate` vắng mặt; bổ sung test vào `study-pack-assign.test.ts` và `study-pack.test.ts`.

## Verification
- `pnpm --filter @teacher-os/api test`
- `pnpm --filter server test src/lib/study-pack-assign.test.ts src/routes/study-pack.test.ts src/study-pack-migration.test.ts`
