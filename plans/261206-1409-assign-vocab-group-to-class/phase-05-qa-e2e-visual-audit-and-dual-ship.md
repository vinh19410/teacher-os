---
phase: 5
title: "Phase 5: QA Gates, E2E, Visual Audit & Dual-Stage Ship"
status: in-progress
priority: P1
effort: "2h"
dependencies: [2, 3, 4]
---

# Phase 5: QA Gates, E2E, Visual Audit & Dual-Stage Ship

## Goal
Kiểm chứng toàn bộ thay đổi end-to-end bằng 3 spec E2E mục tiêu (kèm audit 4 viewport Light/Dark & chụp POT), chạy đầy đủ gate chất lượng local (`biome check`, `check-types`, `pnpm test`, PROD build, `design:compare`), thực hiện `code-reviewer` + `kongming` checkpoints, cập nhật docs, hoàn tất Stage 1 Beta (`develop`) và bàn giao về Planner (`enter_plan_mode`) trước Stage 2 Stable (`main`) do có 3 commit ngoài phạm vi trên `origin/develop`.

## Files to Create / Modify
- Modify: `apps/e2e/specs/vocab-teacher-deck-clone.spec.ts`
- Modify: `apps/e2e/specs/vocab-library-clone.spec.ts`
- Modify: `apps/e2e/specs/vocab-deck-groups.spec.ts`
- Modify: `DESIGN.md`
- Modify: `docs/codebase-summary.md`
- Create: `plans/reports/<issue>-*.png`
- Modify: `plans/261206-1409-assign-vocab-group-to-class/plan.md`

## Tasks & Steps

### Task 5.1 — Cập nhật & mở rộng Targeted E2E + Chụp POT (KHÔNG chạy full E2E)
- **Goal:** Xác nhận thực tế trên Chromium cả 2 chiều gán nhóm (từ Lớp cho nhóm tự tạo + khóa thư viện, và từ `/vocab` + `/vocab/groups/$groupId` qua `VocabAssignGroupToClassModal`), skip-duplicates và giao diện học viên thấy đúng folder nhóm, không tràn ngang ở 1440×900, 768×1024, 375×812, 320×640 Light & Dark.
- **Target files and symbols:**
  - `apps/e2e/specs/vocab-teacher-deck-clone.spec.ts`
  - `apps/e2e/specs/vocab-library-clone.spec.ts`
  - `apps/e2e/specs/vocab-deck-groups.spec.ts`
- **Steps:**
  1. Cập nhật `vocab-teacher-deck-clone.spec.ts` (lines 236–350): xác nhận tab `"Bộ từ đã tạo"` mặc định ở `"independent"` (`hubDeckId` hiện, `alphaDeckId` ẩn), chuyển sang `"all"` trước bước kiểm tra `alphaDeckId` và audit 4 viewport Light/Dark, lọc `"independent"` để kiểm tra `vocab-teacher-clear-filters`, rồi chuyển lại `"all"` trước khi tick `alphaDeckId` ở dòng 348.
  2. Cập nhật `vocab-library-clone.spec.ts`: xác nhận clone từ Thư viện mặc định tạo/gán `vocab_group` trùng tên khóa, checkbox bài đã có bị `disabled` khi mở lại dialog, học viên thấy `vocab-student-folder-group:${groupId}` trên `/practice/vocabulary` và vào được `/practice/vocabulary/groups/${groupId}`; kiểm tra thêm `"Chọn cả khóa"` (gồm skip-dup khi đã có bài).
  3. Mở rộng `vocab-deck-groups.spec.ts`: thêm block E2E 2 chiều:
     - Từ `/vocab` → `"Gán vào lớp"` trên folder nhóm → xem preview → gán vào lớp → mở lại xác nhận 0 bộ mới; audit 4 viewport Light/Dark + chụp POT vào `CAPTURE_POT_DIR`.
     - Từ `/vocab/groups/$groupId` → `"Gán vào lớp"` sang lớp thứ 2.
     - Từ `/classes/$classId` tab Từ vựng → `"Thêm từ thư viện"` → `"Bộ từ đã tạo"` → checkbox nhóm 1 click → gán cả nhóm.
     - Học viên của lớp → `/practice/vocabulary` thấy folder nhóm → mở `/practice/vocabulary/groups/$groupId` thấy đủ bộ từ; chụp POT Light/Dark.
  4. Chạy 3 spec E2E mục tiêu với port override 8100..8105 và kiểm tra `plans/reports/`.
- **Success criteria:** Cả 3 spec pass 100%, 0 horizontal overflow trên 4 viewport Light/Dark, ảnh POT đã lưu và không chứa dữ liệu nhạy cảm.
- **Verify:** `CAPTURE_POT_DIR="$PWD/plans/reports" E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-teacher-deck-clone.spec.ts specs/vocab-library-clone.spec.ts specs/vocab-deck-groups.spec.ts` exits 0.

### Task 5.2 — Full Local Quality Gates, PROD Build & `design:compare`
- **Goal:** Đảm bảo toàn bộ repo sạch lint, typecheck, unit tests, PROD flag build và `design:compare`.
- **Target files and symbols:** Whole repository
- **Steps:**
  1. Chạy `pnpm exec biome check .` (nếu có format/lint lỗi chỉ chạy `pnpm check:fix` trên file liên quan).
  2. Chạy `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
  3. Chạy `pnpm test`.
  4. Chạy `VITE_STUDENT_PRACTICE_ENABLED=false pnpm --filter student build`.
  5. Chạy `pnpm design:compare`.
  6. Chạy `kongming` Checkpoint 3 với kết quả gates + E2E.
- **Success criteria:** Mọi lệnh gate đều exit 0.
- **Verify:** `pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types && pnpm test && VITE_STUDENT_PRACTICE_ENABLED=false pnpm --filter student build && pnpm design:compare` exits 0.

### Task 5.3 — Local Code Review (`--advice`), Docs Sync & `kongming` Checkpoint 4/5
- **Goal:** Hoàn tất fresh-context code review, xử lý Critical/Important findings, đồng bộ `DESIGN.md` & `docs/codebase-summary.md`, và qua Checkpoint 4 & 5.
- **Target files and symbols:**
  - `DESIGN.md`
  - `docs/codebase-summary.md`
- **Steps:**
  1. Spawn `code-reviewer` subagent review toàn bộ diff (`git diff origin/develop...HEAD`). Fix Critical & Important findings và chạy lại gate bị ảnh hưởng.
  2. Chạy `kongming` Checkpoint 4 (Post-Review).
  3. Cập nhật `DESIGN.md` và `docs/codebase-summary.md` (giữ `docs/codebase-summary.md <= 800` dòng).
  4. Chạy `kongming` Checkpoint 5 (Pre-Ship Gate).
- **Success criteria:** 0 Critical / Important findings tồn đọng; docs chính xác theo source; `biome check` + `check-types` xanh.
- **Verify:** `pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types` exits 0 and `wc -l docs/codebase-summary.md` <= 800.

### Task 5.4 — Stage 1: Ship Beta (`develop`), Review, Merge & CI Convergence
- **Goal:** Merge Beta PR vào `develop` và đưa `CI` + `Deploy Staging` trên `develop` về terminal `success`.
- **Target files and symbols:**
  - `plans/261206-1409-assign-vocab-group-to-class/plan.md` (`status: in-progress`)
- **Steps:**
  1. Cập nhật `status: in-progress` trong `plan.md`, kiểm tra `git status`, commit & push lên `origin/vinh19410/feat-assign-vocab-group`.
  2. Mở Beta PR vào `develop` (`Refs #<ISSUE_NUM>`), chạy `ak plan update --linked-pr <BETA_PR>`.
  3. Chạy `/ak-review-pr <BETA_PR> --fix --reply --advice` và theo dõi `gh pr checks <BETA_PR> --watch` tới khi terminal green.
  4. Chạy `kongming` Mandatory Post-PR Review Gate (Beta) và đăng comment đánh giá lên cả Beta PR và source issue.
  5. Gắn label `ready to ship beta` lên PR & issue, gỡ `in progress`, chạy `gh pr merge <BETA_PR> --squash`.
  6. Theo dõi `CI` và `Deploy Staging` trên `develop` bằng `gh run watch` tới khi cả hai terminal `success` (nếu lỗi CI fix được → nhánh fix tối đa 3 lần).
- **Success criteria:** Beta PR đã merge vào `develop` và cả `CI` + `Deploy Staging` đều `success`.
- **Verify:** `gh run list --branch develop --limit 5 --json name,status,conclusion` shows terminal `success` for the merge commit.

### Task 5.5 — Stage 2 Gate: Hand-back Planner hỏi người dùng trước khi promote lên `main`
- **Goal:** Tuân thủ quy tắc `--both`: không tự ý promote `develop` → `main` khi `origin/develop` có 3 commit ngoài phạm vi (`4c54f35f`, `4c2f3529`, `12afe939`).
- **Target files and symbols:**
  - Git branches `origin/main`, `origin/develop`
- **Steps:**
  1. Chạy `git fetch origin main develop && git log --oneline origin/main..origin/develop`.
  2. Gọi `enter_plan_mode` báo cáo Stage 1 Beta đã xanh kèm danh sách đầy đủ các commit trên `origin/develop` ngoài `origin/main`, để Planner hỏi người dùng chọn cherry-pick sạch chỉ PR này lên `main` hay promote cả `develop`.
- **Success criteria:** Planner nhận lại quyền quyết định trước bất kỳ thao tác tạo Stable PR nào.
- **Verify:** `enter_plan_mode` invoked cleanly with full commit list after Beta CI & Deploy Staging green.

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
