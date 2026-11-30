---
title: "Fix student dashboard greeting showing trailing word instead of full student name"
description: "Hiển thị đầy đủ tên học viên đã lưu trong lời chào trang chủ `/student` (#969) thay vì cắt lấy từ cuối cùng, kèm fallback `me.user?.name` -> `\"bạn\"`, wrapping cho màn hình nhỏ và kiểm chứng unit + E2E."
status: completed
priority: P2
effort: "30m"
tags: [bugfix, ux, student, greeting]
created: 2026-11-30
---

# Fix student dashboard greeting showing trailing word instead of full student name (#969)

## Overview

`apps/student/src/components/overview/greeting-header.tsx` hiện cắt tên học viên bằng `studentName.trim().split(/\s+/)` và chỉ lấy phần tử cuối (`nameParts[nameParts.length - 1]`). Cách làm này giả định mọi tên đều theo thứ tự `Họ [Đệm] Tên` của tiếng Việt nên với tên như `"Grok Test Student"`, `"John Smith"` hay `"Học viên A"`, lời chào bị biến thành `"Chào Student"`, `"Chào Smith"`, `"Chào A"`, và khi tên rỗng sẽ hiện `"Chào "` cụt lủn.

Giải pháp chuẩn hoá việc hiển thị tên đầy đủ đã lưu qua helper thuần `resolveStudentGreetingName(studentName, fallbackName)` (`studentName` chuẩn hoá khoảng trắng → `fallbackName` từ `me.user?.name` → `"bạn"`), thêm `break-words [overflow-wrap:anywhere]` cho `<h1>` theo precedent của dashboard giáo viên, đồng bộ fallback `userName` truyền vào `<StudentShell>`, và khoá hồi quy bằng unit test TDD + E2E responsive/Light-Dark.

## Locked Scope & Explicit Non-Goals

- **In Scope:**
  - `apps/student/src/components/overview/greeting-header.tsx`: thêm helper `resolveStudentGreetingName`, prop `fallbackName?: string`, cập nhật `GreetingHeader` và class wrap cho `<h1>`.
  - `apps/student/src/routes/_auth/index.tsx`: truyền `fallbackName={me.user?.name}` cho `GreetingHeader` và chuẩn hoá `userName` (`.trim()`) truyền cho `StudentShell`.
  - `apps/student/test/overview.test.tsx`: cập nhật và mở rộng unit test TDD cho `resolveStudentGreetingName` và `GreetingHeader`.
  - `apps/e2e/specs/student-portal-onboarding.spec.ts`: bổ sung E2E test kiểm chứng `"Chào Grok Test Student"` qua `1440×900`, `768×1024`, `375×812`, `320×568` × Light/Dark + chụp 6 ảnh POT (`plans/reports/969-student-greeting-*.png`).
  - `CHANGELOG.md`, `plans/journals/2026-11-30-fix-student-greeting-name-969.md`, `plans/261130-0309-969-fix-student-greeting-name/plan.md`.
- **Explicit Non-Goals:**
  - Không thay đổi backend API, DB schema, logic provisioning (`student-provisioning.ts`), hay `StudentShell` label `"Học viên"` khi chưa load.
  - Không bump version trong `package.json` (PR beta vào `develop`).
  - Không chạy full E2E suite ở local (`AGENTS.md`); chỉ chạy `student-portal-onboarding.spec.ts` với port override `8100–8105`.

## Acceptance Criteria

- [x] Trang `/student` hiển thị `"Chào Grok Test Student"` khi học viên có tên `"Grok Test Student"` (không hiển thị `"Chào Student"`).
- [x] `resolveStudentGreetingName` giữ nguyên tên đầy đủ đã rút gọn khoảng trắng thừa (`"Nguyễn Văn Minh"` → `"Nguyễn Văn Minh"`, `"Lê Minh Anh"` → `"Lê Minh Anh"`, `"Lan"` → `"Lan"`, `"John Smith"` → `"John Smith"`), fallback về `fallbackName` (`me.user?.name`) khi `studentName` rỗng/toàn khoảng trắng, và về `"bạn"` khi cả hai đều rỗng.
- [x] Tiêu đề `<h1>` có `break-words [overflow-wrap:anywhere]`, không gây tràn ngang ở `1440×900`, `768×1024`, `375×812`, `320×568` trên cả Light và Dark mode.
- [x] `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student test`, `pnpm build` và `student-portal-onboarding.spec.ts` pass; 6 ảnh POT được kiểm tra và sẵn sàng đính kèm theo commit SHA trên issue #969.

## Verification Commands

- TDD Red & Green: `pnpm --filter student exec vitest run test/overview.test.tsx`
- E2E & POT: `CAPTURE_POT_ISSUE=969 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-portal-onboarding.spec.ts`
- Quality Gates: `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student test`, `pnpm build`

## Red Team Review

- **Empty / whitespace-only name:** `"".trim().split(/\s+/)` trước đây trả `""` gây ra `"Chào "`. `resolveStudentGreetingName` fallback sang `me.user?.name` rồi `"bạn"` nên không bao giờ rỗng.
- **Partial mock null-safety (`me.user?.name`):** Một số unit test hoặc mock `StudentMe` có thể không đầy đủ hoặc có `user.name` toàn khoảng trắng; dùng optional chaining `me.user?.name` và `normalizeDisplayName` tránh runtime crash.
- **Long full name on mobile (`375×812`, `320×568`):** Hiển thị đầy đủ họ tên làm `<h1>` dài hơn. Thêm `break-words [overflow-wrap:anywhere]` khớp `apps/web/src/routes/_auth/dashboard.tsx:202` và assert `scrollWidth <= clientWidth` + `boundingBox` ở 4 viewport × 2 theme.
- **E2E strict mode & placement modal:** Khi chụp ảnh POT ở trang chủ `/student`, nếu xuất hiện `[role="dialog"]` (modal nhắc làm placement test), kiểm tra và đóng bằng `Escape` trước khi assert/chụp ảnh để không che mất header chào.
- **AGENTS.md / REVIEW.md / DESIGN.md compliance:** Chỉ dùng token chuẩn trong `GreetingHeader`, không thêm hex cứng, không đặt plan ID trong code/test/commit message, không chạy full E2E ở local.
