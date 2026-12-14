---
title: "Phase 2: Web UI Modals, Unit Tests & E2E POT"
status: pending
---

# Phase 2: Web UI Modals, Unit Tests & E2E POT

## Files
- `apps/web/src/components/classes/class-study-pack-section.tsx` (modify)
- `apps/web/src/routes/_auth/classes/$classId.tsx` (modify)
- `apps/web/src/components/study-packs/assign-pack-to-class-modal.tsx` (modify)
- `apps/web/src/components/classes/class-study-pack-section.test.tsx` (modify)
- `apps/web/src/components/study-packs/assign-pack-to-class-modal.test.tsx` (modify)
- `apps/web/src/routes/_auth/classes/$classId.test.tsx` (modify)
- `apps/e2e/specs/study-pack.spec.ts` (modify)

## Requirements
- [x] Export `formatStudyPackStartDateHint` và cập nhật `ClassStudyPackSection` nhận `classStartDate?: string`, prefill ngày mặc định và hiển thị `help={startDateHint}` (giữ `<Input type="date">`).
- [x] Truyền `classStartDate={cls.startDate}` từ `$classId.tsx` sang `ClassStudyPackSection`.
- [x] Cập nhật `AssignPackToClassModal` prefill theo `activeClasses[0]?.startDate`, đồng bộ khi `activeClasses` tới async hoặc đổi dropdown lớp (dùng `dateInputResetKey` và `hasUserEditedStartDateRef` để reset draft lỗi mà không đè thao tác tay).
- [x] Bổ sung unit tests cho `ClassStudyPackSection`, `AssignPackToClassModal`, `$classId.test.tsx` và E2E case kiểm chứng cả 2 modal trên lớp khai giảng Thứ Bảy + chụp ảnh POT 3 viewport + light/dark.

## Verification
- `pnpm --filter web test src/components/classes/class-study-pack-section.test.tsx src/components/study-packs/assign-pack-to-class-modal.test.tsx src/routes/_auth/assignments/packs/\$packId.test.tsx src/routes/_auth/classes/\$classId.test.tsx`
- `CAPTURE_POT_ISSUE=<ISSUE_NUM> E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/study-pack.spec.ts`
