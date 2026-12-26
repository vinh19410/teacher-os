---
phase: 4
title: "Phase 4: Review, Ship Beta PR, Merge & CI"
status: completed
priority: P1
effort: "1h"
dependencies: [3]
---

# Phase 4: Review, Ship Beta PR, Merge & CI

## Goal

Hoàn tất local code review, mở Beta PR vào `develop`, đăng POT lên issue, review/fix/reply PR, chạy Mandatory Post-PR Kongming review gate, merge vào `develop` và theo dõi CI xanh.

## Files to Create / Modify

- Modify: Plan metadata (`status: completed`, `--linked-pr`, close index sau merge)

## Tasks & Steps

### Task 4.1 — Local code review & Kongming Checkpoint #4
- **Goal:** Rà soát toàn bộ diff bằng fresh-context `code-reviewer` và xử lý mọi lỗi Critical/Important.
- **Target files and symbols:** Toàn bộ file thay đổi trên nhánh `vinh19410/fix-self-study-teacher`.
- **Steps:**
  1. Spawn `code-reviewer` kiểm tra spec compliance, IDOR/security, edge cases, a11y, test quality.
  2. Sửa mọi Critical/Important findings và re-verify gates bị ảnh hưởng.
  3. Spawn `kongming` cho Checkpoint #4 xác nhận sẵn sàng ship beta.
- **Success criteria:** 0 Critical / 0 Important findings còn tồn đọng; Kongming đồng ý Go.
- **Verify:** `pnpm exec biome check . && pnpm check-types` exits 0.

### Task 4.2 — Ship Beta PR, post POT on Issue, review-pr & merge to develop
- **Goal:** Tạo PR vào `develop`, đăng POT đầy đủ lên Issue, review-fix-reply, chạy post-PR Kongming gate, merge và theo dõi CI `develop`.
- **Target files and symbols:** GitHub Issue `#<ISSUE_NUM>` & Beta PR tới `develop`.
- **Steps:**
  1. Merge `origin/develop` nếu có commit mới, chạy `ak plan update <plan-id> --status completed`, commit & push lên `origin/vinh19410/fix-self-study-teacher`.
  2. Tạo PR tới `develop` (tiếng Việt, `Closes #<ISSUE_NUM>`), link `--linked-pr`, đăng comment POT kèm ảnh permalink theo commit SHA lên Issue `#<ISSUE_NUM>`.
  3. Chờ `gh pr checks <PR_NUM> --watch` xanh; rà soát PR diff, reply review, chạy Mandatory Post-PR `kongming` gate và đăng nhận xét lên PR + Issue.
  4. Gắn nhãn `ready to ship beta` (gỡ `in progress`), merge PR vào `develop`, chạy `ak plan close <plan-id>`, theo dõi CI / `deploy-staging.yml` trên `develop` tới khi xanh.
- **Success criteria:** Beta PR đã merge vào `develop` và CI/deploy trên `develop` kết thúc xanh.
- **Verify:** `gh pr view <PR_NUM> --json state,mergedAt` cho thấy `MERGED` và `gh run list --branch develop --limit 3` terminal `success`.

## Verification

- `gh issue view <ISSUE_NUM> --comments` có comment POT đầy đủ và ảnh hiển thị đúng SHA.
- `gh pr view <PR_NUM> --json state` là `MERGED` và CI `develop` xanh.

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
