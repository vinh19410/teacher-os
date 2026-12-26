---
phase: 3
title: "Phase 3: E2E, Docs, POT, Design Compare & Ship"
status: done
priority: P1
effort: "1h"
dependencies: [2]
---

# Phase 3: E2E, Docs, POT, Design Compare & Ship

## Goal
Đồng bộ `DESIGN.md`, cập nhật và chạy spec E2E đơn lẻ `student-session-detail.spec.ts` (kèm chụp ảnh POT theo prefix issue mới), chạy `pnpm design:compare`, review code cục bộ, mở PR beta vào `develop`, review/fix/reply, đăng POT + đánh giá `kongming`, merge và theo dõi CI/deploy `develop` xanh.

## Files to Create / Modify
- Modify: `DESIGN.md`
- Modify: `apps/e2e/specs/student-session-detail.spec.ts`
- Create: `plans/reports/<ISSUE_NUM>-*.png` (POT screenshots)

## Tasks & Steps

### Task 3.1 — Cập nhật `DESIGN.md` và `apps/e2e/specs/student-session-detail.spec.ts`
- **Goal:** Cập nhật tài liệu thiết kế và E2E spec đơn lẻ khớp 3 section mới và không ghi đè ảnh `998-*.png`.
- **Target files and symbols:**
  - `DESIGN.md` (dòng ~116-120)
  - `apps/e2e/specs/student-session-detail.spec.ts`
- **Steps:**
  1. Cập nhật `DESIGN.md` mô tả trang `/classes/$classId/sessions/$date` có 3 phần độc lập (`Bài giảng`, `Tài liệu mở rộng`, `Bài tập được giao`) và `ClassLessonList` tách 3 pill đếm.
  2. Trong `apps/e2e/specs/student-session-detail.spec.ts`: thêm `const POT_PREFIX = process.env.POT_PREFIX ?? "998";`, cập nhật click tab `/Tài liệu mở rộng/`, dialog `"Thêm liên kết tài liệu mở rộng"`, kiểm tra section `"Bài tập đã giao cho buổi này"` hiển thị trên cả tab `"Bài giảng"` lẫn `"Tài liệu mở rộng"`, kiểm tra không tràn ngang 1440/768/375/320px ở modal giáo viên, cập nhật assertion 3 pill (`1 bài giảng`, `2 tài liệu mở rộng`, `1 bài tập`) và tách `session-extended-materials-section` vs `session-assignments-section`.
- **Success criteria:** Chạy đơn lẻ spec với `CAPTURE_POT=1 POT_PREFIX=<ISSUE_NUM>` exit 0, sinh ảnh mới và không đụng file `998-*.png`.
- **Verify:** `CAPTURE_POT=1 POT_PREFIX=<ISSUE_NUM> E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-session-detail.spec.ts` exits 0.

### Task 3.2 — Chạy `pnpm design:compare`, kiểm tra ảnh POT và Local Code Review
- **Goal:** Đảm bảo không hồi quy hình ảnh, kiểm mắt ảnh POT ở 3 viewport + Dark, và hoàn tất local code review dưới giám sát `kongming`.
- **Target files and symbols:**
  - `plans/reports/<ISSUE_NUM>-*.png`
- **Steps:**
  1. Đọc trực tiếp các ảnh `plans/reports/<ISSUE_NUM>-*.png` để xác nhận layout/contrast ở 1440/768/375 Light và 1440 Dark.
  2. Chạy `pnpm design:compare` (exit 0).
  3. Chạy `pnpm check && pnpm check-types`.
  4. Spawn `code-reviewer` review toàn bộ `git diff`; sửa mọi Critical/Important findings rồi chạy lại checks.
  5. Spawn `kongming` checkpoint trước khi ship.
- **Success criteria:** `design:compare`, `pnpm check`, `pnpm check-types` đều exit 0; 0 Critical/Important unresolved.
- **Verify:** `pnpm design:compare && pnpm check && pnpm check-types` exits 0.

### Task 3.3 — Ship Beta PR, PR Review Gate, POT Comment, Merge & CI Convergence
- **Goal:** Tạo PR vào `develop`, vượt qua review/CI, đăng đánh giá `kongming` và POT lên issue + PR, merge và theo dõi CI `develop` xanh.
- **Target files and symbols:**
  - `plans/261202-0744-lesson-extended-materials/plan.md`
- **Steps:**
  1. Chuyển plan status sang `completed` (`ak plan update ... --status completed`), merge `origin/develop`, commit sạch với conventional commit, push và mở PR `--base develop` qua `gh pr create`.
  2. Cập nhật `--linked-pr` trong plan index, watch `gh pr checks <PR_NUM> --watch`.
  3. Chạy review PR (`--fix --reply`), chạy checkpoint `kongming` sau khi CI xanh và post comment lên cả PR và source issue.
  4. Đăng comment POT lên issue bằng `gh issue comment --body-file` (kèm permalink SHA tới ảnh `plans/reports/<ISSUE_NUM>-*.png`), gắn label `ready to ship beta` và gỡ `in progress`.
  5. Merge PR vào `develop` và theo dõi `gh run watch` trên `develop` tới khi CI/deploy xanh; đóng plan index (`ak plan close`).
- **Success criteria:** PR đã merge vào `develop`, CI & deploy-staging trên `develop` xanh, POT và `kongming` assessment đã đăng đủ.
- **Verify:** `gh pr view <PR_NUM> --json state,mergedAt` shows `MERGED` and `gh run list --branch develop --limit 3` shows completed `success`.

## Verification
- `pnpm check && pnpm check-types` exits 0
- `pnpm design:compare` exits 0
- Single E2E spec `student-session-detail.spec.ts` exits 0
- PR merged to `develop` with green CI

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
