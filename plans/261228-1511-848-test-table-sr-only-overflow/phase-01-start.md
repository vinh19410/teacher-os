---
phase: 1
title: "Chứa sr-only trong wrapper cuộn ngang của TestTable"
status: completed
priority: P2
effort: "30m"
dependencies: []
---

# Phase 1: Chứa `sr-only` trong wrapper cuộn ngang của `TestTable`

## Goal
Ngăn `<span className="sr-only">Thao tác</span>` trong `TestTable` làm tràn `document.documentElement.scrollWidth` trên viewport `<= 768px`, đồng thời giữ nguyên cuộn ngang nội bộ và khả năng đọc màn hình.

## Files to Create / Modify
- Create: `apps/e2e/specs/admin-library-tests-layout.spec.ts`
- Modify: `apps/admin/src/components/library/test-table.tsx`
- Create: `apps/admin/src/components/library/test-table.test.tsx`

## Tasks & Steps

Lệnh chạy spec E2E lẻ (gọi là `SPEC`):
`E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e admin-library-tests-layout`

### Task 1.1 — Red Phase: Tạo Playwright E2E regression spec và chụp ảnh BEFORE
- **Goal:** Tái hiện chính xác lỗi tràn ngang trên `/platform/library/tests` với dữ liệu thật ở `768×1024`, `375×812`, `320×568` và chụp ảnh BEFORE.
- **Target files and symbols:** `apps/e2e/specs/admin-library-tests-layout.spec.ts`.
- **Steps:**
  1. Đăng nhập admin qua `ensureAdminAccount(request)` và `adminSignInViaUi(page)`.
  2. Seed 2 bộ đề thật (`reading` và `listening` có `collection`, `testGroup`, và `runToken` trong `title`) qua `page.request.post("${API_ORIGIN}/api/admin/library/tests", { headers: { Origin: ADMIN_ORIGIN, "Content-Type": "application/json" }, data: ... })` (dọn độc lập từng ID trong `finally` bằng `page.request.delete`).
  3. Mở/reload `${ADMIN_BASE_URL}/library/tests?q=${runToken}`, xác nhận `tbody tr` có đúng 2 dòng.
  4. Lặp 2 theme (`light` → `dark`, chuyển qua switch `"Giao diện tối"`, chờ `aria-checked` + `html.dark` + 2 rAF) ở vòng ngoài × 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×568`) ở vòng trong, dùng `expect.soft(...)`:
     - Khi `E2E_CAPTURE_POT=1`, allowlist `E2E_POT_PHASE` (`"before"` | `"after"`, mặc định `"after"`), resolve `REPORT_DIR` qua `fileURLToPath(new URL("../../../plans/reports", import.meta.url))` + `mkdirSync(..., { recursive: true })`, chụp `fullPage: true` vào `848-test-table-${phase}-${vp}-${theme}.png` trước assertion.
     - Assert `document.documentElement.scrollWidth <= window.innerWidth` (in culprits nếu fail).
     - Assert `columnheader` `"Thao tác"` có count 1 và visible.
     - Assert wrapper không sinh scrollbar dọc ảo (`scrollHeight <= clientHeight + 1`).
     - Với viewport `<= 768px`, assert `wrapper.scrollWidth > wrapper.clientWidth`, cuộn `wrapper.scrollLeft = wrapper.scrollWidth`, assert `wrapper.scrollLeft > 0` và `document.documentElement.scrollWidth <= window.innerWidth`, sau đó reset `wrapper.scrollLeft = 0`.
- **Success criteria:** Ở trạng thái trước khi sửa, `768×1024`, `375×812`, `320×568` fail đúng assertion `scrollWidth <= innerWidth` và ảnh `848-test-table-before-*.png` được lưu.
- **Verify:** `E2E_CAPTURE_POT=1 E2E_POT_PHASE=before <SPEC>` thoát khác `0` do tràn ngang trên viewport `<= 768px` (nếu tất cả pass là sai kỳ vọng).

### Task 1.2 — Green Phase: Sửa `TestTable`, thêm unit test contract và xác minh Gates
- **Goal:** Đặt `relative` trên wrapper `overflow-x-auto` của `TestTable` và khóa regression bằng unit test + E2E xanh.
- **Target files and symbols:**
  - `apps/admin/src/components/library/test-table.tsx` (`TestTable`, dòng 32 wrapper `<div>`)
  - `apps/admin/src/components/library/test-table.test.tsx` (unit test mới)
- **Steps:**
  1. Tại `test-table.tsx:32`, đổi `<div className="overflow-x-auto rounded-lg border">` thành `<div className="relative overflow-x-auto rounded-lg border">`. Giữ nguyên `<th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">` ở dòng 54.
  2. Tạo `test-table.test.tsx` kiểm tra wrapper chứa cả `relative` và `overflow-x-auto`, `<th>` hành động không đặt `relative` và chứa `<span className="sr-only">Thao tác</span>`, cùng các nút `Xuất bản`/`Hạ về nháp`/`Sửa`/`Xóa`.
  3. Chạy `pnpm --filter admin test`, chạy lại `E2E_CAPTURE_POT=1 E2E_POT_PHASE=after <SPEC>`, chạy `pnpm exec biome check .` và `pnpm check-types`.
- **Success criteria:** Unit test, E2E spec (4 viewport × light/dark), biome và typecheck đều xanh; ảnh AFTER lưu vào `plans/reports/848-test-table-after-*.png`.
- **Verify:**
  - `pnpm --filter admin test` thoát `0`.
  - `E2E_CAPTURE_POT=1 E2E_POT_PHASE=after <SPEC>` thoát `0`.
  - `pnpm exec biome check .` thoát `0`.
  - `NODE_OPTIONS=--max-old-space-size=4096 pnpm check-types` thoát `0` (hoặc `admin` + `e2e` + `lms` thoát `0` nếu `server` OOM ở local).

## Regression Gate
- `pnpm --filter admin test`
- `pnpm exec biome check .`
- `NODE_OPTIONS=--max-old-space-size=4096 pnpm check-types`
- `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e admin-library-tests-layout`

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
