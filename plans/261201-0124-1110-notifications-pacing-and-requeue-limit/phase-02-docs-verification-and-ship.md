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
Cập nhật `CHANGELOG.md`, đồng bộ `origin/develop`, audit test + review code nội bộ, chạy đủ 4 local quality gates, ghi journal, mở PR beta nhắm `develop`, hoàn tất review/reply/Kongming/POT, merge vào `develop` và theo dõi CI/Deploy Staging tới khi xanh.

## Files to Create / Modify
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-01-notifications-pacing-and-requeue-limit-1110.md`
- Update: `plans/261201-0124-1110-notifications-pacing-and-requeue-limit/plan.md` & phase statuses

## Tasks & Steps

### Task 2.1 — Cập nhật `CHANGELOG.md`
- Goal: Ghi nhận thay đổi `#1110` vào `CHANGELOG.md` theo đúng quy ước tiếng Việt của repo.
- Target files and symbols: `CHANGELOG.md` (thêm mục `## 2026-12-01` → `### Changed` trên đầu danh sách)
- Steps:
  1. Đọc lại đầu `CHANGELOG.md` (lines 1-20) để giữ nguyên phần header và đường kẻ `---`.
  2. Thêm mục `## 2026-12-01` và `### Changed` ngay phía trên `## 2026-11-30` với 1 gạch đầu dòng tiếng Việt mô tả thay đổi trên `apps/server` cho `#1110` (không chạm `package.json`).
- Success criteria: `CHANGELOG.md` ghi nhận chính xác thay đổi `#1110` đúng quy ước.
- Verify: `grep -n "1110" CHANGELOG.md` thoát mã `0` và in ra dòng mới thêm.

### Task 2.2 — Đồng bộ `origin/develop`, Test Audit, Local Code Review & 4 Local Quality Gates
- Goal: Đảm bảo nhánh đồng bộ `origin/develop`, review code không còn Critical/Important, và toàn bộ 4 lệnh gate local pass.
- Target files and symbols: toàn bộ diff nhánh `vinh19410/chore-notifications-b-sung-pacing-sendintervalms`
- Steps:
  1. Chạy `git fetch origin develop && git merge origin/develop --no-edit`.
  2. Audit các test mới thêm trong Phase 1 (kiểm tra mỗi test đều assert cả `sentMails`/`sentCalls` lẫn `sleepDelays`, spy khôi phục trong `finally`, DB cô lập, và proxy chỉ bật `recording` quanh `requeueFailedNotifications`).
  3. Gọi `code-reviewer` subagent fresh-context review `git diff origin/develop`; sửa toàn bộ phát hiện Critical/Important (nếu có) và chạy lại test liên quan.
  4. Chạy tuần tự 4 lệnh gate local (không chạy full E2E ở local):
     - `pnpm exec biome check .` (nếu lỗi format thì chạy `pnpm check:fix` rồi kiểm tra lại `pnpm exec biome check .`)
     - `pnpm check-types`
     - `pnpm build`
     - `pnpm test`
  5. Chạy Kongming Checkpoint 4 (Pre-Ship) với kết quả review và 4 gate.
- Success criteria: Review 0 Critical / 0 Important và cả 4 local gate thoát mã `0`.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm build && pnpm test` thoát mã `0`.

### Task 2.3 — Ghi Journal, Ship Beta PR, Review/Reply/Kongming/POT, Merge & CI Convergence
<!-- Updated: Red-Team Review - follow ak plan CLI status, verify PR body contract, safe label removal, and post POT after merge/Deploy Staging -->
- Goal: Hoàn tất tài liệu kế hoạch, push nhánh, mở PR beta nhắm `develop`, review + post-PR Kongming + nhãn `ready to ship beta` + merge vào `develop` + theo dõi CI/Deploy Staging xanh + đăng POT trên `#1110`.
- Target files and symbols: `plans/journals/2026-12-01-notifications-pacing-and-requeue-limit-1110.md`, PR & Issue `#1110`
- Steps:
  1. Tạo nhật ký kỹ thuật tiếng Việt tại `plans/journals/2026-12-01-notifications-pacing-and-requeue-limit-1110.md`.
  2. Cập nhật `status: completed` cho `phase-02-docs-verification-and-ship.md`, đánh dấu các Acceptance Criteria local đã đạt trong `plan.md` (giữ mục PR/CI/Deploy Staging mở tới bước sau merge hoặc kiểm chứng hậu-merge), và chạy `ak plan update <PLAN_DIR> --status completed` + `ak plan reindex` (không sửa tay bảng Phases).
  3. Kiểm tra lại `git fetch origin develop`, scan secret trên staged diff, commit (`chore(notifications): add sendIntervalMs pacing and clamp requeue batch limit (#1110)`), và push lên `origin`.
  4. Tạo PR nhắm `develop` theo đúng 9 mục tiếng Việt của `ak-ship/references/pr-template.md` và `ak-review-pr/references/pr-body-contract.md` (`Closes #1110 — <title>`, `Relates to #904, #905, #906, #897, #1109`), cập nhật `ak plan update <PLAN_DIR> --linked-pr <PR_NUMBER>`.
  5. Thực hiện luồng `ak-review-pr <PR_NUMBER> --fix --reply --merge --advice`: chờ PR CI (`gh pr checks <PR_NUMBER> --watch`) terminal-green, chạy Kongming Checkpoint 5, đăng formal PR review (`Verdict: Approve`, fallback `--comment` nếu self-PR), chạy mandatory post-PR Kongming comment lên cả PR và `#1110`, gắn nhãn `ready to ship beta` lên cả issue `#1110` và PR (chỉ `--remove-label "in progress"` khi label đó đang có trên issue/PR).
  6. Merge PR vào `develop` (`gh pr merge <PR_NUMBER> --squash`), theo dõi `CI` và `Deploy Staging` trên merge commit tới khi xanh, đăng POT comment đầy đủ (kèm PR, commit/merge SHA, output các gate và trạng thái `Deploy Staging`) lên `#1110` và kiểm tra lại bằng `gh issue view 1110 --comments`, rồi chạy `ak plan close <PLAN_DIR>`.
- Success criteria: PR đã `MERGED` vào `develop`, CI + Deploy Staging xanh (hoặc ghi nhận external blocker có bằng chứng), `#1110` có POT + đánh giá Kongming + `ready to ship beta`, và plan index đã close.
- Verify: `gh pr view <PR_NUMBER> --json state,mergedAt,baseRefName` báo `state: "MERGED"` trên `develop` và các run workflow của merge commit kết thúc thành công.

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
