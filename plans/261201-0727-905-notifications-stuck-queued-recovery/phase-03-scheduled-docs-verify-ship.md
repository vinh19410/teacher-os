---
phase: 3
title: "Phase 3: Cron, Docs, Review, Quality Gates & Beta Ship"
status: done
priority: P1
effort: "1h"
dependencies: [1, 2]
---

# Phase 3: Cron, Docs, Review, Quality Gates & Beta Ship

## Goal
Nối `runStuckNotificationRecoveryCron` vào cron `*/10 * * * *` (`scheduled.ts`), cập nhật tài liệu vận hành & `CHANGELOG.md`, hoàn tất local review + full quality gates, mở PR beta nhắm `develop`, hoàn tất PR review + Kongming post-PR gate + merge + watch CI/Deploy Staging xanh + đăng POT trên `#905`.

## Files to Create / Modify
- Modify: `apps/server/src/lib/scheduled.ts`
- Modify: `apps/server/src/lib/scheduled.test.ts`
- Modify: `docs/production-release-runbook.md`
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-01-notifications-stuck-queued-recovery-905.md`

## Tasks & Steps

### Task 3.1 — Tích hợp `scheduled.ts` và cập nhật `scheduled.test.ts`
- Goal: Đưa `runStuckNotificationRecoveryCron` vào vị trí thứ 3 trên trigger `*/10 * * * *` với cô lập lỗi và lazy `getMailer`.
- Target files and symbols:
  - `apps/server/src/lib/scheduled.ts` (`ScheduledDispatchDeps`, `executeStuckNotificationRecovery`, `dispatchScheduledCron`)
  - `apps/server/src/lib/scheduled.test.ts` (`emptyStuckRecoveryResult`, `describe("dispatchScheduledCron", ...)`)
- Steps:
  1. Trong `apps/server/src/lib/scheduled.ts`:
     - Import `sanitizeDeliveryError` từ `./notifications/deliver` và `runStuckNotificationRecoveryCron` từ `./notifications/recover-stuck-queued`.
     - Thêm `runStuckNotificationRecovery?: typeof runStuckNotificationRecoveryCron;` vào `ScheduledDispatchDeps`.
     - Tạo helper `executeStuckNotificationRecovery(controller, deps)` gọi `runStuckNotificationRecovery` với `db: deps.db`, `getMailer: () => resolveMailer({ get mailer() { return deps.getMailer(); } })`, `studentOrigin: deps.studentOrigin`, `now`, `retryDelaysMs: deps.retryDelaysMs`, `sendIntervalMs: deps.sendIntervalMs`.
     - Trong nhánh `controller.cron === ZOOM_RECORDING_SYNC_CRON`, gọi `await executeStuckNotificationRecovery(controller, deps)` ngay sau `executeSessionLinkReminder` và TRƯỚC `runZoomSync`, bọc trong `try/catch` (`firstError ??= error; const message = error instanceof Error ? error.message : String(error); console.error("[cron] stuck notification recovery failed:", sanitizeDeliveryError(message).rawError);`). Cập nhật JSDoc mô tả đủ 4 bước.
  2. Trong `apps/server/src/lib/scheduled.test.ts`:
     - Khai báo `emptyStuckRecoveryResult` và truyền `runStuckNotificationRecovery` mock cho mọi test `*/10 * * * *` đang dùng `fakeDb` (dòng 149-425).
     - Kiểm tra thứ tự thực thi 4 bước: `["reminder", "session-link", "stuck-recovery", "zoom"]` ở khung `23:00 UTC` và `["session-link", "stuck-recovery", "zoom"]` ngoài khung `23:00 UTC`.
     - Bổ sung test khi `runStuckNotificationRecovery` ném lỗi → `runZoomSync` vẫn chạy, sau cùng rethrow lỗi từ recovery.
     - Giữ nguyên xác nhận `expect(getMailer).not.toHaveBeenCalled()` khi không có email/recovery cần mailer.
- Success criteria: Toàn bộ `scheduled.test.ts` pass 100%, đảm bảo thứ tự, cô lập lỗi và lazy `getMailer`.
- Verify: `pnpm --filter server exec vitest run src/lib/scheduled.test.ts` thoát mã `0`.

### Task 3.2 — Cập nhật `docs/production-release-runbook.md` và `CHANGELOG.md`
- Goal: Tài liệu hóa vận hành migration `0109`, cơ chế cron recovery trên `*/10 * * * *`, và ghi changelog tiếng Việt cho `#905`.
- Target files and symbols:
  - `docs/production-release-runbook.md` (mô tả cron tại dòng ~1010 và mục migration `0109` sau dòng 1115)
  - `CHANGELOG.md` (dưới `## 2026-12-01` → `### Added`)
- Steps:
  1. Đọc lại dòng `1005-1015` và `1108-1115` của `docs/production-release-runbook.md`.
  2. Cập nhật dòng mô tả cron `*/10 * * * *` bổ sung bước 3 `runStuckNotificationRecoveryCron` trước `runRecordingSyncCron`.
  3. Thêm mục `## Phục hồi bản ghi thông báo kẹt ở trạng thái queued (migration 0109) — issue #905` sau mục `0108`, nêu rõ: additive-only (`queued_at` nullable + `notification_record_status_queued_idx`), nhắc bookmark D1 Time Travel trước promote, `/readyz` cộng thêm `1` cột + `1` index, không lùi riêng Worker về trước `0109`, không `DROP COLUMN`/`DROP INDEX` tay.
  4. Trong `CHANGELOG.md`, thêm mục `### Added` dưới `## 2026-12-01` ghi nhận tính năng `#905` bằng tiếng Việt (không chạm `package.json`).
- Success criteria: Docs và changelog phản ánh đúng mã nguồn và quy ước repo.
- Verify: `grep -n "0109" docs/production-release-runbook.md && grep -n "905" CHANGELOG.md` thoát mã `0`.

### Task 3.3 — Local Code Review, Đồng bộ `origin/develop`, 4 Quality Gates & Ship Beta + Merge + POT
- Goal: Review sạch diff, vượt 4 gate local, ship PR beta vào `develop`, review/reply/Kongming post-PR gate, merge, đợi CI + Deploy Staging xanh và đăng POT lên `#905`.
- Target files and symbols: toàn bộ diff nhánh `vinh19410/feat-notifications-c-ch-d-n-ph-c-h-i-b-n-ghi-not`, `plans/journals/2026-12-01-notifications-stuck-queued-recovery-905.md`, PR & Issue `#905`
- Steps:
  1. Gọi `code-reviewer` subagent fresh-context review `git diff` (Critical/Important/Minor); sửa toàn bộ Critical/Important nếu có và rerun test liên quan.
  2. Chạy `git fetch origin develop && git merge origin/develop --no-edit` (kiểm tra không xung đột số migration `0109` hoặc `CHANGELOG.md`).
  3. Chạy tuần tự 4 local gates (KHÔNG chạy full E2E ở local):
     - `pnpm exec biome check .` (nếu có lỗi format thì chạy `pnpm check:fix` rồi kiểm tra lại `pnpm exec biome check .`)
     - `pnpm check-types`
     - `pnpm build`
     - `pnpm test`
  4. Viết journal `plans/journals/2026-12-01-notifications-stuck-queued-recovery-905.md` và cập nhật `status: completed` cho Phase 3, `ak plan update <PLAN_DIR> --status completed`, `ak plan reindex`.
  5. Gọi `kongming` Checkpoint 4 (pre-ship) với đầy đủ bằng chứng review + 4 local gates.
  6. Stage đúng file thuộc `#905` (scan bí mật), commit conventional (`feat(notifications): add stuck queued recovery cron and queued_at tracking (#905)`), push lên `origin`, mở PR nhắm `develop` (`Closes #905`), chạy `ak plan update <PLAN_DIR> --linked-pr <PR_NUMBER>`.
  7. Thực hiện `/ak-review-pr <PR_NUMBER> --fix --reply --advice`: review diff PR, sửa nếu có actionable, chờ PR CI terminal-green, post formal review lên PR, chạy Kongming Checkpoint 5 đăng assessment + next steps lên **CẢ PR và issue #905**, gắn nhãn `ready to ship beta` lên issue #905 & PR (gỡ `in progress`).
  8. Merge PR vào `develop` (`gh pr merge <PR_NUMBER> --squash`), theo dõi `CI` và `Deploy Staging` của merge commit trên `develop` tới khi terminal-green, chạy `ak plan close <PLAN_DIR>`, và đăng POT comment đầy đủ lên `#905` (xác minh lại bằng `gh issue view 905 --comments`).
- Success criteria: PR đã `MERGED` vào `develop`, `CI` & `Deploy Staging` xanh, `#905` có comment Kongming + POT + nhãn `ready to ship beta`, plan index closed.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm build && pnpm test` thoát mã `0` trước commit, và `gh pr view <PR_NUMBER> --json state,baseRefName` báo `state: "MERGED"` trên `develop` kèm POT trên `#905`.

## Verification
- `pnpm --filter server exec vitest run src/lib/scheduled.test.ts`
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm build`
- `pnpm test`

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
