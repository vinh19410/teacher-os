---
phase: 2
title: "Phase 2: Review, Quality Gates & Dual-Stage Ship"
status: completed
priority: P1
effort: "30m"
dependencies: [1]
---

# Phase 2: Review, Quality Gates & Dual-Stage Ship

## Goal
Xác minh đầy đủ các gate local, hoàn tất code review độc lập, phát hành Stage 1 (Beta PR vào `develop` + Staging CI/Deploy xanh), phát hành Stage 2 (Stable PR cherry-pick vào `main` + bump version + `CHANGELOG.md` + Production CI/E2E/Deploy xanh), và đăng POT lên GitHub issue.

## Files to Create / Modify
- Modify (Stage 2 on `-main` branch only): `package.json`, `CHANGELOG.md`
- Update: `plans/261210-1311-fix-glm-image-illegal-invocation/plan.md`, `plans/261210-1311-fix-glm-image-illegal-invocation/phase-01-glm-fetch-fix-tdd.md`, `plans/261210-1311-fix-glm-image-illegal-invocation/phase-02-review-and-dual-stage-ship.md`

## Tasks & Steps

### Task 2.1 — Run full local quality gates & fresh code review
- Goal: Đảm bảo lint, typecheck, toàn bộ unit/contract tests và build đều pass; hoàn tất review độc lập trước khi ship.
- Target files and symbols: Toàn bộ workspace.
- Steps:
  1. Chạy `pnpm exec biome check .` (nếu cần format thì chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  2. Chạy `pnpm check-types`, `CI=1 pnpm test`, và `pnpm build`.
  3. Spawn `code-reviewer` với fresh context để review `git diff`; sửa mọi Critical/Important finding và chạy lại gate bị ảnh hưởng.
  4. Spawn `kongming` checkpoint trước khi ship beta.
- Success criteria: Toàn bộ gate exits 0, `code-reviewer` Approved (0 Critical, 0 Important), `kongming` GO.
- Verify: `pnpm exec biome check . && pnpm check-types && CI=1 pnpm test && pnpm build` exits 0.

### Task 2.2 — Stage 1: Beta PR into `develop` and wait for Staging CI/Deploy
- Goal: Commit sạch trên nhánh beta `fix/1258-glm-image-illegal-invocation` (không chạm `package.json`/`CHANGELOG.md`), mở Beta PR vào `develop`, review PR, merge và chờ CI + `deploy-staging.yml` xanh.
- Target files and symbols: Git branch `fix/1258-glm-image-illegal-invocation`, Beta PR #1259, GitHub issue #1258.
- Steps:
  1. Hoàn tất đánh dấu plan (`ak plan update --status completed`) và commit tách riêng fix+tests khỏi commit plan.
  2. `git fetch origin develop`, merge nếu `origin/develop` tiến thêm, `git push -u origin vinh19410/fix-glm-image-illegal`.
  3. Tạo Beta PR vào `develop`, gắn `--linked-pr`, chờ `gh pr checks --watch` xanh.
  4. Review/reply PR, chạy `kongming` post-PR review gate, gắn nhãn `ready to ship beta` (gỡ `in progress`), merge squash vào `develop`.
  5. Chờ workflow trên `develop` (`CI` nếu có và `Deploy Staging`) kết thúc `success`.
- Success criteria: Beta PR merged vào `develop` và `Deploy Staging` xanh.
- Verify: `gh run list --branch develop --commit <BETA_MERGE_SHA> --json name,status,conclusion` shows all runs `completed` with `success`.

### Task 2.3 — Stage 2: Stable cherry-pick PR into `main`, Prod Deploy & POT
- Goal: Cherry-pick đúng hotfix lên nhánh mới từ `origin/main` mới nhất (không kéo `#1257`), bump patch version + `CHANGELOG.md`, vượt CI + 6-shard E2E + `Deploy Production`, và đăng POT lên issue.
- Target files and symbols: `package.json`, `CHANGELOG.md` trên nhánh `fix/1258-glm-image-illegal-invocation-main`.
- Steps:
  1. `git fetch origin main develop`; kiểm tra `git show origin/main:package.json` và `git show origin/main:CHANGELOG.md`.
  2. `git checkout -b vinh19410/fix-glm-image-illegal-main origin/main`; `git cherry-pick` các commit của issue này; kiểm tra `git diff origin/main --stat` chỉ chứa file của issue này.
  3. Bump patch version `package.json` và thêm mục `### Fixed` dưới `## 2026-12-10` trong `CHANGELOG.md`.
  4. Chạy lại `pnpm exec biome check . && pnpm check-types && CI=1 pnpm test && pnpm build`, commit `chore(release): ...`, xin `kongming` checkpoint, push và mở Stable PR vào `main`.
  5. Chờ Stable PR checks (`CI` + 6-shard `E2E`) xanh, review/reply PR, chạy `kongming` post-PR review gate, gắn nhãn `ready to ship stable` (gỡ `ready to ship beta`), merge squash vào `main`.
  6. Chờ `Deploy Production` cho merge commit xanh, đóng plan index (`ak plan close`), và đăng POT comment lên GitHub issue.
- Success criteria: Stable PR merged vào `main`, `Deploy Production` xanh, POT comment hiển thị đầy đủ trên issue.
- Verify: `gh run list --branch main --commit <MAIN_MERGE_SHA> --json name,status,conclusion` shows `success` and `gh issue view <ISSUE_NUM> --comments` includes POT.

## Verification
- Beta `Deploy Staging` and Stable `Deploy Production` both conclude with `success`.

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
