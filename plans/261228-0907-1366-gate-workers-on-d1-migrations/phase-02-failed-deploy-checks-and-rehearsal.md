---
phase: 2
title: "Kiểm tra sau deploy lỗi, diễn tập và runbook"
status: pending
priority: P1
effort: "2h"
dependencies: [1]
---

# Phase 2: Kiểm tra sau deploy lỗi, diễn tập và runbook

## Goal
Deploy lỗi luôn có kết quả `/readyz`; staging có cách lặp lại phép thử "migration lỗi, Worker không đổi".

## Files to Create / Modify
- Create: `packages/infra/scripts/rehearse-failed-migration.ts`, `packages/infra/scripts/rehearse-failed-migration.test.ts`
- Modify: `.github/workflows/deploy.yml`, `.github/workflows/deploy-staging.yml`, `scripts/ci-workflow.test.mjs`, `docs/production-release-runbook.md`

## Tests Before

### Task 2.1 — Test hợp đồng workflow và script diễn tập
- Goal: test đỏ mô tả bước mới.
- Target files: `scripts/ci-workflow.test.mjs`, `packages/infra/scripts/rehearse-failed-migration.test.ts`.
- Steps:
  1. Danh sách cho phép: tên bước kèm chuỗi `if` chính xác. `deploy.yml` có một mục, `deploy-staging.yml` có ba mục (bảng ở Task 2.3). Chỉ bỏ đúng các bước đó ra trước khi áp lệnh cấm `failure()`/`always()`/`continue-on-error` và vòng lặp `if: ${{ !inputs.dry_run }}` cho phần còn lại.
  2. Bước deploy có `id: deploy` và `timeout-minutes: 20`. Trên staging có `shell: bash` (bật `pipefail`) vì lệnh deploy đi qua `tee`; thiếu nó thì deploy lỗi hoá xanh.
  3. Chỉ staging có input `rehearse_failed_migration` (boolean, mặc định `false`); `deploy.yml` không được chứa chuỗi đó.
  4. Script: xoá đúng file `.sql` đầu tiên; chỉ giữ id phiên bản (fixture có `author_email` và Worker lạ, không được lọt ra file hay log); báo lỗi khi thiếu Worker, khi log không có lỗi migration, khi một Worker không ở `update`, khi phiên bản đổi.
- Verify (red): `node --test scripts/ci-workflow.test.mjs` thoát khác 0 ở assertion mới.

## Refactor

### Task 2.2 — `rehearse-failed-migration.ts`
- Goal: chuẩn bị và tự kiểm bài diễn tập.
- Target files: `packages/infra/scripts/rehearse-failed-migration.ts`.
- Steps:
  1. `prepare`: từ chối stage khác `staging`; ghi phiên bản đang chạy và phiên bản mới nhất của `server`, `lms`, `landing`, `profile` vào file; xoá file migration cũ nhất.
  2. `verify`: log deploy phải có `[database] fail` với `RewrittenMigrationHistoryError` và `[<worker>] update` cho cả 4; phiên bản phải trùng file đã lưu.
  3. Chỉ dùng GET tới `workers/scripts`, `.../deployments`, `.../versions`.
- Verify: `pnpm --filter @teacher-os/infra exec vitest run scripts/rehearse-failed-migration.test.ts` thoát 0.

### Task 2.3 — Workflow
- Goal: AC3 và công cụ cho AC4.
- Target files: `deploy.yml`, `deploy-staging.yml`.
- Steps: thêm các bước sau, ngay sau bước deploy (bước chuẩn bị thì ngay trước):

| Bước | File | `if` |
|---|---|---|
| `Check API readiness after a failed deploy (/readyz)` | cả hai | `failure() && steps.deploy.outcome == 'failure' && !inputs.dry_run` |
| `Prepare failed-migration rehearsal` | staging, trước deploy | `inputs.rehearse_failed_migration` |
| `Verify failed-migration rehearsal` | staging | `failure() && steps.deploy.outcome == 'failure' && inputs.rehearse_failed_migration && !inputs.dry_run` |
| `Reject a rehearsal that deployed` | staging | `inputs.rehearse_failed_migration && !inputs.dry_run` |

  Bước `/readyz` thử 3 lần cách 10 giây, `curl --max-time 30`; 200 ⇒ `::notice::` nói rõ chỉ chứng minh API và schema khớp nhau; khác ⇒ `::error::` và `exit 1`. Kết hợp `rehearse_failed_migration` với `dry_run` phải in được plan mà không ghi gì.
- Verify: `node --test scripts/ci-workflow.test.mjs scripts/topology-drift.test.mjs` thoát 0.

### Task 2.4 — Runbook
- Goal: runbook mô tả đúng hành vi mới.
- Target files: `docs/production-release-runbook.md` ("Automated staging deploy", "Rollback code").
- Steps: tách đoạn "A failed deploy is not a no-op" thành hai trường hợp (bước migration lỗi: không Worker nào đổi; lỗi sau đó: schema đã đi tới, Worker có thể lẫn phiên bản); ghi lần deploy sau lỗi sẽ tải lại cả 4 Worker; thêm cách chạy diễn tập và cảnh báo run mới thay thế run đang chờ trong hàng đợi.
- Verify: `grep -c "uploaded in parallel with the" docs/production-release-runbook.md` in ra `0`.

## Tests After — trên staging (sau khi merge vào `develop`)
1. Lần deploy do merge phải xanh. Lần này chưa chạy qua cổng vì `database` là `noop`.
2. Khi hàng đợi `deploy-staging` trống: chạy với `rehearse_failed_migration=true` và `dry_run=true`; plan phải ghi `update` cho `database` và 4 Worker.
3. Chạy với `rehearse_failed_migration=true`: đỏ ở bước deploy, bước `Verify failed-migration rehearsal` đạt, `/readyz` báo 200.
4. Chạy không cờ: xanh, 4 Worker tải lên sau khi `database` xong.

## Regression gate
`node --test scripts/*.test.mjs`, `pnpm --filter @teacher-os/infra test`, `pnpm exec biome check .` thoát 0.

## Risk
- Diễn tập làm state của `database` ở `updating`. Lần deploy thường kế tiếp chạy lại bước D1 và đưa về `updated`; test phục hồi ở Phase 1 phủ ca này.
- Environment `staging` chỉ cho nhánh `develop`, nên diễn tập chỉ chạy được sau khi merge.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
