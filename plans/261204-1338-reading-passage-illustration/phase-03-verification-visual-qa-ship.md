---
phase: 3
title: "Quality Gates, Targeted E2E, Visual QA & Beta Ship"
status: todo
priority: P1
effort: "1h"
dependencies: [1, 2]
---

# Phase 3: Quality Gates, Targeted E2E, Visual QA & Beta Ship

## Goal

Chạy toàn bộ local gates, build multi-portal LMS kiểm tra emit `.webp` hash, chạy spec E2E đọc hiểu liên quan, chụp screenshot POT 3 viewport + Light/Dark (màn Làm bài & Soi bài Buổi 1 Disney), chạy local code review + `kongming` checkpoints, mở PR vào `develop`, review/fix/merge, theo dõi `Deploy Staging` xanh và đăng POT comment lên GitHub issue.

## Files to Create / Modify

- Create: `plans/reports/<issue>-disney-reading-take-1440-light.png`
- Create: `plans/reports/<issue>-disney-reading-take-1440-dark.png`
- Create: `plans/reports/<issue>-disney-reading-take-768-light.png`
- Create: `plans/reports/<issue>-disney-reading-take-375-light.png`
- Create: `plans/reports/<issue>-disney-reading-review-1440-light.png`
- Modify: `plans/261204-1338-reading-passage-illustration/plan.md` (status `completed` khi ship)

## Tasks & Steps

### Task 3.1 — Local Quality Gates, Multi-Portal Build & Targeted E2E
- **Goal:** Xác minh lint, typecheck, toàn bộ unit tests, bundle `.webp` ở `apps/lms/dist`, và spec E2E `student-reading-highlight-notes.spec.ts`.
- **Target files and symbols:** Toàn repo + `apps/lms/dist/{student,teacher,admin}/assets/b01-disney-middle-east-*.webp`
- **Steps:**
  1. Gọi `kongming` checkpoint sau implementation.
  2. Chạy `pnpm exec biome check .` (nếu cần format thì `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`), `pnpm check-types`, `pnpm test`.
  3. Build `LMS_REBUILD_PORTALS=1 VITE_SERVER_URL=http://localhost:8000 pnpm --filter lms build` và kiểm tra file `.webp` có 8-char hash trong `apps/lms/dist/{student,teacher,admin}/assets/`.
  4. Chạy `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-reading-highlight-notes.spec.ts`.
- **Success criteria:** Toàn bộ gates và targeted E2E pass exit 0.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test` exits 0; `ls apps/lms/dist/*/assets/b01-disney-middle-east-*.webp` prints 3 paths.

### Task 3.2 — Visual QA 3 Viewport + Light/Dark, Local Code Review & Beta Ship
- **Goal:** Chụp & kiểm định POT screenshots của `Buổi 1 — Disney will open theme park in Middle East`, hoàn tất local code review + `kongming` checkpoints, ship beta vào `develop`, đợi `Deploy Staging` xanh, và đăng POT comment lên issue.
- **Target files and symbols:** `plans/reports/<issue>-disney-reading-*.png`, GitHub Issue & PR.
- **Steps:**
  1. Khởi động stack E2E cục bộ (cổng riêng), giao bộ `syspack-first-step-gt2` cho lớp học viên, mở bài Buổi 1 Disney ở Student Take & Student Review Detail, verify `naturalWidth > 0`, không tràn ngang 320px/375px/768px/1440px, chụp 5 ảnh POT lưu vào `plans/reports/`, kiểm tra trực quan từng ảnh bằng `read_file`, sau đó tắt sạch các tiến trình server cục bộ.
  2. Chạy `pnpm design:compare` nếu cần/khả dụng.
  3. Spawn `code-reviewer` review pending diff; sửa mọi finding Critical/Important (nếu có) rồi chạy lại tests/gates và gọi `kongming` checkpoint.
  4. Cập nhật status plan → `completed`, gọi `kongming` pre-ship checkpoint, commit + push branch `vinh19410/feat-disney-theme-park`, mở PR vào `develop`.
  5. Chạy review PR (`--fix --reply --advice`), gọi `kongming` post-PR review gate đăng comment lên PR & issue, gắn label `ready to ship beta`, merge vào `develop`, watch `quality.yml` + `deploy-staging.yml` xanh.
  6. Đăng POT comment tiếng Việt đầy đủ (kèm permalink theo `<COMMIT_SHA>` của ảnh) lên issue và verify lại bằng `gh issue view <issue> --comments`.
- **Success criteria:** PR đã merge vào `develop`, `Deploy Staging` (gồm `seed-study-packs --d1 --d1-stage staging --if-needed --verify`) xanh, và issue có comment POT hợp lệ.
- **Verify:** `gh run list --branch develop --limit 3` shows green `Deploy Staging` for the merge commit and `gh issue view <issue> --comments` shows working POT links.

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
