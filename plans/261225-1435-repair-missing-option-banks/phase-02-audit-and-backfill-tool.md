---
phase: 2
title: "Công cụ audit và nạp bank"
status: completed
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: Công cụ audit và nạp bank

## Goal
Có danh sách đầy đủ các đề thiếu bank và nạp được bank gốc an toàn trên D1.

## Files to Create / Modify
- Create: `packages/db/src/audit/missing-option-banks.ts` và `.test.ts`
- Create: `packages/db/scripts/repair-missing-option-banks.ts`
- Create: `.github/workflows/repair-missing-option-banks.yml`
- Modify: `scripts/ci-workflow.test.mjs`, `AGENTS.md`

## Tasks & Steps
1. Test đỏ trên SQLite trong bộ nhớ cho phân loại: `empty_bank`, `group_empty_bank`, `invalid_bank`, `placeholder_bank` (bank chỉ gồm nhãn vị trí nên màn làm bài ẩn danh sách; bỏ qua `info`, `map`) và `unlabelled_answers` (đáp án không phải nhãn bank, thường do import). `summary`/`flow` không bank là hợp lệ; đề có `groups` xét theo nhóm.
2. Audit chỉ `SELECT`. In dạng, trạng thái, `origin`, `repairable`, số lượt giao, số lượt đang làm, số lượt đã nộp và `ref`; ẩn org thành `org#N`. Tiêu đề chỉ in khi có `--show-titles`. `ref` là mã băm của row id, nhắm đúng một đề mà không lộ id.
3. Nhận bank qua JSON `[{"title","ref","optionBank"}]`. Mỗi mục phải khớp cả tiêu đề lẫn `ref`; bank phải qua luật chung ở phase 1. Có mục không khớp hoặc không hợp lệ thì dừng trước khi ghi.
4. Apply chỉ cho `assignment_prompt` có `library_ref IS NULL`, `groups` rỗng và bank rỗng. UPDATE so khớp `id`, `option_bank`, `questions` cũ. Đề thư viện chỉ báo cáo.
5. Kiểm tra lại sau khi ghi; chạy lại là no-op. `rollback` nhận cùng JSON và chỉ trả về `[]` khi bank vẫn đúng bằng bank đã nạp; chỉ rollback các mục mà log `apply` đầu tiên ghi `action=write`.
6. Workflow thủ công: `audit` (mặc định), `dry-run`, `apply`, `rollback`; prod + ghi cần gõ `prod`; chung concurrency với deploy; không upload artifact; chỉ dùng hai secret Cloudflare; input truyền qua `env`.

## Verification
- `pnpm --filter @teacher-os/db exec vitest run src/audit/missing-option-banks.test.ts`
- `node --test scripts/ci-workflow.test.mjs`
