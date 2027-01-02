---
phase: 1
title: "Nội dung email và dữ liệu buổi học"
status: completed
effort: "3h"
---

# Phase 1: Nội dung email và dữ liệu buổi học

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

### Task 1.1: Đọc lần đóng từ `invoice.type`
- Goal: biết một hóa đơn đã lưu là lần 1, lần 2 hay không phải cả hai.
- Target files: `packages/api/src/tuition-milestone.ts` (hàm mới `installmentOfInvoiceType`), `packages/api/src/tuition-milestone.test.ts`.
- Steps: trả `TUITION_INSTALLMENTS.find((n) => installmentInvoiceType(n) === type) ?? null`.
- Success criteria: «Học phí lần 2» → 2; "" và «Tháng 10» → null.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/tuition-milestone.test.ts` exits 0.

### Task 1.2: Dựng nội dung trong email
- Goal: `renderInvoiceEmail` nhận `installment` và `coverage`, thêm các dòng chi tiết.
- Target files: `packages/api/src/invoice-email.ts` (`InvoiceEmailInput`, `renderInvoiceEmail`), `packages/api/src/invoice-email.test.ts`.
- Steps:
  1. Thêm `TuitionCoverage { fromSession; fromDate; midterm: { session; date } | null }`; `midterm: null` nghĩa là đến hết khóa.
  2. Sau «Lớp học» thêm «Nội dung thu», «Buổi học», «Lịch học dự kiến» vào `detailRows` (bản chữ dùng chung mảng này).
  3. Câu mở đầu dùng «học phí lần N» thay cho «học phí» khi có `installment`.
- Success criteria: không có `installment` thì kết quả giống hệt trước.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/invoice-email.test.ts` exits 0.

### Task 1.3: Tính khoảng buổi từ giáo trình của lớp
- Goal: một hàm trả khoảng buổi của từng lần, cùng ranh giới với khóa chặng 2.
- Target files: `apps/server/src/lib/milestone-lock.ts` (hàm mới `findInstallmentCoverage`, `loadInstallmentCoverage`).
- Steps: sắp các ngày trong `curriculum.byDate`, tìm vị trí `findFirstMidtermDate`; lần 1 từ vị trí 0 tới đó, lần 2 từ vị trí kế tiếp. `loadInstallmentCoverage` bắt lỗi, ghi log và trả null.
- Success criteria: null khi không có giữa kỳ hoặc không còn buổi nào sau giữa kỳ (lần 2).
- Verify: các test "invoice emails" ở Task 1.4 gồm nghỉ lễ, buổi hủy, không có giữa kỳ, giáo trình kết thúc ở giữa kỳ.

### Task 1.4: Nối vào hai nơi gửi email
- Goal: email tạo hóa đơn và email nhắc đều có thông tin.
- Target files: `apps/server/src/lib/notifications/templates.ts` (`InvoiceNotificationInput`, `invoiceIssuedEvent`, `tuitionReminderEvent`), `apps/server/src/routes/kernel.ts` (`POST /invoices`, `POST /debt-reminders`), `apps/server/src/routes/milestone-two-lock.test.ts`.
- Steps:
  1. `POST /invoices`: thêm `classId` vào select; chỉ tải giáo trình khi có `input.installment`.
  2. `POST /debt-reminders`: thêm `type`, `classId` vào `selectFields`; mỗi lớp tải giáo trình một lần.
- Success criteria: AC1 tới AC6.
- Verify: `pnpm --filter server exec vitest run src/routes/milestone-two-lock.test.ts src/routes/debt-reminders.test.ts src/lib/notifications` exits 0.

## Rủi ro và lùi lại

Không có migration. Lùi bằng cách revert commit. Email đã gửi giữ nguyên lịch tại thời điểm gửi, nên dòng ngày ghi là «dự kiến».
