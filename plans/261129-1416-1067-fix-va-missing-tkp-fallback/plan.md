---
title: "1067-fix-va-missing-tkp-fallback"
description: "Match VA transfers missing TKP prefix by own invoice code, extract glued SEVQR/TKP prefixes, and isolate actively linked past accounts (#1067)"
status: completed
priority: P1
effort: "2h"
tags: [payments, sepay, bugfix, advice]
created: 2026-11-29
issue: 1067
branch: vinh19410/fix-payments-transfers-without-tkp-prefix-are-si
---

# 1067-fix-va-missing-tkp-fallback

## Overview

Khắc phục issue #1067 trên luồng nhận tiền chuyển khoản SePay khi tổ chức cấu hình mã VA theo nội dung (`org_bank_link.va_code`):
1. Khi khoản chuyển vào đúng số tài khoản gốc (`accountNumber`), `subAccount`/`va` rỗng và thiếu tiền tố `TKP<va>`, nhưng mang mã thanh toán trùng một hóa đơn thuộc chính tổ chức đã liên kết số tài khoản đó, cả webhook (`POST /webhooks/sepay`) lẫn nút `Đối soát` (`POST /api/bank-link/reconcile`) đều ghi nhận thay vì bỏ qua âm thầm.
2. Trích xuất được mã `MSMY` và `TOS` trong nội dung bị ngân hàng dính liền (`SEVQRTKPMMYMSMY…`, `TKPMMYTOS…`, `SEVQRTKPMMYTOS…`, `SEVQRMSMY…`, `SEVQRTOS…`), đồng thời cho phép `SEVQR` dính trước `TKP<va>` và siết lookahead trong `matchesTkpVa`.
3. Ngăn `past_bank_account_xids` nhận nhầm giao dịch của số tài khoản đã được tổ chức khác (hoặc chính tổ chức với cấu hình hiện tại có `va_code`) liên kết active; đồng thời trả đúng `matchStatus` thực tế từ DB khi `ingestTransaction` gặp hóa đơn đã thu đủ (`invoice_paid`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Trích xuất mã `MSMY`/`TOS` dính liền `SEVQR`/`TKP<va>` và chuẩn hóa lookahead `matchesTkpVa` | P1 |
| 2 | Fallback khớp theo mã hóa đơn của chính org khi `subAccount`/`va` rỗng trên webhook & đối soát, vẫn lọc tiền không mã / mã lạ / mã org khác / VA khác | P1 |
| 3 | Cô lập `past_bank_account_xids` khỏi STK đang liên kết active và cập nhật runbook + changelog + toàn bộ gate | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Glued Memo Extraction & TKP VA Matching](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Server Webhook & Reconcile Fallback + Past-Account Isolation](./phase-02-server-webhook-reconcile-fallback.md) | Pending |
| 3 | [Phase 3: Docs, Changelog & Full Verification](./phase-03-docs-changelog-and-verification.md) | Pending |

## Success Criteria

- [ ] `extractPaymentCode` nhận diện `SEVQRTKPMMYMSMY…`, `TKPMMYTOS…`, `SEVQRTKPMMYTOS…`, `SEVQRMSMY…`, `SEVQRTOS…` và giữ ranh giới âm tính (`TOSHIBA123`, thừa ký tự).
- [ ] `matchesTkpVa` khớp `SEVQRTKPMMY…` khi `subAccount` rỗng và siết lookahead đủ mã 8 ký tự sau `MSMY`/`TOS`.
- [ ] Webhook & `/reconcile` khớp/ghi nhận chuyển khoản thiếu `TKP<va>` (`subAccount`/`va` rỗng) khi trùng mã hóa đơn của chính org (kể cả `invoice_paid` → `unmatched`), nhưng vẫn bỏ qua tiền không mã, mã lạ, mã của org khác, hoặc `subAccount` thuộc VA khác.
- [ ] `past_bank_account_xids` bỏ qua STK đang `status = 'linked'` ở `resolveOrgIdByAccount` và `/reconcile`.
- [ ] `docs/production-release-runbook.md` và `CHANGELOG.md` được cập nhật; `pnpm check`, `pnpm check-types`, unit/integration tests và build pass (không bump version `package.json`, không chạy full E2E local).

<!-- slug: 1067-fix-va-missing-tkp-fallback -->
