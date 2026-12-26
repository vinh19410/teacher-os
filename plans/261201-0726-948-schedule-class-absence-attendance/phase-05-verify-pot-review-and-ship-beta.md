# Phase 5: Quality Gates, POT Screenshots, Review, Docs & Ship Beta

## Goal

Chạy toàn bộ quality gates, chụp ảnh POT 3 viewport Light/Dark, thực hiện local code review + đồng bộ docs, mở PR beta vào `develop`, review/fix/reply, merge, canh CI staging xanh, và đăng POT + Kongming post-PR assessment lên GitHub issue `#948`.

## Files to Create or Modify

- `plans/reports/948-*.png` (new POT screenshots, clean seed data)
- `DESIGN.md` / `docs/_reverse/*` (only if public/UI conventions changed)
- `plans/261201-0726-948-schedule-class-absence-attendance/plan.md`

## Tasks & Steps

### Task 5.1 — Toàn bộ gate kiểm tra & Chụp ảnh POT
- **Goal:** Đảm bảo lint, typecheck, mọi unit/integration tests đều xanh và có đủ ảnh chụp 3 viewport Light + Dark làm bằng chứng POT.
- **Target files and symbols:** toàn workspace, `plans/reports/948-*.png`.
- **Steps:**
  1. Chạy `pnpm exec biome check .` (chạy `pnpm check:fix` nếu cần sửa format trước), `pnpm check-types`, và unit/integration test cho `@teacher-os/api`, `@teacher-os/db`, `server`, `web`, `student`.
  2. Chụp screenshot bằng Playwright ở 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark (kèm check 320px không tràn ngang) cho `/schedule?view=day`, `/schedule?view=week`, `/attendance`, `/classes/$classId` và lưu vào `plans/reports/948-*.png`.
  3. Gọi `kongming` cho checkpoint sau Implementation & Testing.
- **Success criteria:** Mọi local gate exit 0; ảnh POT sạch, rõ, đúng 3 viewport.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/db test && pnpm --filter server test && pnpm --filter web test && pnpm --filter student test` exits 0.

### Task 5.2 — Local Code Review & Docs Update (Beta Mode)
- **Goal:** Xử lý dứt điểm mọi phát hiện Critical/Important từ `code-reviewer` subagent và đồng bộ docs nếu có thay đổi UI/contract.
- **Target files and symbols:** các file đã sửa + `DESIGN.md`.
- **Steps:**
  1. Spawn `code-reviewer` trên diff hiện tại; sửa mọi phát hiện Critical/Important và chạy lại gates.
  2. Gọi `kongming` cho checkpoint Local Code Review.
  3. Cập nhật `DESIGN.md` / docs liên quan nếu quy ước UI/hợp đồng thay đổi, rồi gọi `kongming` cho checkpoint Docs.
- **Success criteria:** 0 Critical / 0 Important findings còn mở; mọi gate re-run pass.
- **Verify:** `pnpm exec biome check . && pnpm check-types` exits 0 sau lượt sửa cuối.

### Task 5.3 — Ship Beta, PR Review, Kongming Post-PR Gate, POT Comment & Staging Merge
- **Goal:** Mở PR vào `develop`, review/fix/reply, merge PR, canh CI + `deploy-staging.yml` xanh, và đóng vòng lặp `#948` bằng POT + Kongming assessment.
- **Target files and symbols:** Git branch, PR on `develop`, GitHub Issue `#948`.
- **Steps:**
  1. Cập nhật `plan.md` sang `completed`, stage + commit conventional commit (không AI attribution), push branch và tạo PR vào `develop` tham chiếu `#948`.
  2. Chạy `/ak-review-pr <pr> --fix --reply --advice`, đợi PR checks xanh và xử lý mọi comment.
  3. Gọi `kongming` thực hiện **Mandatory Post-PR Review Gate**, đăng đánh giá + next steps lên PR và issue `#948`.
  4. Đăng comment POT lên issue `#948` với permalink ảnh theo commit SHA (`https://github.com/vinh19410/teacher-os/blob/<sha>/plans/reports/948-*.png?raw=true`), checklist acceptance criteria và output các gate đã chạy; kiểm tra lại bằng `gh issue view 948 --comments`.
  5. Gắn label `ready to ship beta` lên issue `#948` & PR, gỡ `in progress`, merge PR vào `develop`, và theo dõi workflow CI + `deploy-staging.yml` bằng `gh run watch` đến khi xanh hoàn toàn; nếu lỗi deterministic thì tạo branch sửa (tối đa 3 lần). Đóng plan index (`ak plan close`).
- **Success criteria:** PR đã merge vào `develop`, `deploy-staging.yml` xanh, POT + Kongming assessment đã nằm trên `#948`.
- **Verify:** `gh run list --branch develop --limit 3 --json status,conclusion,workflowName` shows `conclusion: "success"` for CI & deploy-staging.

## Verification

- Toàn bộ local gates pass, PR merged vào `develop`, CI + staging deploy xanh, POT comment hiển thị hợp lệ trên `#948`.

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
