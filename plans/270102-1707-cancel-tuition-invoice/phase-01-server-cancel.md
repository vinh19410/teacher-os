---
phase: 1
title: "Server, DB và hợp đồng API"
status: pending
priority: P1
effort: "4h"
dependencies: []
---

# Phase 1: Server, DB và hợp đồng API

## Goal
`POST /api/invoices/:id/cancel` hủy hóa đơn an toàn khi có ghi đồng thời, và mọi nơi đọc ở server coi hóa đơn đã hủy là không còn nợ.

## Tests Before (đỏ trước)

### Task 1.1 — Test route và các đường ghi tiền
- Goal: có test mô tả AC1–AC7 phía server, đang đỏ vì chưa có route.
- Target files: tạo `apps/server/src/invoice-cancel.test.ts` (mẫu dựng app: `apps/server/src/lib/payments/manual-payment.test.ts`).
- Steps: viết các ca
  1. hủy hóa đơn chưa thu: 200, 3 cột đúng, một dòng `notification_record` loại `invoice_cancelled`; gọi lại: 200, vẫn một dòng; xóa dòng đó (giả lập enqueue lỗi) rồi gọi lại: có lại một dòng;
  2. `paid`, `paid_amount > 0`, có giao dịch `matched` mà `paid_amount = 0`: 409 `INVOICE_HAS_PAYMENT`, DB y nguyên; giao dịch `unmatched` trỏ tới hóa đơn không chặn;
  3. org khác và mã lạ: 404 cùng body; chưa đăng nhập: 401; `class_teacher` và `ta`: 403, và snapshot của họ không có `cancelledInvoices`;
  4. sau khi hủy: mark-paid 409 `INVOICE_CANCELLED`; payments 422 `invoice-cancelled` và không có dòng ledger; assign 409 `INVOICE_CANCELLED` và giao dịch vẫn `unmatched`;
  5. `ingestTransaction` với mã của hóa đơn đã hủy: `unmatched`, `invoice_cancelled`, hóa đơn không đổi; gán giao dịch đó sang hóa đơn tạo lại thì thành công và hóa đơn mới được tính;
  6. `GET /api/kernel`: không có trong `invoices`, có trong `cancelledInvoices` kèm `cancelledAt`; `GET /api/invoices` không có;
  7. `POST /api/debt-reminders`, `GET` nhắc việc, `paymentStatus` của giáo viên đứng lớp: cặp chỉ có hóa đơn đã hủy thì không có nhãn nào, một hủy cộng một chưa thu thì `unpaid`;
  8. `/public/pay/:token`, `/api/student/invoices/:id/payment`: `payable: false`, `reason: "CANCELLED"`, `amountDue: 0`, không có `bank`/`qrUrl`; `/api/student/invoices` không liệt kê;
  9. `billing-timeline`: `status: "cancelled"`;
  10. hủy chen ngay trước `db.batch` của assign: giao dịch vẫn `unmatched`, trả 409 `INVOICE_CANCELLED`;
  11. email `invoice_issued` và `tuition_reminder` ở trạng thái `queued` không được gửi sau khi hủy, kể cả sau khi gửi lại; email `invoice_cancelled` vẫn gửi.
  Thêm op `cancel` vào `apps/server/src/lib/payments/ledger-invariants.test.ts` với bất biến: `cancelled` thì tổng `matched` và `paid_amount` bằng 0 và không đổi trạng thái; `paid` không thành `cancelled`.
- Success criteria: test chạy được và đỏ vì thiếu hành vi, không phải vì lỗi dựng.
- Verify: `pnpm --filter server exec vitest run src/invoice-cancel.test.ts` thoát khác 0 với assertion failure (404 thay vì 200). Test xanh ở bước này là hỏng.

## Tasks

### Task 1.2 — Cột mới và migration
- Goal: bảng `invoice` có `cancelled_at` (timestamp_ms) và `cancelled_by` (text), đều nullable.
- Target files: `packages/db/src/schema/invoice.ts`; migration sinh ra trong `packages/db/src/migrations/`.
- Steps: thêm hai cột và chú thích; chạy `pnpm --filter @teacher-os/db db:generate --name invoice_cancellation`; nếu test quy tắc gộp đòi khai báo, thêm vào mục `invoice` của `apps/server/src/lib/org-merge/rules.ts`.
- Success criteria: migration chỉ có `ALTER TABLE ... ADD`.
- Verify: `grep -c "ADD" packages/db/src/migrations/*_invoice_cancellation.sql` in `2` và `grep -ciE "drop|create table" packages/db/src/migrations/*_invoice_cancellation.sql` in `0`.

### Task 1.3 — Hợp đồng API
- Goal: kiểu và mã lỗi dùng chung cho server, web, student.
- Target files: `packages/api/src/contracts.ts`.
- Steps: thêm `INVOICE_CANCELLED_STATUS = "cancelled"`, `INVOICE_HAS_PAYMENT_ERROR`, `INVOICE_CANCELLED_ERROR` (`{ code, error }` tiếng Việt, theo mẫu `ORG_MERGE_UNVERIFIED_ERROR`); `PaymentInstructions.reason` thêm `"CANCELLED"`; `PaymentTransactionItem.unmatchedReason` thêm `"invoice_cancelled"`; `KernelSnapshot.cancelledInvoices?: KernelCancelledInvoiceRow[]` (= `KernelInvoiceRow & { cancelledAt: string }`); enum `status` của billing timeline thêm `"cancelled"`; `NOTIFICATION_EVENT_TYPES` thêm `"invoice_cancelled"` vào nhóm `tuition`.
- Success criteria: không đổi trường cũ nào.
- Verify: no verification needed (Task 1.4 phủ).

### Task 1.4 — Hủy và chặn mọi đường ghi tiền
- Goal: bất biến 3 giữ được khi các lệnh ghi xen nhau.
- Target files: tạo `apps/server/src/lib/payments/cancel-invoice.ts`; sửa `recompute-invoice.ts`, `record-manual-payment.ts`, `ingest-transaction.ts` cùng thư mục; `apps/server/src/routes/payment-transactions.ts`; `apps/server/src/routes/kernel.ts`; `apps/server/src/lib/access/route-scope-registry.ts`.
- Steps:
  1. `cancelInvoice(db, { orgId, invoiceId, userId, now })` trả `cancelled | already-cancelled | has-payment | not-found`; điều kiện của quy tắc 2 nằm trong UPDATE, đọc lại chỉ để phân loại khi UPDATE không trúng dòng nào;
  2. `recomputedPayment`: `status` và `method` giữ nguyên khi đang `cancelled`;
  3. `recordManualPayment`: điều kiện INSERT loại `cancelled`, thêm outcome `cancelled`;
  4. `ingestTransaction`: CASE của `matchStatus` và `unmatchedReason` xét `cancelled` trước `paid`;
  5. assign: từ chối sớm, và UPDATE nhận giao dịch có `NOT EXISTS` xét hóa đơn **đích** (không phải `invoice_id` đang ghi trên giao dịch); trượt thì đọc lại để trả đúng lỗi;
  6. mark-paid: điều kiện UPDATE loại `cancelled`, trượt thì phân loại theo thứ tự không tồn tại, đã hủy, đang gộp;
  7. route `POST /invoices/:id/cancel`, đăng ký `OWNER_ONLY`.
- Success criteria: không có nhánh nào đọc trạng thái rồi ghi mà thiếu điều kiện trong câu ghi.
- Verify: `pnpm --filter server exec vitest run src/invoice-cancel.test.ts src/lib/payments src/payment-transactions.test.ts src/sepay-reconcile.test.ts src/routes/sepay-webhooks.test.ts` chỉ còn đỏ ở các ca 6–9 và ca thông báo.

### Task 1.5 — Nơi đọc
- Goal: AC5, AC7 phía server.
- Target files: `routes/snapshot.ts` (`loadInvoices`, snapshot, `buildPaymentStatusQuery`), `routes/dashboard-reminders.ts` (`tuitionQuery`), `routes/kernel.ts` (`debt-reminders`, `billing-timeline`), `routes/student.ts` (`GET /invoices`), `lib/payment-instructions.ts` (`buildEmailPaymentInfo`, `loadPaymentInstructions`), `lib/org-merge/blockers.ts` (`stillOwed`), `lib/org-merge/undo-details.ts` (`openInvoices`).
- Steps: loại `cancelled` ở `WHERE` của từng câu, không phải trong phép cộng; tách `cancelledInvoices` từ kết quả `buildInvoicesQuery` trong `financeBatch`. Giữ nguyên có chủ ý: `milestone-lock.ts` (đã thu bằng 0), `watched-cells.ts` (phải còn bắt được hóa đơn hủy mà có tiền), `split-sides.ts`, `staff-invitation-acceptance.ts`, `totals.ts`.
- Success criteria: đủ sáu câu: `buildPaymentStatusQuery`, `tuitionQuery`, `debt-reminders`, `stillOwed`, `openInvoices`, điều kiện INSERT của phiếu thu tay.
- Verify: lệnh vitest của Task 1.4 cộng `src/lib/org-merge src/routes/dashboard-reminders.test.ts src/routes/debt-reminders.test.ts src/kernel.test.ts` thoát 0, trừ ca thông báo.

### Task 1.6 — Thông báo và email
- Goal: AC6.
- Target files: `packages/api/src/invoice-email.ts` (variant `cancelled`), `packages/api/src/invoice-email.test.ts`, `apps/server/src/lib/notifications/templates.ts` (`invoiceCancelledEvent`, khóa `invoice_cancelled:<id>`), `templates.test.ts`, `lib/notifications/deliver.ts`, `routes/kernel.ts`.
- Steps: email nêu mã, lớp, số tiền, «không cần thanh toán», dặn liên hệ giáo viên nếu lỡ chuyển khoản; không có QR, số tài khoản, nút thanh toán hay hạn đóng; phát ở cả `cancelled` lẫn `already-cancelled`. Ngay trước khi gửi, `deliver.ts` đọc lại hóa đơn của email đòi tiền; đã hủy thì chuyển `failed` kèm lý do và không gửi.
- Success criteria: HTML và text không chứa «vietqr», «Số tài khoản», «Mở trang thanh toán».
- Verify: `pnpm --filter server exec vitest run src/invoice-cancel.test.ts src/lib/notifications` và `pnpm --filter @teacher-os/api exec vitest run src/invoice-email.test.ts` thoát 0.

## Regression gate
`ak host gate -- pnpm --filter server test`, và `check-types` của `server`, `@teacher-os/api`, `@teacher-os/db` thoát 0. Type của web, student, lms, ui chỉ khớp lại sau phase 2.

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
