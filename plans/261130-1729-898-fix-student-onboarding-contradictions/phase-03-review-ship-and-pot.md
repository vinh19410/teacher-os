---
phase: 3
title: "Phase 3: Review, Ship Beta, Merge & CI/POT"
status: pending
priority: P2
effort: "1h"
dependencies: [2]
---

# Phase 3: Review, Ship Beta, Merge & CI/POT

## Goal
Hoàn tất `CHANGELOG.md`, vượt qua tất cả cổng kiểm tra local, local code review, các checkpoint giám sát `kongming`, mở PR beta vào `develop`, review/fix/reply, squash merge và theo dõi CI + Deploy Staging xanh, rồi đăng POT đầy đủ lên issue #898.

## Files to Create / Modify
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-11-30-student-onboarding-contradiction-898.md`

## Tasks & Steps

### Task 3.1 — Cập nhật `CHANGELOG.md` & chạy toàn bộ local gates
- Goal: Ghi nhận bản sửa lỗi trong `CHANGELOG.md` và xác nhận lint, typecheck, tests, build đều xanh.
- Target files and symbols: `CHANGELOG.md`.
- Steps:
  1. Thêm 1 dòng dưới `## 2026-11-30` → `### Fixed` trong `CHANGELOG.md` mô tả fix #898 (không sửa `package.json`).
  2. Chạy `pnpm exec biome check .` (dùng `pnpm check:fix` nếu cần sửa format), `pnpm check-types`, `pnpm --filter @teacher-os/api test`, `pnpm --filter server test`, `pnpm --filter student test`, `pnpm build`.
- Success criteria: Mọi cổng kiểm tra đều exit 0.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter student test && pnpm build` exits 0.

### Task 3.2 — Local Code Review & Checkpoints `kongming`
- Goal: Thực hiện review fresh-context và chốt GO với `kongming` trước khi ship.
- Target files and symbols: Toàn bộ `git diff origin/develop`.
- Steps:
  1. Gửi bằng chứng implementation + test results cho `kongming` (checkpoint sau Implementation).
  2. Gọi `code-reviewer` subagent (fresh context) kiểm `git diff origin/develop` (2 pass: Critical + Informational); sửa mọi finding Critical/Important và re-run gates nếu sửa code.
  3. Gửi kết quả review cho `kongming` (checkpoint sau Local Review).
- Success criteria: 0 Critical, 0 Important chưa xử lý; `kongming` xác nhận GO.
- Verify: `pnpm exec biome check . && pnpm check-types` exits 0.

### Task 3.3 — Ship Beta PR, Review/Fix/Reply, Merge & Post-Merge CI + POT
- Goal: Mở PR vào `develop`, review/reply, squash merge, chờ CI & Deploy Staging trên `develop` xanh, đăng đánh giá `kongming` và POT comment lên #898.
- Target files and symbols: `plans/journals/2026-11-30-student-onboarding-contradiction-898.md`, PR vào `develop`, Issue #898.
- Steps:
  1. `git fetch origin develop && git merge origin/develop --no-edit`; chạy lại test/check nếu có commit mới từ `develop`.
  2. Viết journal kỹ thuật tại `plans/journals/2026-11-30-student-onboarding-contradiction-898.md`.
  3. Đánh dấu xong 3 phase (`ak plan check`) và cập nhật `ak plan update <planId> --status completed`.
  4. Commit các file thuộc phạm vi (`fix(student,server,api): block contradictory onboarding answers (#898)`), push branch (không force push), tạo PR vào `develop` với đủ 7 mục + `Closes #898` + `Ship Mode: beta` + permalink ảnh POT, gắn `--linked-pr`.
  5. Chạy `ak-review-pr` (review, fix nếu cần, reply, kiểm tra CI checks PR xanh), gắn nhãn `ready to ship beta` cho issue #898 và PR, gỡ `in progress`.
  6. Checkpoint `kongming` pre-merge → squash merge vào `develop` → watch CI & Deploy Staging trên `develop` tới `success` → `ak plan close <planId>`.
  7. Checkpoint `kongming` post-CI-green (đăng nhận xét + next steps lên PR và issue #898) và đăng comment POT hoàn chỉnh kèm ảnh permalink `<merge-sha>` lên issue #898.
- Success criteria: PR merged vào `develop`, CI & Deploy Staging `success`, comment `kongming` và POT đã đăng và xác minh trên #898.
- Verify: `gh issue view 898 --comments` (hoặc REST API comments) hiển thị comment POT đúng `<merge-sha>` và link ảnh hợp lệ.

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
