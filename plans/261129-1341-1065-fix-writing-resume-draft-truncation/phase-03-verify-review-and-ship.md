---
phase: 3
title: "Phase 3: Verify, Code Review & Beta Ship"
status: done
priority: P1
effort: "30m"
dependencies: [1, 2]
---

# Phase 3: Verify, Code Review & Beta Ship

## Goal

Chạy đầy đủ local gates (`biome check`, `check-types`, unit tests), thực hiện review cục bộ + các checkpoint `kongming` (`--advice`), ship PR beta vào `develop`, review/fix/merge PR, theo dõi CI/deploy-staging xanh và đăng POT lên issue #1065.

## Files to Create / Modify

- Modify: `plans/261129-1341-1065-fix-writing-resume-draft-truncation/plan.md` (status completed trước khi commit)
- Modify: `plans/261129-1341-1065-fix-writing-resume-draft-truncation/phase-*.md` (status done)

## Tasks & Steps

### Task 3.1 — Run full local quality gates & post-implementation `kongming` checkpoint
- **Goal:** Xác minh lint, typecheck và toàn bộ unit test bị ảnh hưởng đều xanh trên Node v24.
- **Target files and symbols:** Workspace `student`, `@teacher-os/ui`, `server`.
- **Steps:**
  1. Kiểm tra `node -v` là `v24.*`.
  2. Chạy `pnpm exec biome check .` và `pnpm check-types`.
  3. Chạy `pnpm --filter student test`, `pnpm --filter @teacher-os/ui test`, và `pnpm --filter server exec vitest run src/routes/student-quiz.test.ts src/routes/student-practice.test.ts`.
  4. Spawn `kongming` cho checkpoint hậu-triển khai kèm diff summary và output kiểm tra.
- **Success criteria:** Toàn bộ lệnh exit 0; `kongming` trả `GO`.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter student test && pnpm --filter @teacher-os/ui test && pnpm --filter server exec vitest run src/routes/student-quiz.test.ts src/routes/student-practice.test.ts` exits 0.

### Task 3.2 — Local `code-reviewer`, fix findings & pre-ship `kongming` checkpoint
- **Goal:** Đảm bảo không còn lỗi Critical/Important trước khi mở PR.
- **Target files and symbols:** `git diff origin/develop`.
- **Steps:**
  1. Spawn subagent `code-reviewer` với ngữ cảnh độc lập để rà toàn bộ `git diff origin/develop`.
  2. Khắc phục mọi phát hiện Critical/Important (nếu có) rồi chạy lại gate kiểm tra.
  3. Spawn `kongming` báo cáo kết quả review + xác nhận sẵn sàng ship beta.
- **Success criteria:** 0 Critical / 0 Important còn tồn; các gate xanh sau chỉnh sửa cuối.
- **Verify:** Gate xác minh sau chỉnh sửa cuối exit 0.

### Task 3.3 — Ship Beta PR, PR review/fix/reply, post-PR `kongming` gate, merge & POT
- **Goal:** Mở PR vào `develop`, review PR, đăng bình luận `kongming` bắt buộc trên PR & issue #1065, gắn nhãn `ready to ship beta`, merge vào `develop`, theo dõi CI/deploy-staging xanh và đăng comment POT lên issue #1065.
- **Target files and symbols:** PR vào `develop`, issue `#1065`.
- **Steps:**
  1. Cập nhật status plan/phase sang `completed`/`done`, commit các file thuộc phạm vi task và push lên `origin`.
  2. Tạo PR `--base develop` tham chiếu `Closes #1065`, chờ `gh pr checks --watch` xanh.
  3. Thực hiện review PR trên diff thực tế, xử lý nếu có phát hiện, đăng review lên PR.
  4. Spawn `kongming` thực hiện mandatory post-PR review gate và đăng đánh giá + next steps lên cả PR lẫn issue #1065.
  5. Gắn nhãn `ready to ship beta` cho PR và issue #1065 (gỡ `in progress`).
  6. Merge PR vào `develop` (`gh pr merge --squash --delete-branch=false`), theo dõi workflow `ci.yml` và `deploy-staging.yml` trên commit merge đến khi terminal green.
  7. Đăng comment POT chi tiết lên issue #1065 và kiểm tra lại bằng `gh issue view 1065 --comments`.
- **Success criteria:** PR đã merge vào `develop`, CI & deploy-staging xanh, comment `kongming` và comment POT đã đăng trên issue #1065.
- **Verify:** `gh pr view <pr> --json state,mergedAt` có `state: "MERGED"`, `gh run list --branch develop --commit <sha>` toàn bộ green, và `gh issue view 1065 --comments` chứa POT.

## Verification

- `pnpm exec biome check . && pnpm check-types` exits 0
- `gh pr view <pr> --json state` shows `MERGED` and `develop` CI + `deploy-staging.yml` runs conclude `success`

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
