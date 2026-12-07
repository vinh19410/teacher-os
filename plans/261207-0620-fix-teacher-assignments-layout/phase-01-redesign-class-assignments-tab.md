# Phase 01 — TDD Redesign of `ClassAssignmentsTab`

## Files
- Read: `apps/web/src/components/classes/class-assignments-tab.tsx`, `apps/web/src/components/classes/class-assignments-tab.test.tsx`, `DESIGN.md`
- Modify: `apps/web/src/components/classes/class-assignments-tab.test.tsx`, `apps/web/src/components/classes/class-assignments-tab.tsx`

## Steps
1. **TDD Red:** Thêm test vào `apps/web/src/components/classes/class-assignments-tab.test.tsx` kiểm tra:
   - `<Section>` có `@container` và header wrap ở mọi chiều rộng hẹp (không khóa bởi `max-sm:`).
   - Accordion toggle `<button>` dùng bố cục 2 tầng (`flex-col`, không có `sm:flex-nowrap` / `sm:basis-0`), tiêu đề dùng `break-words` (không `truncate`), metadata hiển thị đầy đủ với `whitespace-nowrap`, thanh progress hiển thị ở mọi kích thước (không `hidden ... sm:block`).
   - `.sub-row` chuyển sang `@xl:flex-row` (không `sm:flex-row`), tên học viên dùng `break-words` (không `truncate`).
   - Thanh thiếu học viên dùng `basis-[12rem]`.
   Chạy `pnpm --filter web exec vitest run src/components/classes/class-assignments-tab.test.tsx` và xác nhận test mới FAIL trước khi sửa code.
2. **TDD Green:** Cập nhật `apps/web/src/components/classes/class-assignments-tab.tsx` theo Target UI Design:
   - `<Section>` dùng `@container p-4 sm:p-5` + header wrap classes, `tabular-nums` cho `#assign-summary`, `shrink-0` cho `#list-assign-btn`.
   - Accordion `<button>` dùng 2 tầng `flex-col` với Tier 1 (SkillIcon + full title + metadata + ChevronDown) và Tier 2 (`StatusTag` + `Tag` buổi + `+ Writing` + progress bar).
   - `.sub-row` dùng `@xl:flex-row` và tên học viên `break-words`.
   - Thanh thiếu học viên dùng `basis-[12rem]`.
3. Chạy lại `class-assignments-tab.test.tsx` và `src/routes/_auth/classes/$classId.test.tsx`, xác nhận 100% pass.

## Verification
- `pnpm --filter web exec vitest run src/components/classes/class-assignments-tab.test.tsx`
- `pnpm --filter web exec vitest run src/routes/_auth/classes/\$classId.test.tsx`
