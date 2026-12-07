---
title: "Phase 4: Dual-Stage Ship and POT"
status: todo
---

# Phase 4: Dual-Stage Ship and POT

## Goal
Ship thay đổi theo quy trình `--both --ship --advice` (Beta PR vào `develop` → review + Kongming gate + merge + Deploy Staging xanh → release branch từ `origin/main` cherry-pick đúng commit của feature → Stable PR vào `main` → CI + 6-shard E2E + review + Kongming gate + merge + Deploy Production xanh) và đăng comment POT kèm ảnh permalink SHA lên GitHub issue.

## Files to Create / Modify
- Modify: `plans/261207-0757-grading-draft-publish/plan.md` (status completed)

## Tasks & Steps

### Task 4.1 — Stage 1: Ship Beta PR vào `develop`, review, Kongming gate và đợi Deploy Staging xanh
- **Goal:** Đưa thay đổi lên `develop` và xác nhận `CI` + `Deploy Staging` xanh hoàn toàn.
- **Target files and symbols:** Branch `vinh19410/feat-grading-draft-publish`.
- **Steps:**
  1. Commit các file thuộc phạm vi task với conventional commit, push lên `origin`, tạo Beta PR vào `develop` (`Refs #<ISSUE_NUMBER>`), gắn `ak plan update --linked-pr <BETA_PR>`.
  2. Chạy `/ak-review-pr <BETA_PR_URL> --fix --reply --advice`, đợi CI PR xanh, spawn `kongming` đăng đánh giá lên Beta PR + issue, gắn nhãn `ready to ship beta` và gỡ `in progress`.
  3. Merge Beta PR (`gh pr merge --squash`) và theo dõi `CI` + `Deploy Staging` trên `develop` tới khi terminal xanh.
- **Success criteria:** Beta PR đã merge vào `develop` và workflow `Deploy Staging` xanh.
- **Verify:** `gh run list --branch develop --limit 5 --json status,conclusion,workflowName` shows terminal `success` for the merge commit.

### Task 4.2 — Stage 2: Ship Stable PR vào `main`, đợi E2E + Deploy Production xanh và đăng POT
- **Goal:** Tạo release branch sạch từ `origin/main` chỉ chứa commit của issue, pass toàn bộ CI + 6-shard E2E, merge vào `main`, xác nhận `Deploy Production` xanh và đăng POT lên issue.
- **Target files and symbols:** Branch `release/<ISSUE_NUMBER>-grading-draft-publish-main`.
- **Steps:**
  1. Fetch `origin/main`, tạo nhánh `release/<ISSUE_NUMBER>-grading-draft-publish-main` từ `origin/main`, cherry-pick commit từ Beta merge (xử lý gọn xung đột `CHANGELOG.md` nếu có), kiểm tra `git log origin/main..HEAD` chỉ gồm commit của issue, chạy lại lint/typecheck/tests trên nhánh release.
  2. Push và tạo Stable PR vào `main` (`Closes #<ISSUE_NUMBER>`), đợi `CI` + 6-shard `E2E` xanh, chạy `/ak-review-pr <STABLE_PR_URL> --fix --reply --advice` và Kongming post-PR gate (đăng comment lên Stable PR + issue).
  3. Gắn nhãn `ready to ship stable` (gỡ `ready to ship beta`), merge Stable PR, đợi `Deploy Production` trên `main` xanh, đóng plan (`ak plan close`).
  4. Đăng comment POT lên issue `#<ISSUE_NUMBER>` với permalink ảnh theo exact commit SHA trên `main` và kiểm tra lại comment bằng `gh issue view <ISSUE_NUMBER> --json comments`.
- **Success criteria:** Stable PR đã merge vào `main`, `Deploy Production` xanh, comment POT đầy đủ bằng chứng và link ảnh đúng SHA.
- **Verify:** `gh run list --branch main --limit 5 --json status,conclusion,workflowName` shows terminal `success` and `gh issue view <ISSUE_NUMBER> --json comments` contains verified POT.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
