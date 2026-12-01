---
phase: 3
title: "Phase 3: Review, Ship Beta, Merge & CI/POT"
status: todo
priority: P2
effort: "30m"
dependencies: [2]
---

# Phase 3: Review, Ship Beta, Merge & CI/POT

## Goal
Cập nhật `CHANGELOG.md`, vượt qua mọi local gates (`biome`, `check-types`, tests, `build`), hoàn tất local code review + Kongming checkpoints, viết journal, mở PR beta vào `develop`, review/fix/reply PR, gắn nhãn `ready to ship beta`, squash merge vào `develop`, theo dõi CI + Deploy Staging xanh, và đăng Kongming post-PR gate + POT comment lên #984.

## Files to Create / Modify
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-01-student-quiz-loading-transition-984.md` (nếu journal auto không opt-out)

## Tasks & Steps

### Task 3.1 — Cập nhật `CHANGELOG.md` & chạy local gates
- Goal: Ghi nhận fix #984 dưới `## 2026-12-01` → `### Fixed` trong `CHANGELOG.md` và xác nhận tất cả local gates đều xanh.
- Target files and symbols: `CHANGELOG.md`.
- Steps:
  1. Thêm mục fix #984 vào `CHANGELOG.md` (không sửa `package.json`).
  2. Chạy `pnpm exec biome check .` (dùng `pnpm check:fix` nếu cần format), `pnpm check-types`, `pnpm --filter student test`, `pnpm --filter student build`.
- Success criteria: Toàn bộ 4 lệnh đều exit 0.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm --filter student test && pnpm --filter student build` exits 0.

### Task 3.2 — Local Code Review & Kongming Checkpoints 2–3
- Goal: Thực hiện fresh-context review trên `git diff origin/develop` và chốt GO với Kongming trước khi ship.
- Target files and symbols: Toàn bộ `git diff origin/develop`.
- Steps:
  1. Gửi Kongming Checkpoint 2 (Post-Implementation): diff summary, bundle size so baseline, unit test + E2E lẻ + POT screenshots.
  2. Spawn `code-reviewer` subagent review `git diff origin/develop` (2 pass: Critical + Informational); sửa mọi finding Critical/Important và re-run gates nếu có sửa code.
  3. Gửi Kongming Checkpoint 3 (Pre-Ship): kết quả review và thay đổi sau review.
- Success criteria: 0 Critical, 0 Important còn tồn đọng; Kongming xác nhận GO.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm --filter student test` exits 0.

### Task 3.3 — Ship Beta PR, Review/Fix/Reply, Merge, CI Convergence & POT
- Goal: Đưa bản sửa lỗi lên `develop` qua PR beta, review/reply sạch sẽ, merge xanh CI & Deploy Staging, đóng plan index và hoàn tất POT trên #984.
- Target files and symbols: PR vào `develop`, Issue #984, `plans/journals/2026-12-01-student-quiz-loading-transition-984.md`.
- Steps:
  1. `git fetch origin develop && git merge origin/develop --no-edit` (chạy lại gates nếu có commit mới từ `develop`).
  2. Viết journal tại `plans/journals/2026-12-01-student-quiz-loading-transition-984.md` (trừ khi preference là `false`).
  3. Chốt 3 phase (`ak plan check`) và `ak plan update <planId> --status completed`.
  4. Stage đúng file thuộc phạm vi, commit `fix(student): show immediate quiz loading skeleton on assignment navigation (#984)`, push lên origin, mở PR beta vào `develop` với đủ 7 mục tiếng Việt + `Closes #984` + `Ship Mode: beta`, gắn `--linked-pr`.
  5. Chạy `/ak-review-pr <prNumber> --fix --reply --advice`, đợi PR checks terminal-green, Kongming Checkpoint 4, đăng review/comment lên PR, gắn nhãn `ready to ship beta` cho #984 và PR, gỡ `in progress`.
  6. Kongming Checkpoint 5 (Pre-Merge) → `gh pr merge <prNumber> --squash` → theo dõi CI & Deploy Staging trên `develop` tới `success` → `ak plan close <planId>`.
  7. Kongming Checkpoint 6 (Post-PR Review Gate) đăng lên PR & issue #984, rồi đăng comment POT đầy đủ (kèm permalink 4 ảnh theo `<merge-sha>`) lên #984 và xác minh bằng `gh issue view 984 --comments`.
- Success criteria: PR merged vào `develop`, CI & Deploy Staging `success`, comment Kongming và POT hiển thị đúng `<merge-sha>` trên #984.
- Verify: `gh issue view 984 --comments` hiển thị comment POT với link ảnh hợp lệ đúng `<merge-sha>`.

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
