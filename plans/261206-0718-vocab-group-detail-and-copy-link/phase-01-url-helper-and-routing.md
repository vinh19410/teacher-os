---
phase: 1
title: "Phase 1: URL Helper, Route Matchers & Breadcrumb"
status: pending
priority: P1
effort: "45m"
dependencies: []
---

# Phase 1: URL Helper, Route Matchers & Breadcrumb

## Goal
Thêm hàm tạo deep-link nhóm bộ từ vựng học viên `buildStudentVocabGroupUrl`, đăng ký route `/vocab/groups/$groupId` ở cả route matcher Teacher Web (`apps/web`) lẫn Unified LMS Worker (`apps/lms`), và khai báo breadcrumb cho `AppShell`.

## Files to Create / Modify
- Modify: `apps/web/src/lib/student-portal-url.ts`
- Modify: `apps/web/src/lib/student-portal-url.test.ts`
- Modify: `apps/web/src/routes-matcher.ts`
- Modify: `apps/web/src/routes-matcher.test.ts`
- Modify: `apps/lms/src/routes-matcher.ts`
- Modify: `apps/lms/src/worker.test.ts`
- Modify: `apps/web/src/components/layout/app-shell.tsx`

## Tasks & Steps

### Task 1.1 — Thêm `buildStudentVocabGroupUrl` (TDD Red → Green)
- **Goal:** Giáo viên tạo được deep-link an toàn `<origin>/student/practice/vocabulary/groups/<groupId>`, tái sử dụng logic chuẩn hoá origin và segment sẵn có.
- **Target files and symbols:**
  - `apps/web/src/lib/student-portal-url.test.ts` (lines 1-191)
  - `apps/web/src/lib/student-portal-url.ts` (`buildStudentVocabDeckUrl` around lines 68-83)
- **Steps:**
  1. Trong `apps/web/src/lib/student-portal-url.test.ts`, import `buildStudentVocabGroupUrl` và thêm test cases:
     - UUID sạch (`172644d3-ec3f-55b4-9a33-f28fea90334d`) + trim + ký tự đặc biệt không khoảng trắng (`group-1+a&b`) với origin prod/staging/localhost/fallback (`javascript:alert(1)` → `DEFAULT_STUDENT_PORTAL_ORIGIN`).
     - Trả về `null` cho chuỗi rỗng, whitespace, khoảng trắng bên trong (`"group 1"`), ký tự điều khiển/Bidi (`"\n"`, `"\u0000"`, `"\u202E"`), độ dài `> 200`, `.`, `..`, `.env`, `foo..bar`, `grp/sub`, `grp\sub`, `?`, `#`.
  2. Chạy `pnpm --filter web test -- src/lib/student-portal-url.test.ts` và xác nhận Red phase (fail do chưa export `buildStudentVocabGroupUrl`).
  3. Trong `apps/web/src/lib/student-portal-url.ts`, ngay sau `buildStudentVocabDeckUrl`, thêm helper `normalizeSafeVocabGroupId` (từ chối fail-closed ký tự control/Bidi `/[\p{Cc}\p{Cf}]/gu`, rỗng, độ dài `> 200`, `/\s/`, `.` đầu, `..`, `/`, `\`, `?`, `#` — khớp 100% với `parseSafeVocabEntityId` ở `apps/student`) và export `buildStudentVocabGroupUrl(groupId: string, rawOrigin?: string): string | null` dùng `resolveStudentPortalOrigin(rawOrigin)`, trả về `` `${origin}/student/practice/vocabulary/groups/${encodeURIComponent(safeGroupId)}` `` hoặc `null`.
- **Success criteria:** Tất cả unit test cũ và mới trong `student-portal-url.test.ts` pass.
- **Verify:** `pnpm --filter web test -- src/lib/student-portal-url.test.ts` exits 0 and prints all tests passed.

### Task 1.2 — Đăng ký `/vocab/groups/` ở `apps/web` & `apps/lms` Route Matchers và `AppShell` Breadcrumb
- **Goal:** Route `/teacher/vocab/groups/$groupId` trả về HTTP 200 SPA shell trên cả Vite dev/preview lẫn LMS Worker, đồng thời topbar hiển thị đủ breadcrumb `Tổ chức › Từ vựng › Nhóm bộ từ`.
- **Target files and symbols:**
  - `apps/web/src/routes-matcher.test.ts` (lines 67-160)
  - `apps/lms/src/worker.test.ts` (lines 284-312)
  - `apps/web/src/routes-matcher.ts` (`VALID_DYNAMIC_PREFIXES`, lines 46-63)
  - `apps/lms/src/routes-matcher.ts` (`VALID_TEACHER_DYNAMIC_PREFIXES`, lines 56-65)
  - `apps/web/src/components/layout/app-shell.tsx` (`ROUTE_CRUMBS`, lines 34-70)
- **Steps:**
  1. Trong `apps/web/src/routes-matcher.test.ts`:
     - Thêm assertions trong `accepts valid dynamic sub-routes`: `isValidAppRoute("/vocab/groups/grp-123")` (`true`), `isValidAppRoute("/vocab/groups/grp-123/")` (`true`), `isValidAppRoute("/vocab/groups/grp-123?classId=cl-1")` (`true`), `isValidAppRoute("/vocab/groups")` (`false`), `isValidAppRoute("/vocab/groups/grp-123/extra")` (`false`).
     - Trong test drift guard (~line 148), thêm `.replace(/\$groupId/g, "sample-id")`.
  2. Trong `apps/lms/src/worker.test.ts` (quanh line 294), thêm `"/teacher/vocab/groups/grp-1"` vào danh sách valid `/teacher` routes (200 + `TEACHER_SHELL`) và kiểm tra `/teacher/vocab/groups/grp-1/extra` trả status `404`.
  3. Chạy test để xác nhận Red phase ở `routes-matcher.test.ts` và `worker.test.ts`.
  4. Thêm `"/vocab/groups/",` vào `VALID_DYNAMIC_PREFIXES` trong `apps/web/src/routes-matcher.ts` và `VALID_TEACHER_DYNAMIC_PREFIXES` trong `apps/lms/src/routes-matcher.ts`.
  5. Trong `apps/web/src/components/layout/app-shell.tsx`, thêm `"/_auth/vocab/groups/$groupId": ["Từ vựng", "Nhóm bộ từ"],` vào `ROUTE_CRUMBS` ngay sau `"/_auth/vocab/": ["Từ vựng"]`.
- **Success criteria:** Cả `routes-matcher.test.ts` và `worker.test.ts` pass 100%, `ROUTE_CRUMBS` có key `"/_auth/vocab/groups/$groupId"`.
- **Verify:** `pnpm --filter web test -- src/lib/student-portal-url.test.ts src/routes-matcher.test.ts && pnpm --filter lms test -- src/worker.test.ts` exits 0 and prints all tests passed.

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
