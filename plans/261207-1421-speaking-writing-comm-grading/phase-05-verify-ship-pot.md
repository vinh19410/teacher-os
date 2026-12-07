---
title: "Phase 5: Verification, Visual QA, Review & Dual-Stage Ship"
status: completed
---

# Phase 5: Verification, Visual QA, Review & Dual-Stage Ship

## Goal
Kiểm chứng toàn bộ gates local, E2E lẻ, visual QA 3 viewport light/dark, review độc lập, ship lần lượt `develop` (beta) rồi `main` (stable) và đăng comment POT lên GitHub issue.

## Files to Create / Modify
- Modify: `apps/e2e/specs/teacher-grade-submission.spec.ts`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/<issue>-comm-grading-*.png`

## Tasks
1. Chạy `pnpm check`, `pnpm check-types`, `pnpm test`.
2. Cập nhật và chạy spec E2E lẻ `apps/e2e/specs/teacher-grade-submission.spec.ts` với port 8100–8105.
3. Chụp screenshot POT trên 3 viewport (`1440×900`, `768×1024`, `375×812`) cả light & dark cho `/grading`, `/grading/$attemptId` (lớp Giao tiếp + modal Rubric), và cổng học viên; kiểm tra `pnpm design:compare` nếu áp dụng.
4. Gọi `code-reviewer` rà soát pending diff và xử lý mọi phát hiện Critical/Important.
5. Cập nhật `CHANGELOG.md`, commit + push + mở PR vào `develop`, review/merge và chờ CI + staging deploy xanh.
6. Cherry-pick sạch sang nhánh mới từ `origin/main` (chỉnh `_journal.json` `idx: 122` cho `0125`), verify local gates, mở PR vào `main`, chờ CI + 6-shard E2E + deploy prod xanh.
7. Đăng comment POT đầy đủ lên GitHub issue và kiểm tra lại bằng `gh issue view`.

## Verify
- `pnpm check && pnpm check-types && pnpm test` exits 0
- Focused E2E `teacher-grade-submission.spec.ts` exits 0
- Beta (`develop`) và Stable (`main`) CI/deploy runs terminal green
