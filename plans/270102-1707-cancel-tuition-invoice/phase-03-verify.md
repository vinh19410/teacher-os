---
phase: 3
title: "E2E, tài liệu và kiểm chứng"
status: pending
priority: P1
effort: "2h"
dependencies: [1, 2]
---

# Phase 3: E2E, tài liệu và kiểm chứng

## Goal
Chứng minh luồng thật trên trình duyệt và cập nhật tài liệu vận hành bị ảnh hưởng.

## Tasks

### Task 3.1 — Spec E2E lẻ
- Goal: một luồng trọn: giáo viên hủy, công nợ về 0, học viên và `/pay` thấy «Hóa đơn đã hủy», chuyển khoản muộn vào «Giao dịch chưa khớp».
- Target files: tạo `apps/e2e/specs/cancel-invoice.spec.ts` (mẫu: `invoice-detail.spec.ts`).
- Steps: đăng ký bằng `signUpViaApi`; chụp ảnh ở 1440×900, 768×1024, 375×812 vào `plans/reports/`.
- Success criteria: spec xanh, không sửa spec khác.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e cancel-invoice.spec.ts` thoát 0.

### Task 3.2 — Tài liệu
- Goal: người vận hành biết trạng thái mới.
- Target files: `docs/production-release-runbook.md` (lùi bản), `docs/project-overview-pdr.md` nếu có mô tả vòng đời hóa đơn.
- Steps: mục lùi bản gồm (1) trước khi lùi, đếm hóa đơn `cancelled` và đổi `event_type` `invoice_cancelled` thành `invoice_issued` để client cũ đọc được hộp thông báo; (2) trước khi lên lại, tìm hóa đơn có `cancelled_at` mà `status <> 'cancelled'`, `paid_amount > 0` hoặc có giao dịch `matched`; (3) các dòng đó đã có tiền nên bỏ hủy: xóa `cancelled_at`, `cancelled_by`, đặt lại `status` theo sổ giao dịch, báo giáo viên. Nhắc sao lưu trước khi sửa dữ liệu.
- Success criteria: không chép lại chi tiết code.
- Verify: no verification needed.

### Task 3.3 — Gate cuối
- Goal: toàn bộ gate local xanh.
- Target files: không.
- Steps: chạy `pnpm check`, `pnpm check-types`, `ak host gate -- pnpm test`.
- Success criteria: không bỏ qua test nào.
- Verify: cả ba thoát 0.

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
