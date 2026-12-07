---
phase: 3
title: "QA, Targeted E2E, Visual Audit, Docs & Dual-Stage Ship"
status: completed
---

# Phase 3: QA, Targeted E2E, Visual Audit, Docs & Dual-Stage Ship

## Goal

Kiểm chứng toàn diện bằng targeted E2E (`specs/class-assign.spec.ts`), chụp và kiểm tra 6 ảnh POT (3 viewport × light/dark), chạy đủ quality gates local, local code review, cập nhật tài liệu, và ship 2 giai đoạn (`develop` beta rồi cherry-pick sạch sang `main` stable) kèm bình luận POT bắt buộc trên GitHub issue.

## Target Files and Symbols

- `apps/e2e/specs/class-assign.spec.ts` (thêm E2E case giao nhiều đề 1 lần + kiểm tra 1 thông báo gộp phía học viên + reflow/POT screenshots)
- `plans/reports/1219-bulk-assign-*.png` (6 POT screenshots)
- `DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md` (cập nhật ngắn gọn phần thay đổi)

## Tasks & Steps (TDD Handover)

### Task 3.1 — Targeted E2E & 3-Viewport Light/Dark Visual Audit
- **Goal:** Xác minh end-to-end luồng chọn nhiều đề qua nhiều bộ lọc, giao 1 lần (`POST /api/classes/:id/assignments/bulk`), hiển thị đúng thứ tự sau reload, học viên nhận 1 thông báo gộp, và 0 tràn ngang ở 4 viewport × 2 theme.
- **Target files and symbols:** `apps/e2e/specs/class-assign.spec.ts`, `plans/reports/1219-bulk-assign-*.png`.
- **Steps:**
  1. Append a dedicated bulk-assign E2E test to `apps/e2e/specs/class-assign.spec.ts` seeding 1 teacher, 2 active students (1 verified student account), 1 class, 3 ready prompts across 2 skills (2 Reading + 1 Writing), verifying filter persistence, `Chỉ xem đã chọn`, preview `<select>`, responsive reflow across `1440×900`, `768×1024`, `375×812`, `320×812` in light & dark modes (saving 6 PNGs when `CAPTURE_POT_BULK_ASSIGN=1`), `POST /api/classes/:id/assignments/bulk` `201`, `#assigned-list` order + reload persistence, and 1 grouped notification on student portal.
  2. Run targeted E2E with port override (`8100..8105`, NEVER full E2E).
  3. Inspect all 6 captured PNGs via `read_file` to verify alignment, checkboxes, preview selector, contrast in both light and dark modes.
- **Success criteria:** All tests in `apps/e2e/specs/class-assign.spec.ts` pass and all 6 POT screenshots are visually clean with zero horizontal overflow.
- **Verify:** `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 CAPTURE_POT_BULK_ASSIGN=1 pnpm --filter e2e e2e specs/class-assign.spec.ts` exits 0.

### Task 3.2 — Full Local Quality Gates, Code Review & Docs Sync
- **Goal:** Đạt toàn bộ gate local (`biome`, `check-types`, `pnpm test`, `design:compare`), xử lý hết phát hiện Critical/Important từ `code-reviewer`, và đồng bộ tài liệu.
- **Target files and symbols:** `DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md`.
- **Steps:**
  1. Run `pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm test`, and `pnpm design:compare`. Fix any issues cleanly.
  2. Run `code-reviewer` subagent on pending diff; resolve all Critical & Important findings and re-run affected tests + gates.
  3. Update `DESIGN.md`, `docs/codebase-summary.md` (if relevant), and `CHANGELOG.md` concisely; re-run `pnpm exec biome check .` after doc edits.
- **Success criteria:** Zero lint/type/test/design-compare failures; zero open Critical/Important review findings.
- **Verify:** `pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types && pnpm test` exits 0.

### Task 3.3 — Dual-Stage Ship (`develop` → `main`) & Mandatory POT Comment
- **Goal:** Ship Beta PR vào `develop` (CI & Staging Deploy green), cherry-pick sạch sang `main` (CI & Prod Deploy green), chạy mandatory `kongming` PR gate ở cả 2 PR, và đăng comment POT lên GitHub issue.
- **Target files and symbols:** `plans/261207-1554-bulk-assign-class-prompts/plan.md`, GitHub Issue & PRs.
- **Steps:**
  1. Mark `status: completed` in `plan.md` and phase files; commit all changes including POT PNGs cleanly on `vinh19410/feat-bulk-assign-to` and push.
  2. Open Beta PR to `develop`, run `/ak-review-pr --fix --reply --advice`, run `kongming` post-PR review gate (comment on PR + issue), label `ready to ship beta`, merge, and watch `develop` CI + `deploy-staging.yml` until green.
  3. Branch `release/1219-bulk-assign-class-prompts-main` from `origin/main`, cherry-pick only the feature commit(s), verify local gates, open Stable PR to `main`, watch all PR checks (including `e2e.yml`), run `/ak-review-pr --fix --reply --advice`, run `kongming` post-PR review gate (comment on PR + issue), label `ready to ship stable`, merge, and watch `main` CI + `deploy.yml` until green.
  4. Post complete POT comment on GitHub issue with command outputs and SHA-pinned screenshot permalinks, verify via `gh issue view 1219 --comments`.
- **Success criteria:** Both `develop` and `main` CI/deploy workflows are green, plan index closed, POT comment verified on issue.
- **Verify:** `gh run list --branch main --limit 3` and `gh issue view 1219 --comments` confirm green production deploy and rendered POT comment.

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
