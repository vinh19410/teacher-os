---
phase: 3
title: "Targeted E2E, Visual Audit, Docs & Dual-Stage Ship"
status: completed
---

# Phase 3: Targeted E2E, Visual Audit, Docs & Dual-Stage Ship

## Context

Kiểm chứng E2E thực tế trên stack Hono + Vite preview (port `8100..8105`), chụp screenshot POT 3 viewport Light/Dark, chạy toàn bộ local quality gates + `design:compare`, review độc lập bằng `code-reviewer`, đồng bộ docs (`DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md`), và ship dual-stage (`develop` → Staging CI/Deploy green, rồi cherry-pick sạch sang `main` → Prod CI/E2E/Deploy green), cuối cùng đăng POT comment lên GitHub issue.

## Files Modified

- `apps/e2e/specs/class-assign.spec.ts`
- `plans/reports/<issue>-recall-*.png`
- `DESIGN.md`
- `docs/codebase-summary.md`
- `CHANGELOG.md`
- `plans/261207-1537-recall-class-assignments/*.md`

## Steps

1. **Targeted E2E & POT Screenshots (`apps/e2e/specs/class-assign.spec.ts`):**
   - Giao trùng cùng 1 đề 2 lần cho lớp và 1 bài có học viên nộp bài.
   - Xác minh nút `"Thu hồi"` chỉ hiện trên lượt 0 đã nộp, không hiện trên bài đã nộp.
   - Kiểm tra reflow không overflow/overlap ở 1440×900, 768×1024, 375×812 (Light + Dark) và 320×812; chụp POT screenshots vào `plans/reports/`.
   - Thực hiện thu hồi 1 bản trùng → kiểm tra biến mất ở danh sách lớp giáo viên và cổng học viên, bản còn lại và đề gốc trong Ngân hàng đề giữ nguyên.
   - Chạy `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e apps/e2e/specs/class-assign.spec.ts`.

2. **Full Local Gates & Independent Code Review:**
   - Chạy `pnpm check`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm test`, `pnpm design:compare`.
   - Spawn `code-reviewer` subagent review diff, sửa mọi lỗi Critical/Important, chạy lại gates.

3. **Docs Sync:**
   - Cập nhật `DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md`, và đánh dấu plan `completed`.

4. **Dual-Stage Ship (`--both`):**
   - **Beta (`develop`):** Commit, push, mở PR vào `develop`, review/fix/reply, gắn nhãn `ready to ship beta` (gỡ `in progress`), squash-merge vào `develop`, theo dõi CI & `deploy-staging.yml` tới khi xanh.
   - **Stable (`main`):** Tạo branch sạch từ `origin/main` (worktree phụ), `git cherry-pick` commit từ Beta, chạy local gates, push và mở PR vào `main`, review/fix/reply, chờ toàn bộ CI + `e2e.yml` 6 shard xanh, gắn nhãn `ready to ship stable` (gỡ `ready to ship beta`), squash-merge vào `main`, theo dõi `deploy.yml` tới khi xanh, dọn worktree phụ và đóng plan index.
   - **POT Comment:** Đăng comment POT tiếng Việt lên GitHub issue kèm link ảnh theo commit SHA, kết quả gate và link Beta/Stable PR & workflow runs.

## Validation & Rollback

- Validation: Toàn bộ local gates + E2E spec + Beta CI/Deploy + Stable CI/E2E/Deploy pass.
- Rollback: Revert PR qua `gh pr` / `git revert` nếu cần sau khi merge.
