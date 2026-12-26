# Journal: Sửa nhận chuyển khoản SePay thiếu tiền tố `TKP<va>` (#1067)

- **Ngày:** 2026-11-29
- **Issue:** [#1067](https://github.com/vinh19410/teacher-os/issues/1067)
- **Plan:** [`plans/261129-1416-1067-fix-va-missing-tkp-fallback/plan.md`](../261129-1416-1067-fix-va-missing-tkp-fallback/plan.md)
- **Nhánh:** `vinh19410/fix-payments-transfers-without-tkp-prefix-are-si` (target `develop`)

## Vấn đề và nguyên nhân gốc

1. Khi tổ chức cấu hình mã VA theo nội dung (`org_bank_link.va_code`, ví dụ `MMY`), cả `resolveOrgIdByAccount` (`apps/server/src/lib/payments/ingest-transaction.ts`) và bộ lọc `matchesCurrent` trong `POST /api/bank-link/reconcile` (`apps/server/src/routes/bank-link.ts`) đều yêu cầu giao dịch phải khớp `matchesTkpVa(...)` (`subAccount`/`va` hoặc `(SEVQR)TKP<va>` trong nội dung). Khi phụ huynh tự nhập nội dung và gõ thiếu tiền tố `TKP<va>` (`subAccount`/`va` rỗng), giao dịch có mã `MSMY…` / `TOS…` hợp lệ vào đúng STK gốc vẫn bị bỏ qua âm thầm.
2. `GLUED_TKP_MSMY_RE` (`packages/api/src/lib/payment-code.ts`) chưa hỗ trợ biến thể dính liền `SEVQRTKPMMYMSMY…` hoặc mã `TOS` cũ (`TKPMMYTOS…`, `SEVQRTKPMMYTOS…`), còn `matchesTkpVa` (`packages/api/src/lib/vietqr.ts`) chưa cho phép `SEVQR` dính sát `TKP<va>` và dùng lookahead ngắn (`MSMY|TOS`) có thể trùng tiền tố từ thường như `TOSHIBA`.
3. `past_bank_account_xids` trên `resolveOrgIdByAccount` và `/reconcile` không loại trừ các STK đã được liên kết `status = 'linked'` ở tổ chức khác (hoặc chính tổ chức với `va_code`), đồng thời `ingestTransaction` trả `"matched"` theo `invoiceId` kể cả khi SQL `CASE` đã ghi `match_status = 'unmatched'` (`invoice_paid`).

## Quyết định kỹ thuật

- **Fallback theo quyền sở hữu hóa đơn khi `subAccount`/`va` rỗng:** Giữ nguyên bộ lọc loại bỏ tiền cá nhân không mã, mã lạ, mã của tổ chức khác và giao dịch mang `subAccount` của VA khác. Chỉ khi `subAccount`/`va` rỗng và STK gốc khớp org dùng TKP VA, kiểm tra xem mã thanh toán trích xuất được có trùng `invoice.payment_code` của chính org đó không (kể cả hóa đơn đã thu đủ để ghi nhận `invoice_paid` vào hàng đợi chưa khớp thay vì cộng trùng hay nuốt mất). Trên `/reconcile`, truy vấn theo chunk `50` mã (`INVOICE_CODE_QUERY_CHUNK = 50`) để luôn dưới trần 100 bind parameter của D1 và truyền `{ saveNoCode: false }` cho nhánh fallback.
- **Chuẩn hóa trích xuất mã & lookahead VA:** Thay `GLUED_TKP_MSMY_RE` bằng `GLUED_PREFIX_CODE_RE` (quantifier giới hạn `{1,20}` khớp trần `vaCode`), cho phép `(?:SEVQR)?` trước `TKP<va>` trong `matchesTkpVa` với lookahead đầy đủ `(?:MSMY|TOS)[0-9A-HJKMNP-TV-Z]{8}(?=$|[^A-Z0-9])`.
- **Cô lập `past_bank_account_xids` & phản ánh đúng `matchStatus`:** Loại trừ toàn bộ STK đang `status = 'linked'` khỏi Pass 3 ở `resolveOrgIdByAccount` và loại trừ `claimedAccounts` (`status = 'linked'` của org khác) ở `/reconcile`; đọc `matchStatus` từ `.returning()` của `INSERT` trong `ingestTransaction`.

## Kiểm chứng

- TDD red-green cho `packages/api` (`payment-code.test.ts`, `vietqr.test.ts`: 16/16 pass) và `apps/server` (`sepay-webhooks.test.ts`, `sepay-reconcile.test.ts`, `ingest-transaction.test.ts`, `bank-link.test.ts`: 33/33 pass; `ledger-invariants.test.ts`: 9 passed | 1 expected fail).
- Các gate toàn workspace (`biome check .`, `turbo run check-types --concurrency=2`, `@teacher-os/api test`, `VITEST_SKIP_SLOW=1` `server` 147/147, script tests, `turbo run build --concurrency=2`) đều pass.
- Local `code-reviewer` (`0 Critical / 0 Important / 4 Minor`, Verdict: `Approved`) và `kongming` Checkpoints 1–4 xác nhận đủ điều kiện ship beta PR vào `develop`.
