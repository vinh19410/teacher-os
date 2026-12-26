---
phase: 2
title: "Local Gates, 3-Viewport Visual QA, Review & Beta Ship"
status: todo
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Local Gates, 3-Viewport Visual QA, Review & Beta Ship

## Goal

Chạy toàn bộ quality gates local, kiểm tra trực quan `b13` và `b47` ở 3 viewport (Light + Dark) với ảnh chụp POT lưu trong `plans/reports/`, hoàn tất review độc lập + checkpoint `kongming`, ship PR lên `develop`, merge và theo dõi CI/deploy staging đến khi xanh.

## Files to Create / Modify

- Create: `plans/reports/<ISSUE_NUMBER>-grammar-guide-b13-1440-light.png`
- Create: `plans/reports/<ISSUE_NUMBER>-grammar-guide-b13-1440-dark.png`
- Create: `plans/reports/<ISSUE_NUMBER>-grammar-guide-b13-768-light.png`
- Create: `plans/reports/<ISSUE_NUMBER>-grammar-guide-b13-375-light.png`
- Create: `plans/reports/<ISSUE_NUMBER>-grammar-guide-b47-1440-light.png`
- Optional (only if visual QA finds cramped `<h3>` spacing): `packages/ui/src/lib/rich-text-content-classes.ts`

## Tasks & Steps

### Task 2.1 — Chạy lint, format và typecheck toàn monorepo
- **Goal:** Đảm bảo không có lỗi lint/format/type nào trước khi kiểm tra visual và review.
- **Target files and symbols:** Toàn bộ workspace (`package.json` scripts `check`, `check-types`).
- **Steps:**
  1. Chạy `pnpm check` (nếu có lỗi format do biome báo, chạy `pnpm check:fix` rồi chạy lại `pnpm check`).
  2. Chạy `pnpm check-types`.
- **Success criteria:** Cả `pnpm check` và `pnpm check-types` thoát mã 0.
- **Verify:** `pnpm check && pnpm check-types` exits 0.

### Task 2.2 — Kiểm tra trực quan 3 viewport (Light/Dark) và chụp ảnh POT
- **Goal:** Xác minh trên trình duyệt thật rằng `b13` (Nhóm A) và `b47` (Nhóm B) hiển thị tiêu đề `<h3>` và công thức `<strong>` đậm rõ ràng, `<code>` sắc nét, không tràn ngang ở `375×812`.
- **Target files and symbols:**
  - `plans/reports/<ISSUE_NUMBER>-grammar-guide-*.png`
  - (Điều kiện) `packages/ui/src/lib/rich-text-content-classes.ts`
- **Steps:**
  1. Khởi động stack local qua `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 pnpm --filter e2e run boot:api`, web (`VITE_SERVER_URL=http://localhost:8100 pnpm --filter web exec vite --port 8101 --strictPort`) và student (`VITE_SERVER_URL=http://localhost:8100 pnpm --filter student exec vite --port 8103 --strictPort`).
  2. Dùng script Playwright tạm (trong thư mục scratch, không commit vào repo) tạo tài khoản teacher/student dùng một lần, gán `syspack-foun-gt1-discipline`, mở màn hình làm bài `Buổi 13` (`b13`) và `Buổi 47` (`b47`), chụp 5 ảnh POT vào `plans/reports/`, kiểm tra `scrollWidth <= innerWidth` ở `375×812`.
  3. Tắt sạch toàn bộ tiến trình server dev vừa bật trên port `8100/8101/8103`.
  4. Mở từng ảnh bằng `read_file` để kiểm tra. Chỉ nếu `<h3>` dính sát `<ul>`/`<ol>`, mới bổ sung `[&_h3]:mb-1.5 [&_strong]:font-bold` vào `RICH_TEXT_CONTENT_CLASSES`, chụp lại ảnh, chạy lại UI test + `pnpm check` + `pnpm check-types` + `pnpm design:compare`.
- **Success criteria:** Đủ 5 ảnh PNG rõ nét, không tràn ngang, tiêu đề và công thức chính nổi bật rõ ở cả Light & Dark, không còn dev process mồ côi.
- **Verify:** Kiểm tra file ảnh tồn tại và sạch via `ls -la plans/reports/<ISSUE_NUMBER>-grammar-guide-*.png` và kiểm tra port `8100/8101/8103` đã trống.

### Task 2.3 — Local Code Review, Checkpoint `kongming`, Ship PR lên `develop`, Merge & CI Convergence
- **Goal:** Hoàn tất review độc lập, merge PR vào `develop`, theo dõi CI/deploy staging xanh, đăng nhận xét `kongming` và POT đầy đủ lên GitHub issue.
- **Target files and symbols:** Git branch `vinh19410/homework-grammar-guide-missing`, GitHub Issue & PR nhắm `develop`.
- **Steps:**
  1. Gọi `kongming` checkpoint hậu-triển khai; chạy subagent `code-reviewer` (`--pending --advice`) và xử lý mọi lỗi Critical/Important (nếu có).
  2. Gọi `kongming` checkpoint trước khi ship beta. Kiểm tra `git fetch origin develop` không có migration `0113` xung đột.
  3. Cập nhật `plan.md` (`status: completed`), stage và commit các file thuộc phạm vi (conventional commit, không có AI reference), push lên `origin`, mở PR nhắm `develop` bằng `gh pr create --base develop`.
  4. Chờ PR checks xanh (`gh pr checks <PR> --watch`), chạy fresh-context `ak-review-pr` pass, gọi `kongming` đăng đánh giá cuối + bước tiếp theo lên cả PR và source issue, gắn nhãn `ready to ship beta` và gỡ `ready to cook`/`in progress`.
  5. Merge PR vào `develop` (`gh pr merge <PR> --squash`), theo dõi workflow `develop` CI + `deploy-staging.yml` tới khi xanh hoàn toàn, đóng plan index nếu có, và đăng comment POT kèm ảnh permalink theo commit SHA lên GitHub issue.
- **Success criteria:** PR đã merge vào `develop`, workflow CI/staging deploy trên `develop` pass 100%, issue có đủ label, `kongming` review comment và POT verified qua `gh issue view`.
- **Verify:** `gh run list --branch develop --limit 3` cho thấy merge commit xanh hoàn toàn và `gh issue view <ISSUE_NUMBER> --comments` chứa đầy đủ POT với link ảnh hợp lệ.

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
