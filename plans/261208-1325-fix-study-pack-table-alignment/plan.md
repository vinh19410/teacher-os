---
title: "Sửa lệch cột bảng Self Study Plan trên trang chi tiết lớp"
description: "Hợp nhất header và các hàng bài tập trong ClassStudyPackSection vào một CSS Grid dùng chung với xl:grid-cols-subgrid, giữ nguyên single-DOM responsive và bổ sung test + E2E kiểm tra toạ độ hình học."
status: completed
priority: P1
effort: "1h"
tags: [bugfix, web, ui, study-pack, tdd]
issue: 1238
branch: vinh19410/fix-ui-alignment
created: 2026-12-08
---

# Sửa lệch cột bảng Self Study Plan trên trang chi tiết lớp

## Root Cause (Đã chứng minh từ mã nguồn & ảnh chụp)

Trong `apps/web/src/components/classes/class-study-pack-section.tsx` (dòng 404–475), tiêu đề cột (`<div>`) và từng hàng bài tập (`<li>`) đang dùng các CSS Grid **độc lập**:

`xl:grid-cols-[minmax(8.5rem,1.1fr)_minmax(10rem,2fr)_5rem_7rem_minmax(8.5rem,1.1fr)_auto]`

Vì cột thứ 6 có kích thước `auto`, mỗi grid độc lập tự tính chiều rộng cột 6 khác nhau:
- Header (`Kết quả`): ~44px
- Hàng đã có bài nộp (nút `Xem kết quả` dạng `outline`): ~108px
- Hàng chưa có bài nộp (nút `Xem danh sách` dạng `ghost`): ~124px

Do tổng `4.2fr` chia trên phần còn lại khác nhau giữa các hàng, toàn bộ cột `Bài tập`, `Kỹ năng`, `Trạng thái`, và `Tiến độ nộp` bị lệch toạ độ X giữa header, hàng 1 và các hàng 2–10. Ngoài ra, cột `Trạng thái` cố định `7rem` hơi chật với `• Chưa đến giờ`, `Kỹ năng` `5rem` hơi chật với `Vocabulary`, và `ml-2` trên `(X nộp trễ)` có thể gây thụt lề nếu xuống dòng ở viewport hẹp.

## Acceptance Criteria

- [x] Container bảng (`data-testid="study-pack-assignments-grid"`) dùng chung 1 CSS Grid trên `xl:` (`xl:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto_auto] xl:gap-x-4`), header (`data-testid="study-pack-assignments-header"`), `<ul>`, và từng hàng `<li>` (`data-testid="study-pack-assignment-row"`) đều kế thừa track qua `xl:col-span-6 xl:grid xl:grid-cols-subgrid`.
- [x] Ở `1440×900` và `1280×800`, 5 cột đầu (`date`, `title`, `skill`, `status`, `progress`) thẳng mép trái với header (`|header.x - cell.x| <= 1px`) giữa cả hàng `Xem kết quả` lẫn hàng `Xem danh sách`; mép phải cột `Kết quả` / nút hành động thẳng hàng (`<= 1px`); không chồng lấn cột, không tràn ngang.
- [x] Single-DOM invariant giữ nguyên (`3/5 đã nộp`, `(1 nộp trễ)` mỗi chuỗi chỉ xuất hiện 1 lần trong DOM), `gap-y-2` trên `<li>` không ghi đè `column-gap` của subgrid, padding trái/phải dời vào cột đầu (`pl-3`) và cột cuối (`pr-3`) để không lệch subgrid MBP.
- [x] Pass `pnpm --filter web test`, `pnpm check`, `pnpm check-types`, `specs/study-pack.spec.ts` (gồm assertion đo toạ độ hình học) và 0 tràn ngang tại `1440×900`, `768×1024`, `375×812`, `320×568` (light + dark).
- [ ] Ship đầy đủ `--both`: Beta PR vào `develop` (CI + Deploy Staging xanh) và Stable PR vào `main` (CI + E2E + Deploy Production xanh), kèm POT comment + 6 ảnh chụp trên GitHub issue.

## Execution Plan

1. Tạo GitHub issue (`ai-handle`, `bug`, `ready to cook`) và chuyển sang `in progress` trước khi sửa code.
2. TDD Red: thêm unit test kiểm tra cấu trúc subgrid + single-DOM + `gap-y-2` trong `class-study-pack-section.test.tsx`.
3. Implement: cập nhật `apps/web/src/components/classes/class-study-pack-section.tsx` sang shared CSS Grid + `subgrid`.
4. E2E regression: bổ sung kiểm tra hình học `boundingBox()` trên hàng trộn `Xem kết quả` / `Xem danh sách` và chụp ảnh POT trong `apps/e2e/specs/study-pack.spec.ts`.
5. Chạy toàn bộ gate local, kiểm tra 6 ảnh POT light/dark bằng mắt, chạy fresh-context code review.
6. Stage 1 (`--both`): ship Beta PR vào `develop`, review/fix/reply, merge, đợi CI + Deploy Staging xanh.
7. Stage 2 (`--both`): tạo nhánh release từ `origin/main`, cherry-pick thay đổi, bump version + `CHANGELOG.md` + journal, mở Stable PR vào `main`, review/fix/reply, merge, đợi CI + Deploy Production xanh, đăng POT comment lên issue.

## Validation & Red-Team Findings

- **Validation:** Khớp `DESIGN.md` (không đổi token màu, dùng lại `Badge` và `Button` chuẩn, giữ `rounded-md border bg-card`), khớp `REVIEW.md` (kiểm 3 viewport + 320px, light & dark), khớp `AGENTS.md` (chỉ chạy spec E2E lẻ tại local, không chạy full E2E).
- **Red-Team 1 (`display: contents` trên `<ul>`):** Không dùng `xl:contents` trên `<ul>` để tránh phá ngữ nghĩa ARIA list và `divide-y`; dùng `xl:col-span-6 xl:grid xl:grid-cols-subgrid` trên `<ul>` theo đúng spec CSS Grid Level 2.
- **Red-Team 2 (`gap-2` vs `gap-y-2` trên `<li>`):** Nếu giữ `gap-2` (8px), `<li>` sẽ ghi đè `column-gap` của outer grid (`xl:gap-x-4`, 16px), gây lệch 8px so với header. Bắt buộc dùng `gap-y-2` (mobile) và `xl:gap-y-0` (desktop).
- **Red-Team 3 (Padding trên subgrid container):** Header/row không đặt `px-3` ở `xl:` (`xl:px-0`), thay vào đó đặt `pl-3`/`xl:pl-3` ở cột 1 và `pr-3`/`xl:pr-3` ở cột 6 để phần tử subgrid không cộng dồn margin/border/padding vào track biên.
- **Red-Team 4 (Độ rộng ở `1280×800` khi sidebar mở):** Content inner width ~930px; 5 cột `auto` khoảng ~560px + `4 * 16px = 64px` gap → cột `Bài tập` (`minmax(0, 1fr)`) còn ~306px, đủ hiển thị thoải mái và `break-words` an toàn nếu tiêu đề dài.
