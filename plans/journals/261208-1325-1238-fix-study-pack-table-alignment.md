# Journal: Sửa lệch cột bảng Self Study Plan trên trang chi tiết lớp (#1238)

- **Date:** 2026-12-08 13:25 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1238](https://github.com/vinh19410/teacher-os/issues/1238)
- **Branch:** `release/1238-fix-study-pack-table-alignment-main` (cherry-pick `0a2d6a55` từ Beta PR `#1239` trên `develop`)
- **Plan:** `plans/261208-1325-fix-study-pack-table-alignment/plan.md`
- **Component:** `apps/web`, `apps/e2e`, `package.json` (`0.0.41` → `0.0.42`), `CHANGELOG.md`
- **Status:** Ready for Official PR (`main`)

## Nguyên nhân gốc rễ

Trong `ClassStudyPackSection` (`apps/web/src/components/classes/class-study-pack-section.tsx`), hàng tiêu đề (`<div>`) và từng hàng bài tập (`<li>`) dùng các CSS Grid độc lập với cột thứ 6 đặt là `auto` (`xl:grid-cols-[minmax(8.5rem,1.1fr)_minmax(10rem,2fr)_5rem_7rem_minmax(8.5rem,1.1fr)_auto]`). Vì chiều rộng cột 6 khác nhau giữa tiêu đề `Kết quả`, nút `Xem kết quả` (`outline`) và nút `Xem danh sách` (`ghost`), phần `4.2fr` còn lại ở mỗi grid độc lập bị chia khác nhau, làm lệch toạ độ X của toàn bộ các cột giữa (`Bài tập`, `Kỹ năng`, `Trạng thái`, `Tiến độ nộp`).

## Thay đổi & Quyết định kỹ thuật

- **Dùng chung 1 CSS Grid + `xl:grid-cols-subgrid`:** Chuyển container bảng (`study-pack-assignments-grid`) thành `xl:grid xl:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto] xl:gap-x-4`, còn header, `<ul>`, và từng `<li>` kế thừa chung track cột qua `xl:col-span-6 xl:grid xl:grid-cols-subgrid`.
- **Giữ nguyên ngữ nghĩa list & tránh bẫy subgrid:** Không đặt `display: contents` trên `<ul>` để bảo toàn ARIA list role và đường kẻ `divide-y`; dùng `gap-y-2 xl:gap-y-0` trên `<li>` để không ghi đè `column-gap` của outer grid; đặt `xl:px-0` trên header/row và dời padding biên vào cột 1 (`pl-3`/`xl:pl-3`) và cột 6 (`pr-3`/`xl:pr-3`).
- **Bảo toàn single-DOM & phòng ngừa hồi quy:** Hai wrapper mobile giữ `xl:contents`, chuỗi tiến độ nộp xuất hiện đúng 1 lần trong DOM, và `apps/e2e/specs/study-pack.spec.ts` đo trực tiếp toạ độ `boundingBox()` trên trạng thái trộn `Xem kết quả` / `Xem danh sách` ở `1440×900` và `1280×800`.

## Beta → Official Promotion

- **Beta (`develop`):** PR `#1239` đã merge tại `0a2d6a55`; `CI` (`48077543011`) và `Deploy Staging` (`48077543049`) đều pass.
- **Official (`main`):** Cherry-pick sạch từ `0a2d6a55` lên `release/1238-fix-study-pack-table-alignment-main` (từ `origin/main`), bump version `0.0.41` → `0.0.42` và cập nhật `CHANGELOG.md`.
