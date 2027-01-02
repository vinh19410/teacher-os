---
title: "Ngăn số tiền bị gãy dòng trên điện thoại ở hóa đơn và học phí"
description: "Giữ các số tiền VND (tới 128.450.000đ) nằm trọn trên một dòng và không tràn ngang ở 320px/375px trên trang chi tiết hóa đơn giáo viên, danh sách học phí học viên và chi tiết hóa đơn học viên; bảo toàn nguyên bố cục từ 640px trở lên."
status: completed
priority: P2
issue: 1451
effort: "2h"
branch: fix/1451-tuition-amount-mobile-wrap
tags: [bugfix, ui, web, student]
created: 2027-01-02
---

# Ngăn số tiền bị gãy dòng trên điện thoại ở hóa đơn và học phí (#1451)

## Outcome

Trên điện thoại (320px và 375px), các số tiền `6.500.000đ`, `14.900.000đ` và `128.450.000đ` luôn nằm trọn trên một dòng ở cả ba màn (`/teacher/tuition/$invoiceId`, `/student/tuition`, `/student/tuition/$invoiceId`), trang không cuộn ngang (kể cả khi `PaymentQrPanel` hiển thị QR và 5 dòng chuyển khoản), và bố cục từ `640px` (`sm:`) trở lên giữ nguyên như cũ.

## Root Cause

1. **Giáo viên (`/teacher/tuition/$invoiceId`, `apps/web/src/routes/_auth/tuition/$invoiceId.tsx:250`):** lưới 3 thẻ `StatCard` dùng `grid grid-cols-3 gap-4` cố định ở mọi viewport; kết hợp `break-words` trong `packages/ui/src/components/web-kit/card.tsx:61` khiến `6.500.000đ` gãy thành «6.50 / 0.00 / 0đ» ở 375px.
2. **Học viên (`/student/tuition` tại `apps/student/src/components/overview/tuition-list.tsx:42,70` và `/student/tuition/$invoiceId` tại `apps/student/src/routes/_auth/tuition/$invoiceId.tsx:188-209`):** 2 thẻ stat dùng `grid grid-cols-2 gap-4` + `p-4` + `text-lg` + `break-words` lồng trong `p-6` của thẻ cha và `p-4` của `<main>`, nên bề rộng nội dung ở 375px chỉ ~104.5px (320px chỉ ~77px), khiến `đ` rớt dòng.
3. **Panel QR dùng chung (`packages/ui/src/components/payments/payment-qr-panel.tsx`):** QR `size-64` (256px) và các dòng `<dl>` không wrap gây tràn ngang trong thẻ rộng 238px ở 320px phía giáo viên.

## Advisor Scope Lock

- **Locked Scope:**
  1. `packages/ui/src/components/web-kit/card.tsx`: thêm `numClassName?: string` tuỳ chọn trên `StatCardProps`.
  2. `packages/ui/src/components/payments/payment-qr-panel.tsx`: thêm guard chống tràn 320px (`aspect-square w-64 max-w-full`, `<dl>`/`<dd>` `flex-wrap`, `whitespace-nowrap` cho dòng `Số tiền` và nút `Sao chép`).
  3. `apps/web/src/routes/_auth/tuition/$invoiceId.tsx`: `min-w-0` cột trái, lưới stat `grid-cols-1 gap-4 sm:grid-cols-3` (`data-testid="invoice-stat-tiles"`), `numClassName="max-sm:whitespace-nowrap"`, ô tiền bảng giao dịch `whitespace-nowrap font-mono tabular-nums`.
  4. `apps/student/src/components/overview/tuition-list.tsx`: `<section>` `p-4 sm:p-6`, 2 thẻ stat `flex flex-wrap gap-3 sm:grid sm:grid-cols-2 sm:gap-4` (`data-testid="student-tuition-stats"`) với `min-w-max grow basis-[calc(50%-0.5rem)] p-3 sm:min-w-0 sm:basis-auto sm:p-4`, giá trị `whitespace-nowrap text-base sm:text-lg` (bỏ `break-words`), wrap an toàn trên hàng hóa đơn (không tách chuỗi `"Đã nhận ... / ..."`).
  5. `apps/student/src/routes/_auth/tuition/$invoiceId.tsx`: wrapper `px-0 py-2 sm:p-6`, `<h1>` tách `{" "}` ngoài `<span className="whitespace-nowrap tabular-nums">· ...đ</span>`, 2 thẻ stat dùng cùng pattern auto-stacking (`data-testid="student-invoice-stats"`).
  6. Unit tests tương ứng (5 file test).
  7. Kiểm chứng Chromium thật (`320`, `375`, `640`, `768`, `1440`), E2E lẻ (`invoice-detail.spec.ts`, `tuition-bank-transfer.spec.ts`), `pnpm design:compare`, và 21 ảnh POT trong `plans/reports/1451-*.png`.
- **Explicit Non-Goals:**
  - Không đổi màu thẻ `#1059` (`bg-card`, `text-destructive` khi còn nợ, `text-foreground` khi `0đ`).
  - Không đổi bố cục từ `640px` (`sm:`) trở lên.
  - Không sửa `apps/web/src/routes/_auth/tuition/index.tsx`, `apps/web/src/components/tuition/student-tuition-summary.tsx`, hay `apps/student/src/components/overview/tuition-summary-card.tsx`.
  - Không tăng `package.json` version, không sửa `CHANGELOG.md`.
  - Không chạy full E2E ở local.

## Advisory Receipts

- **Investigation & Design Scope Lock:** `kongming` trả lời **CONDITIONAL GO** — tích hợp đủ 3 điều chỉnh bắt buộc:
  1. Dùng `min-w-max grow basis-[calc(50%-0.5rem)] sm:min-w-0 sm:basis-auto` thay `min-w-fit flex-1` để tránh lệch 42%/58% ở 320px khi `0đ` đứng cạnh `128.450.000đ`.
  2. Đưa luôn guard chống tràn 320px vào `PaymentQrPanel` (0px diff từ `>= 375px` nếu không wrap).
  3. Giữ nguyên chuỗi `"Đã nhận ... / ..."` trong 1 `<span>` và đặt `{" "}` ngoài `<span>` ở `<h1>` trang chi tiết học viên.

## Red-Team Review Summary

- **Assumptions:** Đã kiểm chứng `AppShell` `<main p-4 md:p-6 lg:p-8>`, `card.test.tsx`, `tuition-list.test.tsx`, `apps/student/test/tuition-list.test.tsx`, `$invoiceId.test.tsx` (web & student), và `payment-qr-panel.test.tsx`.
- **Failure Modes:** Dùng `whitespace-nowrap` vô điều kiện trên Teacher `StatCard` sẽ tràn ở 640px/1024px → scope `max-sm:whitespace-nowrap`. `min-w-fit flex-1` gây lệch thẻ → đổi sang `min-w-max grow basis-[calc(50%-0.5rem)]`. Tách chuỗi `"Đã nhận ... / ..."` vỡ test SSR → giữ nguyên 1 `<span>`.
- **Scope:** Không tạo file source mới, không đổi API/DB/auth/color tokens.
- **Security:** Không có bề mặt bảo mật mới, không đưa secret/token vào log hoặc screenshot.

## Acceptance Criteria

- [x] Ở 320px và 375px, các số `6.500.000đ`, `14.900.000đ` và `128.450.000đ` không bị ngắt ở cả ba màn.
- [x] Trang không cuộn ngang (kể cả khi `PaymentQrPanel` ở trạng thái `payable` và sau khi bấm `"Sao chép"` ở 320px).
- [x] Từ 640px trở lên bố cục giữ nguyên.
- [x] Chụp 1440×900, 768×1024 và 375×812, cả sáng và tối (kèm ảnh 320px reflow), theo `REVIEW.md`.

## Phases

- [Phase 01: Tests & Implementation](phase-01-tests-and-implementation.md)
- [Phase 02: Verification & POT](phase-02-verification-and-pot.md)
- [Phase 03: Review, Ship & Merge](phase-03-review-ship-merge.md)
