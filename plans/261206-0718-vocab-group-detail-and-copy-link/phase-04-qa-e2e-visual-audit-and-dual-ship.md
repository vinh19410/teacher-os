---
phase: 4
title: "Phase 4: QA Gates, E2E, Visual Audit & Dual-Stage Ship"
status: pending
priority: P1
effort: "2h"
dependencies: [2, 3]
---

# Phase 4: QA Gates, E2E, Visual Audit & Dual-Stage Ship

## Goal
Kiểm chứng end-to-end (E2E mục tiêu + 4 viewport Light/Dark + PROD flag build + `design:compare` + full unit tests/lint/typecheck), đồng bộ tài liệu, review nội bộ + `kongming`, rồi hoàn tất pipeline `--ship --both --advice` (Beta `develop` → Stable `main`) và đăng POT lên GitHub issue.

## Files to Create / Modify
- Modify: `apps/e2e/specs/vocab-deck-groups.spec.ts`
- Modify: `DESIGN.md`
- Modify: `docs/codebase-summary.md` (nếu có danh sách route vocab cần cập nhật)
- Create: `plans/reports/<issue>-*.png` (POT screenshots)
- Modify: `plans/261206-0718-vocab-group-detail-and-copy-link/plan.md` (`status: completed` khi ship)
- Modify (Stage 2 Stable): `package.json`, `CHANGELOG.md`, `plans/journals/<date>-release-v*.md`

## Tasks & Steps

### Task 4.1 — Mở rộng E2E spec mục tiêu & Chụp POT 4 viewport Light/Dark
- **Goal:** Xác nhận luồng thực tế từ Teacher copy link folder → Student đăng nhập qua `returnUrl` → xem Group Detail → mở Deck → quay lại Group Detail → về Overview → bấm `"Xem chi tiết"`, kèm kiểm tra 0 horizontal overflow ở 1440×900, 768×1024, 375×812, 320×640 Light & Dark.
- **Target files and symbols:**
  - `apps/e2e/specs/vocab-deck-groups.spec.ts`
- **Steps:**
  1. Cập nhật `apps/e2e/specs/vocab-deck-groups.spec.ts` chuẩn hoá `CAPTURE_POT_DIR` tương đối theo `REPO_ROOT` (`resolve(dirname(fileURLToPath(import.meta.url)), "../../..")`) giống `vocab-copy-deck-link.spec.ts:13-22` để ảnh POT luôn ghi vào `<repo-root>/plans/reports/`.
  2. Bổ sung test block mới trong `apps/e2e/specs/vocab-deck-groups.spec.ts`:
     - Tạo context Teacher (có `clipboard-read`, `clipboard-write`) và **2 context Student riêng biệt** (theo mẫu `vocab-copy-deck-link.spec.ts:79-87`): `studentSignupContext` để đăng ký + xác thực email qua `verifyStudentEmailFromMailLog` rồi đóng lại, và `studentLoginContext` sạch cookie để kiểm tra redirect `/login?returnUrl=...`.
     - Seed lớp, học viên active, 1 nhóm có cả deck lớp + deck ngân hàng riêng, và 1 nhóm thuần ngân hàng riêng.
     - Kiểm tra `/teacher/vocab` (mặc định Ngân hàng riêng): ẩn nút `"Sao chép link"` folder, bấm `"Xem chi tiết"` mở `/teacher/vocab/groups/<groupId>` thấy đủ bộ từ & nút `"Sao chép link"`.
     - Kiểm tra `/teacher/classes/<classId>?tab=vocab`: bấm `"Sao chép link"` folder → kiểm tra clipboard = `${LMS_ORIGIN}/student/practice/vocabulary/groups/<groupId>`, nút chuyển `"Đã sao chép"` + toast; audit 4 viewport Light/Dark & chụp POT; bấm `"Xem chi tiết"` → xác nhận `/teacher/vocab/groups/<groupId>?classId=<classId>` và back-link về lớp; audit 4 viewport Light/Dark & chụp POT.
     - Student chưa đăng nhập (`studentLoginContext`) mở URL đã copy → `/login?returnUrl=...` → đăng nhập → vào `/student/practice/vocabulary/groups/<groupId>` → thấy đúng deck lớp → mở deck (`?group=<groupId>`) → kiểm tra back-link trỏ về nhóm → về `/student/practice/vocabulary` → bấm `"Xem chi tiết"` header folder mở lại group detail; audit 4 viewport Light/Dark & chụp POT.
     - Student mở `/student/practice/vocabulary/groups/non-existent-id` → thấy `vocab-group-not-found`.
  3. Chạy E2E lẻ với port override (`8100/8101/8103/8104/8105`) và `CAPTURE_POT_DIR="$PWD/plans/reports"`.
- **Success criteria:** Cả `vocab-deck-groups.spec.ts` và `vocab-copy-deck-link.spec.ts` pass 100%, ảnh POT nằm đúng trong `<repo-root>/plans/reports/`, 0 overflow trên cả 4 viewport Light/Dark.
- **Verify:** `CAPTURE_POT_DIR="$PWD/plans/reports" E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-deck-groups.spec.ts specs/vocab-copy-deck-link.spec.ts` exits 0.

### Task 4.2 — Full Local Quality Gates, PROD Flag Build Check & `design:compare`
- **Goal:** Bảo đảm toàn bộ repo sạch lint, typecheck, unit tests, PROD build (`VITE_STUDENT_PRACTICE_ENABLED=false`) và không lệch visual baseline.
- **Target files and symbols:** Whole repository
- **Steps:**
  1. Chạy `pnpm exec biome check .` (fix nếu có lint/format bằng `pnpm check` chỉ trên file đã sửa).
  2. Chạy `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
  3. Chạy `pnpm test` (toàn bộ workspaces + scripts tests).
  4. Chạy `VITE_STUDENT_PRACTICE_ENABLED=false pnpm --filter student build` (kiểm tra build sạch với PROD flag; không để git diff bẩn nếu sinh artifact ngoài repo).
  5. Chạy `pnpm design:compare`.
- **Success criteria:** Tất cả các lệnh đều exit 0 (hoặc chỉ có các test pre-existing đã ghi nhận trước đó nếu có).
- **Verify:** `pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types && pnpm test && VITE_STUDENT_PRACTICE_ENABLED=false pnpm --filter student build && pnpm design:compare` exits 0.

### Task 4.3 — Local Code Review, Docs Sync & `kongming` Checkpoints
- **Goal:** Hoàn tất code review tươi ngữ cảnh (`/ak-code-review --pending --advice`), cập nhật `DESIGN.md` & `docs/codebase-summary.md`, và qua các checkpoint `kongming` (Checkpoint 3, 4, 5).
- **Target files and symbols:**
  - `DESIGN.md` (lines 221, 269-274)
  - `docs/codebase-summary.md`
- **Steps:**
  1. Chạy Checkpoint 3 (`kongming`) với kết quả gates + E2E.
  2. Spawn `code-reviewer` subagent (fresh context) review toàn bộ diff; sửa mọi Critical & Important finding và chạy lại gate bị ảnh hưởng.
  3. Chạy Checkpoint 4 (`kongming`) xác nhận findings đã xử lý.
  4. Cập nhật `DESIGN.md` (ghi nhận nút H1 `"Xem chi tiết"`, route `/vocab/groups/$groupId` và `/practice/vocabulary/groups/$groupId`, và nút `"Sao chép link"` folder) và `docs/codebase-summary.md` (giữ dưới 800 dòng).
  5. Chạy Checkpoint 5 (`kongming`) xác nhận sẵn sàng ship.
- **Success criteria:** 0 Critical / Important findings còn tồn đọng; docs khớp source 100%; `pnpm exec biome check .` pass sau khi sửa docs.
- **Verify:** `pnpm exec biome check .` exits 0 and `wc -l docs/codebase-summary.md` <= 800.

### Task 4.4 — Stage 1: Ship Beta (`develop`), Review, Merge & CI Convergence
- **Goal:** Ship code + POT lên PR vào `develop`, vượt qua review/fix/reply, post-PR `kongming` gate, squash merge và đợi `CI` + `Deploy Staging` xanh hoàn toàn.
- **Target files and symbols:**
  - `plans/261206-0718-vocab-group-detail-and-copy-link/plan.md` (`status: completed`)
- **Steps:**
  1. Cập nhật `status: completed` trong `plan.md`, kiểm tra `git status` đảm bảo không lọt file rác/secret; commit & push lên `origin/vinh19410/feat-vocab-group-detail`.
  2. Tạo Beta PR vào `develop` (tiếng Việt, `Refs #<ISSUE_NUM>`, kèm bằng chứng local gates + tóm tắt thay đổi).
  3. Chạy `/ak-review-pr <BETA_PR> --fix --reply --advice`, theo dõi PR checks (`gh pr checks <BETA_PR> --watch`).
  4. Chạy `kongming` Post-PR Review Gate (Beta) khi CI PR xanh; đăng comment đánh giá lên cả Beta PR và source issue.
  5. Gắn label `ready to ship beta` lên Beta PR và issue, gỡ `in progress`, rồi `gh pr merge <BETA_PR> --squash`.
  6. Theo dõi `CI` và `Deploy Staging` trên `develop` bằng `gh run watch` cho tới khi cả hai terminal green (nếu lỗi CI sửa được → nhánh fix tối đa 3 lần).
- **Success criteria:** Beta PR đã merge vào `develop`; cả `CI` lẫn `Deploy Staging` trên `develop` đạt `success`.
- **Verify:** `gh run list --branch develop --limit 5 --json name,status,conclusion` shows terminal `success` for the merge commit.

### Task 4.5 — Stage 2: Ship Stable (`main`), Review, Merge, CI Convergence & POT
- **Goal:** Chỉ sau khi Beta CI & Deploy Staging xanh, promote lên `main` theo quy ước release (PR `#1169`), vượt qua 6-shard E2E + review + merge + Prod Deploy green, và đăng POT đầy đủ lên GitHub issue.
- **Target files and symbols:**
  - `package.json`, `CHANGELOG.md`, `plans/journals/*`
- **Steps:**
  1. Chạy `git fetch origin main develop && git diff origin/main..origin/develop --stat` và `git log a96d51ab..origin/develop --oneline` (kiểm tra trên `develop` sau khi merge Beta PR xem có thay đổi nào **không thuộc issue này** hay không — lưu ý `origin/main` là squash commit `a0ad30aa` tương đương cây `a96d51ab`, nên `git log origin/main..origin/develop` sẽ chứa 68 commit lịch sử đã phát hành ở v0.0.39 và không phải dấu hiệu lẫn code). Nếu `git log a96d51ab..origin/develop --oneline` có bất kỳ commit nào ngoài issue này → STOP và gọi `enter_plan_mode` để hỏi người dùng trước khi promote.
  2. Nếu `origin/develop` chỉ chứa công việc của issue này: tạo nhánh release từ `origin/develop`, merge `origin/main` vào nhánh release (theo tiền lệ `9313c1d0` / PR `#1169` để không conflict và `git diff origin/main..HEAD` chỉ gồm thay đổi của issue + release), bump `package.json` `0.0.39` → `0.0.40`, thêm mục mới dưới `## 2026-12-06` → `### Added` trong `CHANGELOG.md` (giữ chuẩn heading `^## (\d{4}-\d{2}-\d{2})$`), tạo release journal trong `plans/journals/`, chạy `pnpm --filter web test -- src/lib/changelog-parser.test.ts src/components/changelog/changelog-page.test.tsx && pnpm test:discord-changelog && pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, commit & push.
  3. Mở Stable PR vào `main` (tiếng Việt, `Closes #<ISSUE_NUM>`), chạy `/ak-review-pr <STABLE_PR> --fix --reply --advice`, đợi toàn bộ PR checks (gồm 6-shard E2E) green.
  4. Chạy `kongming` Post-PR Review Gate (Stable); đăng comment đánh giá lên cả Stable PR và source issue.
  5. Gắn `ready to ship stable`, gỡ `ready to ship beta`, merge Stable PR (`gh pr merge <STABLE_PR> --squash`), theo dõi `CI` và `Deploy Production` trên `main` tới khi terminal green.
  6. Kiểm tra SHA chứa ảnh POT trên `main`, đăng comment POT đầy đủ (permalink ảnh theo SHA, kết quả gates, link Beta PR + Stable PR + CI runs) lên issue bằng `gh issue comment <ISSUE_NUM> --body-file ...` và xác nhận bằng `gh issue view <ISSUE_NUM> --comments`.
- **Success criteria:** Stable PR đã merge vào `main`; `CI` và `Deploy Production` đạt `success`; issue đã đóng và có comment POT hợp lệ.
- **Verify:** `gh run list --branch main --limit 5 --json name,status,conclusion` shows `success` and `gh issue view <ISSUE_NUM> --comments` contains the verified POT comment.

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
