---
title: "Phase 5: Review, Targeted E2E, POT, Docs & Dual-Stage Ship"
status: todo
---

# Phase 5: Review, Targeted E2E, POT, Docs & Dual-Stage Ship

## Goal
Kiểm định chất lượng toàn diện qua `kongming` + `/ak-code-review`, chạy targeted E2E (bảo toàn `#1241` và kiểm chứng luồng mới + chụp 4 ảnh POT), cập nhật `AGENTS.md`, và ship tuần tự 2 giai đoạn (`develop` beta → `main` stable) kèm comment POT đầy đủ lên GitHub issue.

## Files to Create / Modify
- Create: `apps/e2e/specs/admin-self-study-pack-edit.spec.ts`
- Create: `plans/reports/1264-admin-pack-edit-desktop-light.png`
- Create: `plans/reports/1264-admin-pack-edit-desktop-dark.png`
- Create: `plans/reports/1264-admin-pack-edit-tablet-light.png`
- Create: `plans/reports/1264-admin-pack-edit-mobile-light.png`
- Modify: `AGENTS.md`

## Tasks & Steps

### Task 5.1 — Code Review & Kongming Post-Implementation Gate
- **Goal:** Rà soát toàn bộ diff trước khi chạy E2E và ship.
- **Target files and symbols:** Toàn bộ file đã thay đổi trong Phase 1–4.
- **Steps:**
  1. Spawn `kongming` đánh giá implementation đối chiếu Advisor Scope Lock.
  2. Chạy `/ak-code-review --pending --advice` và xử lý dứt điểm mọi finding Critical / Important.
  3. Chạy lại gates: `pnpm exec biome check .`, `pnpm check-types`, và unit tests `api`, `ui`, `server`, `admin`.
- **Success criteria:** 0 Critical / 0 Important findings chưa xử lý; biome + tsc + toàn bộ unit tests liên quan xanh.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/ui test && pnpm --filter server test src/routes/admin-library.test.ts && pnpm --filter admin test` exits 0.

### Task 5.2 — Targeted Single-Spec E2E & 4 POT Screenshots (KHÔNG chạy full E2E local)
- **Goal:** Xác minh hồi quy `#1241` và luồng edit bộ đề / bài tập / audio R2 thật trên trình duyệt qua Playwright, đồng thời lấy 4 screenshot POT ở 3 viewport + Light/Dark.
- **Target files and symbols:** `apps/e2e/specs/admin-self-study-illustrations.spec.ts`, `apps/e2e/specs/admin-self-study-pack-edit.spec.ts`, `plans/reports/1264-admin-pack-edit-*.png`.
- **Steps:**
  1. Chạy spec `#1241` với port override (`8100/8101/8103/8104/8105`).
  2. Tạo `apps/e2e/specs/admin-self-study-pack-edit.spec.ts` kiểm tra: điều hướng `/library/packs` → `/library/packs/$packId`, sửa metadata + lịch buổi + note và reload kiểm tra lưu bền, sửa câu hỏi/giải thích bài Reading, upload audio MP3 thật (valid MP3 frame) cho bài Listening + `<audio>` preview + shadowing translation, kiểm tra propagation sang bài đã gán lớp, và chụp 4 ảnh POT (`1264-admin-pack-edit-desktop-light.png`, `1264-admin-pack-edit-desktop-dark.png`, `1264-admin-pack-edit-tablet-light.png`, `1264-admin-pack-edit-mobile-light.png` — 1440×900 light/dark, 768×1024 light, 375×812 light) bằng dữ liệu E2E sạch (không secret/PII).
  3. Chạy spec mới với port override và kiểm tra cả 4 ảnh PNG bằng `read_file` (contrast, bố cục, focus ring, không tràn ngang).
- **Success criteria:** Cả 2 spec E2E pass 100%, 4 ảnh POT sạch đẹp và không tràn layout.
- **Verify:** `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e apps/e2e/specs/admin-self-study-illustrations.spec.ts apps/e2e/specs/admin-self-study-pack-edit.spec.ts` exits 0.

### Task 5.3 — Cập nhật `AGENTS.md` & Dual-Stage Ship (`--ship --both --advice`) + POT Issue Comment
- **Goal:** Ghi nhận quy ước vận hành mới vào `AGENTS.md`, ship lên `develop` (beta) rồi `main` (stable) theo `--both`, và đăng comment POT hoàn chỉnh lên GitHub issue.
- **Target files and symbols:** `AGENTS.md`.
- **Steps:**
  1. Bổ sung 1 bullet vận hành ngắn gọn vào `AGENTS.md` mô tả `/admin/library/packs/$packId`, `GET/PUT/DELETE /api/admin/library/exercises/:id/audio` (R2 prefix `study-packs/admin-exercises/`, ref-count 3 bảng không xoá seed key), propagation an toàn bảo vệ `quiz_attempt` & `#1241`, và caveat `seed-study-packs` ghi đè theo ID `sysex-*`.
  2. Chạy `/ak-ship beta --advice` → `/ak-review-pr <beta-pr> --fix --reply --advice` → chờ CI PR xanh → `kongming` post-PR review lên PR beta & issue → gắn label `ready to ship beta` (gỡ `in progress`) → merge vào `develop` → theo dõi CI `develop` xanh.
  3. Kiểm tra `git log --oneline origin/main..origin/develop`: nếu `origin/develop` có commit khác ngoài issue này, tạo PR official sạch hướng `main` chỉ chứa commit của issue này (hoặc hỏi người dùng qua `ask_question` nếu cần sweep); nếu chỉ có issue này, chạy promotion PR vào `main`. Chạy `/ak-review-pr <stable-pr> --fix --reply --advice` → chờ CI PR xanh → `kongming` post-PR review lên PR stable & issue → gắn `ready to ship stable` (gỡ `ready to ship beta`) → merge vào `main` → theo dõi CI `main` xanh.
  4. Đăng comment POT lên GitHub issue `#1264` bằng `gh issue comment 1264 --body-file ...` với link ảnh permalink theo commit SHA (`https://github.com/vinh19410/teacher-os/blob/<sha>/plans/reports/<file>.png?raw=true`), kiểm tra lại bằng `gh issue view 1264 --comments`.
  5. Chạy `ak plan close teacher-os/261210-1559`.
- **Success criteria:** Beta CI (`develop`), Stable CI (`main`), PR reviews, và comment POT trên GitHub issue `#1264` đều hoàn tất xanh.
- **Verify:** `gh issue view 1264 --comments` shows POT comment with valid SHA image links and both PRs merged + CI green.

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
