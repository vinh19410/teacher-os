# Phase 04 — E2E, Quality Gates, Review, Docs & Beta Ship

Status: Done

## Goal

Cập nhật E2E spec `vocab-hub-suggestion.spec.ts`, chụp 6 ảnh POT (3 viewport Light + Dark) kiểm tra không tràn ngang kể cả `320×568`, chạy toàn bộ local gates (`biome`, `check-types`, unit/server/api tests), qua review local + `kongming` checkpoints, cập nhật `DESIGN.md`, ship PR beta vào `develop`, đăng POT, merge và theo dõi CI/deploy-staging xanh.

## Files to Create or Modify

- `apps/e2e/specs/vocab-hub-suggestion.spec.ts`
- `DESIGN.md`
- `open-design/vocab-progress-preview.html` (commit theo convention)
- `plans/reports/<ISSUE>-vocab-progress-{1440,768,375}-{light,dark}.png`

## Tasks & Steps

### Task 4.1 — Update and run targeted E2E spec + capture POT screenshots
- **Goal:** Cập nhật `apps/e2e/specs/vocab-hub-suggestion.spec.ts` khớp UI Tiến độ mới, kiểm tra overflow ở `1440×900`, `768×1024`, `375×812`, `320×568` cho cả Light và Dark, và chụp 6 ảnh POT vào `plans/reports/`.
- **Target files and symbols:** `apps/e2e/specs/vocab-hub-suggestion.spec.ts`.
- **Steps:**
  1. Cập nhật test `"teacher sees student progress in /vocab Progress tab, revokes suggestion, and student loses deck access"` kiểm tra scope `"Chưa xếp lớp"`, bảng học viên, mở sheet chi tiết (và chế độ `"Từng học viên"`), toggle `7 ngày`/`30 ngày`, kiểm tra staleTime=0 sau khi thu hồi gợi ý (`vocab-progress-empty`).
  2. Kiểm tra lớp có học viên enrolled, không tràn ngang ở 4 viewport Light + Dark, lưu 6 ảnh POT theo định dạng `plans/reports/<ISSUE>-vocab-progress-<vp>-<theme>.png`.
  3. Chạy chỉ spec này với port override `8100..8105` (tuyệt đối không chạy full E2E).
- **Success criteria:** Spec `vocab-hub-suggestion.spec.ts` pass và 6 ảnh POT tồn tại, sắc nét, không tràn ngang.
- **Verify:** `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-hub-suggestion.spec.ts` exits 0.

### Task 4.2 — Local quality gates, Kongming counsel & Code Review
- **Goal:** Chạy toàn bộ lint, typecheck, test suite các package liên quan, xin tư vấn `kongming` và xử lý mọi finding Critical/Important từ `code-reviewer`.
- **Target files and symbols:** toàn repo phạm vi liên quan.
- **Steps:**
  1. Chạy `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter @teacher-os/api test`, `pnpm --filter server test`, `pnpm --filter web test`.
  2. Spawn `kongming` (`Model="pro"`) checkpoint sau implementation.
  3. Spawn `code-reviewer` kiểm tra diff; sửa mọi finding Critical/Important rồi chạy lại gates bị ảnh hưởng.
  4. Spawn `kongming` (`Model="pro"`) checkpoint sau local review.
- **Success criteria:** Toàn bộ gates xanh, 0 Critical/Important findings còn tồn đọng.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter web test` exits 0.

### Task 4.3 — Update `DESIGN.md`, finalize plan/journal, and ship beta PR to `develop`
- **Goal:** Cập nhật `DESIGN.md`, đồng bộ `origin/develop`, commit & push, mở PR beta, review/fix PR, chạy mandatory `kongming` post-PR gate, đăng POT lên issue, gắn label `ready to ship beta`, merge vào `develop`, và theo dõi CI/deploy-staging xanh.
- **Target files and symbols:** `DESIGN.md`, `plans/261201-1401-redesign-teacher-vocab-progress/*`.
- **Steps:**
  1. Cập nhật `DESIGN.md` ghi rõ tokens mới và các lệch có chủ đích so với `open-design/vocab-progress-preview.html`.
  2. Merge `origin/develop` vào nhánh hiện tại, chạy lại gate nếu có merge mới, cập nhật `plan.md` & các phase sang `status: completed` + checked checkboxes.
  3. Viết journal kỹ thuật nếu `journal.auto` không tắt, stage toàn bộ file thuộc task, commit theo conventional commits và `git push -u origin vinh19410/redesign-teacher-vocab-progress`.
  4. Mở PR tới `develop`, theo dõi PR CI xanh, chạy review/fix nếu có comment, spawn `kongming` mandatory post-PR gate và đăng nhận xét lên PR + issue.
  5. Đăng comment POT chứa đủ 6 ảnh permalink theo `<COMMIT_SHA>` lên issue, gắn label `ready to ship beta`, merge PR vào `develop`, đóng plan index và theo dõi CI/deploy-staging trên `develop` tới khi xanh.
- **Success criteria:** PR đã merge vào `develop`, CI & `deploy-staging.yml` xanh, POT comment xác nhận hợp lệ trên issue.
- **Verify:** `gh run list --branch develop --limit 2` shows `completed` + `success` for the merge commit.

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
