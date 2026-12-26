---
phase: 2
title: "Phase 2: Live Verification, Review & Beta Ship"
status: completed
priority: P1
effort: "1h"
dependencies: ["1"]
---

# Phase 2: Live Verification, Review & Beta Ship

## Goal
Kiểm chứng thực tế trên Chromium với các màn `t-student-detail` và các màn đại diện rủi ro cao (gồm `t-tuition` lazy chart và `t-attendance`), hoàn tất local review, cập nhật changelog/issue/POT, mở PR vào `develop`, merge và theo dõi CI/deploy staging tới khi xanh sạch.

## Files to Create / Modify
- Modify: `CHANGELOG.md`
- Create: `plans/journals/...` (nếu journal auto bật)

## Tasks & Steps

### Task 2.1 — Live Chromium verification cho `t-student-detail` và 13 màn đại diện
- **Goal:** Xác minh `capture.mjs` chụp thành công 6/6 ảnh `t-student-detail` và toàn bộ màn rủi ro cao (gồm lazy chart `t-tuition` và `appSteps` `t-attendance`) không dính skeleton/spinner/placeholder.
- **Target files and symbols:** `scripts/design-compare/capture.mjs`, `.state/raw/new/...` (git-ignored).
- **Steps:**
  1. Chạy `node scripts/design-compare/capture.mjs --side app --force --screens t-student-detail`.
  2. Đọc ảnh `scripts/design-compare/.state/raw/new/t-student-detail/desktop-light.png` bằng `read_file` để kiểm tra trực quan nội dung thật.
  3. Chạy `node scripts/design-compare/capture.mjs --side app --force --screens t-dashboard,t-invoice,t-tuition,t-attendance,t-profile,t-search,s-dashboard,s-vocab-catalog,s-classes,s-quiz-reading,login-teacher,login-reset,pay`.
  4. Đọc các ảnh `desktop-light.png` đại diện (`t-dashboard`, `t-invoice`, `t-tuition`, `t-attendance`, `t-search`, `s-dashboard`, `pay`, `login-teacher`) và kiểm tra `git status --short plans/261020-1446-378-redesign-design-v2/screenshots/` không có thay đổi `*.png` (hoặc file lạ).
- **Success criteria:** Cả 2 lần chạy exit `0`, `0 lỗi`, không tồn tại `scripts/design-compare/.state/errors.log`, ảnh chụp hiển thị đầy đủ UI thật (gồm biểu đồ `RevenueChart` ở `t-tuition`, modal điểm danh ở `t-attendance`, palette ở `t-search`).
- **Verify:** `test ! -f scripts/design-compare/.state/errors.log && test -z "$(git status --short plans/261020-1446-378-redesign-design-v2/screenshots/)"` exits `0`.

### Task 2.2 — Local Code Review, Changelog, Commit & Beta PR
- **Goal:** Review code độc lập, ghi changelog + POT (dạng command + output theo quy ước logic/infra `AGENTS.md`) lên issue #987, tạo PR vào `develop`, review/reply/merge PR và theo dõi CI `develop` tới khi xanh.
- **Target files and symbols:** `CHANGELOG.md`, `plans/261130-1730-987-fix-design-compare-settle-race/*`, GitHub issue #987 & PR.
- **Steps:**
  1. Chạy `code-reviewer` subagent trên `git diff origin/develop`; sửa các lỗi Critical/Important nếu có và chạy lại các gate.
  2. Chạy checkpoint `kongming` trước khi ship.
  3. Đồng bộ `origin/develop` (`git fetch origin develop && git merge origin/develop --no-edit`), thêm mục tiếng Việt vào `CHANGELOG.md` dưới `## 2026-11-30` -> `### Fixed` (không sửa `package.json`), hoàn tất plan (`ak plan update ... --status completed`), chạy lại `pnpm exec biome check . && pnpm check-types && pnpm test:design-compare`.
  4. Stage đúng các file thuộc task, commit theo conventional commit, push lên origin, mở PR `--base develop` theo hợp đồng 7 mục tiếng Việt (ghi `Closes #987` trong mục Issues liên quan), sau đó chạy `ak plan update <plan-id> --linked-pr <pr-number>`, và đăng POT dạng command + output (theo `AGENTS.md` cho bugfix harness/infra) lên issue #987.
  5. Chạy `ak-review-pr` (`--fix --reply --merge --advice`), gắn nhãn `ready to ship beta` (gỡ `in progress`), merge PR vào `develop`, đóng plan index (`ak plan close`), theo dõi CI/deploy staging trên `develop` tới khi terminal green, rồi chạy gate `kongming` hậu-PR đăng nhận xét lên PR và issue #987.
- **Success criteria:** PR đã merge vào `develop`, CI/deploy trên `develop` xanh sạch, POT và nhận xét `kongming` đã đăng đủ trên issue #987 và PR.
- **Verify:** `gh pr view <pr> --json state,mergeCommit` trả `state: "MERGED"` và `gh run list --branch develop --commit <merge-sha> --json status,conclusion` trả `conclusion: "success"`.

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
