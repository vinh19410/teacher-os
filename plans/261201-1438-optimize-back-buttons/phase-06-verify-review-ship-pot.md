# Phase 6 — Targeted E2E, Visual Verification, Review, Ship Beta, Merge & POT

## Overview
- **Goal:** Chạy 13 E2E specs liên quan, chụp & kiểm tra ảnh Light/Dark 3 viewport, review local diff, ship PR vào `develop`, review/fix/reply PR, merge, theo dõi CI + staging deploy xanh, và đăng POT đầy đủ lên issue nguồn.
- **Files to Create:**
  - Ảnh chụp POT `plans/reports/<ISSUE_NUM>-back-buttons-*.png`
  - Journal entry `plans/journals/...` (nếu `journal.auto` không bị tắt)

## Tasks & Steps

### Task 6.1 — Chạy 13 E2E specs mục tiêu với port override `8100–8105`
- **Goal:** Xác minh không vỡ selector, Tab order, hay luồng điều hướng thực tế trên trình duyệt (không chạy full E2E theo `AGENTS.md`).
- **Target files and symbols:** 13 E2E specs (`admin-library-listening`, `admin-library-reading`, `invoice-detail`, `manual-student-and-trial-grading`, `student-row-detail`, `teacher-auto-graded-review`, `teacher-grade-submission`, `vocab-hub-suggestion`, `vocab-srs`, `ai-exam-import-ac-002`, `class-status`, `student-class-detail`, `student-session-detail`).
- **Steps:**
  1. Kiểm tra các cổng `8100–8105` rảnh (`ss -ltnp` hoặc `lsof`).
  2. Chạy `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e ...` (có thể chia 2–3 đợt nếu cần giữ nhẹ bộ nhớ).
- **Success criteria:** Toàn bộ 13 E2E specs pass 100%, không còn process nền mồ côi.
- **Verify:** Tất cả các đợt chạy `pnpm --filter e2e e2e` exit 0.

### Task 6.2 — Chụp và kiểm tra thị giác Light/Dark 3 viewport & lưu ảnh POT
- **Goal:** Xác minh trực quan không lỗi tràn ngang 375px, không thò viền âm, tương phản `border-input` rõ ở cả Light/Dark, và tạo bộ ảnh POT cho issue/PR.
- **Target files and symbols:** `scripts/design-compare/capture.mjs`, `plans/reports/<ISSUE_NUM>-back-buttons-*.png`.
- **Steps:**
  1. Chạy `node scripts/design-compare/capture.mjs --side app --screens t-class-detail,t-student-detail,t-syllabus-detail,t-grading,t-invoice,s-class-detail,s-vocab-catalog --force`.
  2. Đọc ảnh PNG trong `scripts/design-compare/.state/raw/new/...` qua `read_file` ở desktop/tablet/phone + light/dark để kiểm tra trực quan.
  3. Copy các ảnh đại diện (3 viewport + Light/Dark cho Teacher và Student) sang `plans/reports/<ISSUE_NUM>-back-buttons-<screen>-<viewport>-<theme>.png`.
  4. Kiểm tra `git status` không có thay đổi ngoài ý muốn trong `plans/261020-1446-378-redesign-design-v2/`.
- **Success criteria:** Ảnh rõ ràng, không cắt chữ/tràn ngang, ảnh POT nằm gọn trong `plans/reports/`.
- **Verify:** `ls plans/reports/*-back-buttons-*.png` tồn tại và ảnh kiểm tra qua `read_file` đạt chất lượng UI.

### Task 6.3 — Local Code Review, Ship Beta PR, Review PR, Merge & CI Convergence + POT
- **Goal:** Hoàn tất review local, checkpoint `kongming`, mở PR vào `develop`, review/reply PR, cổng `kongming` post-PR, gắn nhãn `ready to ship beta`, merge vào `develop`, theo dõi CI/staging xanh, đóng plan index, và đăng POT lên issue.
- **Target files and symbols:** Git branch `vinh19410/fix-enlarge-back-buttons`, GitHub issue `#<ISSUE_NUM>`, PR vào `develop`.
- **Steps:**
  1. Spawn `code-reviewer` kiểm tra `git diff develop`; sửa hết lỗi Critical/Important nếu có và chạy lại gate (`pnpm exec biome check .`, `pnpm check-types`, `pnpm test`).
  2. Spawn `kongming` cho checkpoint Post-Local-Review.
  3. Merge `origin/develop`, cập nhật `plan.md` (`status: completed`) + `ak plan update --status completed`, viết journal (nếu bật), commit sạch (conventional commit, không nhắc AI/mã plan), push và tạo PR `--base develop` kèm `Closes #<ISSUE_NUM>` + ảnh POT theo commit SHA. Link PR với `ak plan update --linked-pr <PR_NUM>`.
  4. Chạy `/ak-review-pr <PR_NUM> --fix --reply --advice`: đợi `gh pr checks <PR_NUM> --watch` xanh, xử lý phát hiện nếu có, post review `--comment`, và spawn `kongming` post đánh giá lên cả PR và issue.
  5. Gắn nhãn `ready to ship beta` lên PR & issue, gỡ `ready to cook` và `in progress` khỏi issue.
  6. Merge PR vào `develop`, theo dõi CI (`ci.yml`) và `deploy-staging.yml` tới khi xanh hoàn toàn, chạy `ak plan close`, và đăng comment POT cuối lên issue `#<ISSUE_NUM>` (kiểm chứng bằng `gh issue view <ISSUE_NUM> --comments`).
- **Success criteria:** PR merged vào `develop`, CI + staging deploy xanh, issue đã gắn `ready to ship beta` và có POT comment hợp lệ với ảnh permalink theo SHA.
- **Verify:** `gh pr view <PR_NUM> --json state,mergeCommit` (`MERGED`), `gh run list --branch develop` xanh, và `gh issue view <ISSUE_NUM> --comments` hiển thị POT đầy đủ.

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
