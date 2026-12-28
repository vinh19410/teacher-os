# 2026-12-28 — Sửa tràn ngang do `sr-only` trong `TestTable` (#848)

## Hiện tượng
Trên trang `/platform/library/tests` của cổng Admin, khi bảng danh sách bộ đề có dữ liệu, `document.documentElement.scrollWidth` vượt `window.innerWidth` trên các viewport `<= 768px` (đo thực tế trên Chromium: `961/768`, `705/375`, `705/320` ở cả light và dark), tạo khoảng trắng cuộn ngang ở mép phải toàn trang.

## Nguyên nhân gốc
- `apps/admin/src/components/library/test-table.tsx:32` đặt `<div className="overflow-x-auto rounded-lg border">` không có `position: relative`.
- Cột cuối (`:54-56`) chứa `<span className="sr-only">Thao tác</span>` (`position: absolute` không có `top`/`left`, dùng static position tại `<th>` cuối).
- Do không có containing block định vị bên trong vùng `overflow-x-auto`, phần tử `.sr-only` định vị theo Initial Containing Block bên ngoài scroll container, thoát khỏi clipping của `overflow-x-auto` và kéo rộng `document.documentElement.scrollWidth`.

## Quyết định kỹ thuật
- Chọn đặt `relative` **duy nhất trên wrapper `<div>`** (`<div className="relative overflow-x-auto rounded-lg border">`), không đặt `relative` lên `<th>` để tránh lỗi render viền với `border-collapse` trên Firefox/Safari, đồng thời đồng bộ quy ước `apps/web/src/components/ui/data-table.tsx:21` và bảo vệ mọi `.sr-only` tương lai trong bảng.
- Giữ phạm vi khóa chặt vào `TestTable`; `CountTable` (`apps/admin/src/components/org-merge/merge-details.tsx:138-140`) nằm ngoài phạm vi #848.

## Bằng chứng kiểm chứng
- **Red Phase (trước sửa):** `768×1024` = `961/768`, `375×812` = `705/375`, `320×568` = `705/320` (light & dark), culprit `span.sr-only`.
- **Green Phase (sau sửa):** `1440×900` = `1440/1440`, `768×1024` = `768/768`, `375×812` = `375/375`, `320×568` = `320/320` (light & dark); wrapper cuộn ngang nội bộ hoạt động (`scrollLeft > 0`), không sinh scrollbar dọc ảo (`h=346/346`), giữ nguyên `columnheader` `"Thao tác"`.
- **Gates:** `pnpm --filter admin test` (39 files, 528 tests pass), `pnpm exec biome check .` (0 lỗi), `pnpm check-types` (15/15 gói đạt), `admin-library-tests-layout.spec.ts` xanh.
