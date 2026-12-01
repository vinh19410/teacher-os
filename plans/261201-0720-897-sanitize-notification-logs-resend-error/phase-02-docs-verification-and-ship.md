---
phase: 2
title: "Phase 2: Changelog, Local Review, Quality Gates & Beta Ship"
status: completed
priority: P2
effort: "30m"
dependencies: [1]
---

# Phase 2: Changelog, Local Review, Quality Gates & Beta Ship

## Goal
Đồng bộ `origin/develop`, review code nội bộ với subagent ngữ cảnh sạch, cập nhật `CHANGELOG.md` và journal, chạy đủ 4 local quality gates trên diff cuối cùng trước commit, mở beta PR nhắm `develop`, giao toàn quyền review/reply/merge/CI-watch PR cho luồng `ak-review-pr --fix --reply --merge --advice`, xác nhận `Deploy Staging` xanh và hoàn tất báo cáo POT trên Issue `#897`.

## Files to Create / Modify
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-01-sanitize-notification-logs-resend-error-897.md`
- Update: `plans/261201-0720-897-sanitize-notification-logs-resend-error/plan.md` & `phase-02-docs-verification-and-ship.md`

## Tasks & Steps

### Task 2.1 — Đồng bộ `origin/develop`, Local Code Review & Test Audit
<!-- Updated: Red-Team Review - merge origin/develop and review code BEFORE editing CHANGELOG.md per ak-ship workflow -->
- Goal: Đảm bảo nhánh đồng bộ `origin/develop` và code thay đổi đạt `0 Critical / 0 Important` trước khi chốt release metadata.
- Target files and symbols: toàn bộ diff nhánh `vinh19410/chore-server-sanitize-raw-error-log-in-notificat`
- Steps:
  1. Chạy `git fetch origin develop && git merge origin/develop --no-edit`.
  2. Gọi subagent `code-reviewer` fresh-context review `git diff origin/develop`; sửa toàn bộ phát hiện Critical/Important (nếu có) và chạy lại test liên quan.
- Success criteria: Nhánh đồng bộ `origin/develop` và review nội bộ đạt `0 Critical / 0 Important`.
- Verify: `git status -sb` sạch xung đột và không còn phát hiện Critical/Important nào chưa xử lý.

### Task 2.2 — Cập nhật `CHANGELOG.md`, Ghi Journal, Chạy 4 Local Quality Gates & Kongming Checkpoint 4
<!-- Updated: Red-Team Review - write changelog/journal before running final biome/check-types/build/test gates and committing -->
- Goal: Ghi nhận thay đổi `#897` vào `CHANGELOG.md` và journal, sau đó xác minh cả 4 local gates đều pass trên bộ file cuối cùng sắp commit.
- Target files and symbols: `CHANGELOG.md` (dưới mục `## 2026-12-01` → `### Fixed` hiện có tại lines 13–21), `plans/journals/2026-12-01-sanitize-notification-logs-resend-error-897.md`
- Steps:
  1. Đọc lại đầu `CHANGELOG.md` (lines 1–25) và thêm 1 gạch đầu dòng tiếng Việt dưới `## 2026-12-01` → `### Fixed` (không tạo trùng heading `## 2026-12-01` và không sửa `package.json`) mô tả việc chuẩn hoá `.catch` + fail-open của `triggerResendDelivery` trong `notification-logs.ts` qua `sanitizeDeliveryError` và che đuôi `\nparams: ...` của `DrizzleQueryError` trong `deliver.ts`, kết thúc bằng `(#897)`.
  2. Tạo nhật ký kỹ thuật tiếng Việt tại `plans/journals/2026-12-01-sanitize-notification-logs-resend-error-897.md`.
  3. Chạy tuần tự 4 lệnh gate local (không chạy full E2E ở local):
     - `pnpm exec biome check .` (nếu lỗi format thì chạy `pnpm check:fix` rồi xác minh lại `pnpm exec biome check .`)
     - `pnpm check-types`
     - `pnpm build`
     - `pnpm test`
  4. Chạy Kongming Checkpoint 4 (Pre-Ship) với kết quả review và 4 gate.
- Success criteria: `CHANGELOG.md` và journal có mặt, và cả 4 local gate thoát mã `0`.
- Verify: `grep -n "897" CHANGELOG.md && pnpm exec biome check . && pnpm check-types && pnpm build && pnpm test` thoát mã `0`.

### Task 2.3 — Finalize Plan Status, Commit/Push, Mở Beta PR & Hoàn Tất Review/Merge/CI/POT
<!-- Updated: Red-Team Review - use CLI for status updates, verify PR body sections explicitly, avoid duplicating ak-review-pr --merge ownership, and watch Deploy Staging -->
- Goal: Chốt trạng thái plan trước commit, push nhánh, mở beta PR nhắm `develop`, hoàn tất luồng review/merge/CI convergence, xác nhận `Deploy Staging` xanh, đăng bình luận Kongming + POT lên `#897`, và đóng plan index.
- Target files and symbols: `plans/261201-0720-897-sanitize-notification-logs-resend-error/plan.md`, PR & Issue `#897`
- Steps:
  1. Đánh dấu các Acceptance Criteria local đã đạt trong `plan.md`, cập nhật `phase-02-docs-verification-and-ship.md` và chạy `ak plan update teacher-os/261201-0720 --status completed` (thay vì sửa tay frontmatter status của `plan.md`).
  2. Stage đúng các file thuộc phạm vi task (`apps/server/src/lib/notifications/deliver.ts`, `apps/server/src/routes/notification-logs.ts`, `apps/server/src/lib/notifications/notifications.test.ts`, `apps/server/src/routes/notification-logs.test.ts`, `CHANGELOG.md`, `plans/261201-0720-897-sanitize-notification-logs-resend-error/*`, `plans/journals/2026-12-01-sanitize-notification-logs-resend-error-897.md`), kiểm tra `git diff --cached` không có secret hay file thừa, commit (`chore(server): sanitize raw error log in notification-logs resend delivery catch (#897)`), và push lên `origin` (`git push -u origin vinh19410/chore-server-sanitize-raw-error-log-in-notificat`).
  3. Tạo PR nhắm `develop` với đầy đủ 9 mục tiếng Việt theo `ak-ship/references/pr-template.md` và `ak-review-pr/references/pr-body-contract.md` (`Closes #897 — ...`), kiểm chứng body PR đã tạo có đủ 9 mục bắt buộc qua `gh pr view <PR_NUMBER> --json body -q .body` (do `pr-body-contract.cjs` không tồn tại trong môi trường CLI này), rồi ghi liên kết index-only bằng `ak plan update teacher-os/261201-0720 --linked-pr <PR_NUMBER>`.
  4. Thực hiện luồng `ak-review-pr <PR_NUMBER> --fix --reply --merge --advice` (duy nhất một luồng sở hữu kiểm tra PR CI, formal review qua `_ak_pr_review` có self-PR fallback `COMMENT`, Kongming pre-reply & pre-merge, nhãn `ready to ship beta`, merge vào `develop`, theo dõi `CI` hậu-merge, comment Kongming hậu-PR trên PR, và `ak plan close teacher-os/261201-0720`; nếu `--fix` phát sinh commit sửa thêm thì cập nhật journal/changelog trước khi merge). Đồng thời gắn nhãn `ready to ship beta` và gỡ `in progress` trên Issue `#897`.
  5. Sau khi PR đã `MERGED` vào `develop`, kiểm tra cả 2 workflow run `CI` và `Deploy Staging` cho `mergeCommit.oid` tới khi đều xanh (nếu `CI`/`Deploy Staging` đỏ do lỗi repo, sửa theo nhánh follow-up từ `develop`; nếu lỗi ngoại vi thì ghi nhận external blocker), đăng đánh giá hậu-PR của Kongming lên Issue `#897` (không đăng trùng lên PR nếu bước `ak-review-pr` đã đăng), đăng POT comment đầy đủ lên `#897` và kiểm tra lại bằng `gh api repos/vinh19410/teacher-os/issues/897/comments`, và xác nhận `ak plan close teacher-os/261201-0720` đã đóng index.
- Success criteria: PR đã `MERGED` vào `develop`, `CI` + `Deploy Staging` xanh, `#897` có Kongming review + POT + `ready to ship beta`, và plan index đã close.
- Verify: `gh pr view <PR_NUMBER> --json state,mergedAt,baseRefName` báo `state: "MERGED"` trên `develop` và các workflow run (`CI`, `Deploy Staging`) của merge commit kết thúc thành công.

## Verification
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm build`
- `pnpm test`
- `gh pr view <PR_NUMBER> --json state,mergedAt,baseRefName`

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
