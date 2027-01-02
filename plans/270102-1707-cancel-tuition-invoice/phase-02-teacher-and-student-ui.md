---
phase: 2
title: "Giao diện giáo viên và học viên"
status: pending
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: Giao diện giáo viên và học viên

## Goal
Giáo viên hủy được từ trang chi tiết và thấy hóa đơn đã hủy trong lịch sử; học viên và phụ huynh thấy rõ là không cần đóng.

## Tests Before (đỏ trước)

### Task 2.1 — Test UI
- Goal: test đỏ cho AC7–AC9.
- Target files: `apps/web/src/routes/_auth/tuition/$invoiceId.test.tsx`, `index.test.tsx` cùng thư mục, `apps/web/src/lib/repos/invoices.test.ts`, `kernel.test.ts`, `apps/web/src/lib/kernel-outcome.test.ts`, `packages/ui/src/components/payments/payment-qr-panel.test.tsx`, `apps/student/src/routes/_auth/tuition/$invoiceId.test.tsx`.
- Steps: nút hủy mở hộp xác nhận rồi mới gửi lệnh; hóa đơn thu một phần có nút bị khóa kèm lý do; hóa đơn `paid` không có nút; hóa đơn đã hủy không có nút thao tác và hiện «Đã hủy lúc»; `cancelledInvoices` vắng mặt trên wire thì thành `[]`; 409 `INVOICE_HAS_PAYMENT` hiện đúng lý do và tải lại; panel `CANCELLED` không có QR; trang học viên không hiện «Đã đóng» bằng số tiền hóa đơn.
- Success criteria: các ca mới đỏ, ca cũ xanh.
- Verify: `pnpm --filter web exec vitest run src/routes/_auth/tuition src/lib/repos src/lib/kernel-outcome.test.ts` thoát khác 0 chỉ ở ca mới.

## Tasks

### Task 2.2 — Store và lệnh
- Goal: `data.cancelledInvoices` và lệnh `cancel-invoice`.
- Target files: `apps/web/src/lib/mock-data.ts`, `kernel-state.ts`, `repos/invoices.ts`, `repos/kernel.ts`, `data-actions.ts`, `data-store-reducer.ts`, `kernel-outcome.ts`.
- Steps: `InvoiceStatus` không thêm giá trị mới; hóa đơn đã hủy có kiểu riêng `CancelledInvoice` (`Omit<Invoice, "status"> & { cancelledAt }`) để TypeScript chặn việc đưa nó vào hàm tính tiền.
- Success criteria: không hàm nào trong `tuition-from-kernel.ts` phải sửa.
- Verify: `pnpm --filter web check-types` thoát 0.

### Task 2.3 — Màn hình giáo viên
- Goal: AC8.
- Target files: `apps/web/src/routes/_auth/tuition/$invoiceId.tsx`, `index.tsx`, `apps/web/src/routes/_auth/students/$studentId.tsx`, `components/tuition/invoice-status-cell.tsx`, `components/ui/badge.tsx`, `components/debts/billing-timeline-drawer.tsx`, `components/modals/invoice-payment-modal.tsx` (nhãn `invoice_cancelled`), `components/modals/record-payment-modal.tsx` (422 `invoice-cancelled` có câu riêng, không báo «vượt số dư»), `routes/_auth/notifications/index.tsx`.
- Steps: nút `outline` «Hủy hóa đơn», `ConfirmDialog` tone `danger`, nút phụ «Giữ hóa đơn»; hóa đơn đã hủy nằm cùng bảng theo thứ tự ngày tạo, nhãn «Đã hủy» tông trung tính, số tiền gạch ngang; «Số hóa đơn» chỉ đếm hóa đơn còn hiệu lực.
- Success criteria: token màu theo `DESIGN.md`, không hard-code.
- Verify: lệnh vitest của Task 2.1 thoát 0.

### Task 2.4 — QR panel, `/pay`, app học viên
- Goal: AC7.
- Target files: `packages/ui/src/components/payments/payment-qr-panel.tsx`, `apps/student/src/routes/_auth/tuition/$invoiceId.tsx`; kiểm tra `apps/lms/src/routes/pay.$token.tsx` và `apps/web/src/routes/pay.$token.tsx` dùng chung panel.
- Steps: thêm trạng thái `cancelled` và chữ «Hóa đơn đã hủy. Không cần thanh toán.»; trang học viên xét `CANCELLED` trước `isSettled` và bỏ hai ô «Đã đóng / Còn lại».
- Success criteria: không nơi nào hiện «Đã thanh toán» cho hóa đơn đã hủy.
- Verify: `pnpm --filter student exec vitest run src/routes/_auth/tuition` và `pnpm --filter @teacher-os/ui exec vitest run src/components/payments` thoát 0.

## Regression gate
`pnpm check`, `pnpm check-types`, và test của `web`, `student`, `lms`, `@teacher-os/ui` thoát 0.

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
