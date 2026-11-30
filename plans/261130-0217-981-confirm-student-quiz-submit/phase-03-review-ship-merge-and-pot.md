---
phase: 3
title: "Phase 3: Quality Gates, Code Review, Beta Ship, Merge & POT"
status: done
priority: P1
effort: "30m"
dependencies: [1, 2]
---

# Phase 3: Quality Gates, Code Review, Beta Ship, Merge & POT

## Goal

Vượt qua toàn bộ local gate (`biome`, `check-types`, `student` test, `build`), hoàn tất code review + cổng tư vấn `kongming`, phát hành PR beta vào `develop`, xử lý review/fix/reply, merge và theo dõi CI + Deploy Staging xanh, đóng plan và đăng POT comment đầy đủ lên issue #981.

## Files to Create / Modify

- Modify: `plans/261130-0217-981-confirm-student-quiz-submit/plan.md` (status -> `completed`)
- Modify: `plans/261130-0217-981-confirm-student-quiz-submit/phase-01-dialog-and-take-view-tdd.md`..`phase-03-review-ship-merge-and-pot.md` (status -> `done`)
- Create (optional per journal config): `plans/journals/2026-11-30-confirm-student-quiz-submit-981.md`

## Tasks & Steps

### Task 3.1 — Local quality gates, Kongming Checkpoint 2, and Code Review
- **Goal:** Xác minh toàn bộ repo sạch lint/type/test/build và được reviewer độc lập + `kongming` duyệt trước khi ship.
- **Target files and symbols:** Toàn bộ thay đổi trong workspace.
- **Steps:**
  1. Chạy tuần tự `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student test`, `pnpm build`.
  2. Gọi `kongming` (Checkpoint 2) với tóm tắt diff, kết quả unit test, 6 E2E spec và ảnh chụp.
  3. Gọi subagent `code-reviewer` kiểm tra diff toàn diện; sửa mọi finding Critical/Important rồi chạy lại các kiểm chứng liên quan.
  4. Gọi `kongming` (Checkpoint 3) trước khi commit/ship.
- **Success criteria:** 0 lỗi biome, 0 lỗi TypeScript, toàn bộ `student` unit test pass, 0 Critical/Important review finding còn sót.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter student test && pnpm build` exits 0.

### Task 3.2 — Ship Beta PR to `develop` and run PR review + Kongming post-PR gate
- **Goal:** Tạo PR beta chuẩn tiếng Việt với ảnh permalink theo SHA, vượt CI PR và hoàn tất cổng review + `kongming`.
- **Target files and symbols:** Branch `vinh19410/feat-issue-981-vibe`, PR targeting `develop`, issue #981.
- **Steps:**
  1. Sync với `origin/develop` (`git fetch origin develop && git merge --no-edit origin/develop`). Nếu có merge commit mới, chạy lại các gate cần thiết.
  2. Kiểm tra cấu hình journal (`ak config prefs resolve --json`); viết journal nếu bật, hoặc ghi nhận skip.
  3. Cập nhật `status: completed`/`done` trong các file plan, chạy `ak plan update --status completed`.
  4. Stage và commit đúng các file của #981 bằng conventional commit (`fix(student): require confirmation dialog before submitting quiz (#981)`).
  5. Push branch và tạo PR vào `develop` kèm ảnh POT dùng permalink theo `<head-sha>`, sau đó chạy `ak plan update --linked-pr <pr>`.
  6. Theo dõi `gh pr checks <pr> --watch` tới khi xanh; review/fix/reply trên PR; chạy cổng `kongming` hậu-PR và đăng đánh giá lên cả PR lẫn issue #981.
  7. Gắn nhãn `ready to ship beta` cho issue #981 và PR, gỡ `in progress` khỏi issue #981.
- **Success criteria:** PR checks terminal & green, đã đăng review và đánh giá Kongming trên PR + issue #981, nhãn `ready to ship beta` đã gắn.
- **Verify:** `gh pr checks <pr>` báo toàn bộ checks pass.

### Task 3.3 — Merge PR, watch `develop` CI + Deploy Staging, close plan & post POT
- **Goal:** Squash-merge vào `develop`, đợi `CI` và `Deploy Staging` xanh, đóng plan index và đăng POT lên #981.
- **Target files and symbols:** Issue #981, PR on `develop`, plan index.
- **Steps:**
  1. Squash-merge PR (`gh pr merge <pr> --squash`).
  2. Lấy merge SHA trên `origin/develop`, theo dõi đồng thời các run `CI` và `Deploy Staging` cho merge SHA tới khi `completed` / `success`.
  3. Đóng plan index bằng `ak plan close <id>` (không xoá file plan).
  4. Đăng comment POT tiếng Việt lên issue #981 (đủ PR, head SHA, merge SHA, plan, AC evidence, link ảnh SHA đã kiểm chứng tồn tại trên GitHub, kết quả lệnh local gates + 6 E2E specs, link CI/Deploy Staging runs, ghi chú follow-up `PlacementTestRunner`), sau đó đọc lại bằng `gh issue view 981 --comments`.
- **Success criteria:** Cả `CI` và `Deploy Staging` trên `develop` đều `success`, POT comment hiển thị đầy đủ trên #981.
- **Verify:** `gh issue view 981 --comments` có POT comment chuẩn và `gh run list --branch develop --commit <merge-sha>` đều `success`.

## Verification

- `pnpm exec biome check . && pnpm check-types && pnpm --filter student test && pnpm build` exits 0
- `gh pr checks <pr>` passes
- `gh run list --branch develop --commit <merge-sha>` shows `CI` and `Deploy Staging` `success`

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
