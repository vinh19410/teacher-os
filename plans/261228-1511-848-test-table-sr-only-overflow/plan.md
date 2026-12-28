---
title: "fix(admin): bọc vùng cuộn ngang TestTable bằng relative để chặn sr-only gây tràn ngang"
description: "Thêm relative vào wrapper overflow-x-auto của TestTable để chứa phần tử sr-only Thao tác, chấm dứt tràn ngang trên viewport <= 768px."
status: completed
priority: P2
effort: 30m
issue: 848
branch: fix/848-test-table-sr-only-overflow
tags: [admin, bugfix, responsive, a11y]
created: 2026-12-28
---

# Plan: Chặn `sr-only` trong `TestTable` gây tràn ngang trên viewport <= 768px

## Outcome
Trang `/platform/library/tests` trên Admin không còn tràn ngang toàn trang (`document.documentElement.scrollWidth <= window.innerWidth`) ở các viewport `1440×900`, `768×1024`, `375×812` và `320×568` (cả light lẫn dark), đồng thời bảng vẫn cuộn ngang nội bộ bình thường và giữ nguyên nhãn đọc màn hình `Thao tác` trên cột cuối.

## Nguyên nhân
- `apps/admin/src/components/library/test-table.tsx:32`: wrapper `<div className="overflow-x-auto rounded-lg border">` không có `position: relative`.
- `apps/admin/src/components/library/test-table.tsx:54-56`: `<th scope="col" className="whitespace-nowrap px-3 py-2 font-medium"><span className="sr-only">Thao tác</span></th>`.
- `.sr-only` của Tailwind v4 đặt `position: absolute` không có `top`/`left` (dùng static position tại cột `<th>` cuối cùng). Vì không có containing block định vị nào bên trong vùng `overflow-x-auto`, phần tử `.sr-only` định vị theo Initial Containing Block bên ngoài scroll container, nên không bị clip và đẩy `document.documentElement.scrollWidth` vượt `window.innerWidth` (`256px` sidebar + `528px` = `784px` ở `768px`; `528px` ở `375px` và `320px`).

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Chứa sr-only trong wrapper cuộn ngang của TestTable](./phase-01-start.md) | Completed |

## Acceptance Criteria
- [x] Trên `/platform/library/tests` có dữ liệu thật (`>= 2` bộ đề `reading`/`listening`), `document.documentElement.scrollWidth <= window.innerWidth` ở cả `1440×900`, `768×1024`, `375×812`, `320×568` (light và dark).
- [x] Ở viewport hẹp (`<= 768px`), wrapper của `TestTable` vẫn cuộn ngang nội bộ (`scrollWidth > clientWidth`, đặt `scrollLeft > 0` thành công) mà không làm tràn trang và không sinh thanh cuộn dọc ảo (`scrollHeight <= clientHeight + 1`).
- [x] Cột cuối giữ nguyên accessible name `"Thao tác"` (`columnheader`).
- [x] Spec E2E mới `apps/e2e/specs/admin-library-tests-layout.spec.ts` đỏ trước khi sửa (tái hiện tràn ngang: `961/768`, `705/375`, `705/320`) và xanh sau khi sửa (`768/768`, `375/375`, `320/320`); unit test `test-table.test.tsx` khóa contract wrapper `relative overflow-x-auto`.

## Advisor Scope Lock (`--advice`)
- **Locked Scope:**
  - `apps/admin/src/components/library/test-table.tsx` (dòng 32: chỉ thêm `relative` vào wrapper `<div>`, không thêm `relative` lên `<th>`).
  - `apps/admin/src/components/library/test-table.test.tsx` (unit contract guard mới).
  - `apps/e2e/specs/admin-library-tests-layout.spec.ts` (Playwright E2E regression spec mới, gate chụp ảnh POT qua `E2E_CAPTURE_POT=1`).
  - `plans/reports/848-*.png`, `CHANGELOG.md`, journal và plan files.
- **Explicit Non-Goals:**
  - `CountTable` trong `apps/admin/src/components/org-merge/merge-details.tsx:138-140` (`<caption className="sr-only">` ở góc trên-trái, thuộc domain `org-merge`, ngoài phạm vi #848).
  - Các `overflow-x-auto` khác ngoài `TestTable`, refactor `AdminShell`/`ChipFilter`/`PaginationBar`.
  - `pnpm design:compare` (N/A vì `screens.json` không có màn `/platform/*`) và `/ak-docs update` (không đổi public contract).

## Validation Log
- Đối chiếu nguồn: `test-table.tsx:32` và `:54-56` khớp hoàn toàn với issue #848 và phân tích containing block.
- Kongming Checkpoint 1 (Investigation & Scope Lock): **GO** — chọn đặt `relative` duy nhất trên wrapper `<div>` (tránh glitch `border-collapse` của `position: relative` trên `<th>` ở Gecko/WebKit, đồng bộ với `apps/web/src/components/ui/data-table.tsx:21` và `apps/student/src/components/class/class-assignment-table.tsx:50`).
- `ak plan validate plans/261228-1511-848-test-table-sr-only-overflow`: `[OK]`.

## Red Team Review
- Kongming Checkpoint 2 (Plan Validation & Red-Team): **CONDITIONAL → GO** sau khi tiếp nhận đầy đủ 5 điểm tinh chỉnh:
  1. Dùng `page.request.post/delete` (cùng cookie jar của `adminSignInViaUi`) + `Origin: ADMIN_ORIGIN`, gắn `runToken` vào tiêu đề và xóa độc lập từng ID trong `finally`.
  2. Dùng `expect.soft(...)` trong vòng lặp 2 theme (vòng ngoài) × 4 viewport để Red Phase đo và chụp đủ mọi viewport thay vì dừng sớm ở lần fail đầu tiên.
  3. Resolve `REPORT_DIR` bằng `fileURLToPath(new URL("../../../plans/reports", import.meta.url))` + `mkdirSync`, allowlist `E2E_POT_PHASE` (`"before"` | `"after"`), chụp `fullPage: true`.
  4. Mock `@tanstack/react-router` trong `test-table.test.tsx` và assert bằng `classList.contains(...)`.
  5. Ghi rõ dẫn chiếu `apps/web/src/components/ui/data-table.tsx:21`.

<!-- slug: 848-test-table-sr-only-overflow -->
