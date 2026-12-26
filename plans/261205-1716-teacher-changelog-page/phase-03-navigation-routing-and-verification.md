---
phase: 3
title: "Phase 3: Navigation, VersionBadge, Route Parity & Verification"
status: completed
priority: P1
dependencies: [2]
---

# Phase 3: Navigation, VersionBadge, Route Parity & Verification

## Goal

Gắn trang `/changelog` vào sidebar giáo viên, breadcrumbs, tìm kiếm ⌘K, `VersionBadge` có thể bấm được (giữ nguyên DOM invariant của `app-shell.test.tsx:393`), đồng bộ route matcher giữa `apps/web` và `apps/lms`, kiểm chứng tách bundle chunk, chạy focused E2E và chuẩn bị POT screenshots.

## Files to Create / Modify

- Modify: `packages/ui/src/components/app-shell/nav-group.tsx`
- Modify: `packages/ui/src/components/app-shell/app-shell.tsx`
- Modify: `apps/student/src/components/layout/student-nav.tsx`
- Modify: `apps/web/src/components/layout/sidebar.tsx`
- Modify: `apps/web/src/components/layout/app-shell.tsx`
- Modify: `apps/web/src/components/layout/version-badge.tsx`
- Modify: `apps/web/src/routes-matcher.ts`
- Modify: `apps/lms/src/routes-matcher.ts`
- Modify: `apps/web/src/components/layout/sidebar.test.tsx`
- Modify: `apps/web/src/components/layout/version-badge.test.tsx`
- Modify: `apps/web/src/components/layout/app-shell.test.tsx`
- Modify: `apps/web/src/routes-matcher.test.ts`
- Modify: `apps/lms/src/worker.test.ts`
- Create: `apps/e2e/specs/teacher-changelog.spec.ts`
- Modify: `DESIGN.md`

## Tasks & Steps

### Task 3.1 — Mở rộng `ShellLinkProps` hỗ trợ `"data-testid"`, đóng drawer mobile khi bấm footer và sửa focus trap của `VersionBadge`
<!-- Updated: Red Team Session 1 - Fix collapsed lg:hidden focus trap and mobile drawer closeDrawer on same-route click -->
- **Goal:** `VersionBadge` là link `<Link href="/changelog" data-testid="app-version">` ẩn khỏi layout & Tab order khi sidebar desktop thu gọn (`lg:hidden`), đóng được mobile drawer khi click kể cả đang ở `/changelog`, và tuân thủ WCAG 2.5.3 Label in Name.
- **Target files and symbols:** `packages/ui/src/components/app-shell/nav-group.tsx` (`ShellLinkProps`, `DefaultShellLink`), `packages/ui/src/components/app-shell/app-shell.tsx` (`AppShell` `footerSlot`), `apps/student/src/components/layout/student-nav.tsx` (`StudentShellLink`), `apps/web/src/components/layout/sidebar.tsx` (`TeacherShellLink`), `apps/web/src/components/layout/app-shell.tsx` (`AppShellFrame`), `apps/web/src/components/layout/app-shell.test.tsx` (`StubLink`), `apps/web/src/components/layout/version-badge.tsx` (`VersionBadge`).
- **Steps:**
  1. Thêm `"data-testid"?: string;` vào `ShellLinkProps` và forward trong `DefaultShellLink`, `TeacherShellLink`, `StudentShellLink`, và `StubLink`.
  2. Cho phép `footerSlot` trong `packages/ui/src/components/app-shell/app-shell.tsx` nhận `ReactNode | ((ctx: { closeDrawer: () => void }) => ReactNode)` và resolve ngay tại `AppShell` trước khi truyền vào `<Sidebar>` (giữ nguyên `packages/ui/src/components/app-shell/sidebar.tsx` và tương thích ngược 100% với `apps/student`).
  3. Trong `apps/web/src/components/layout/app-shell.tsx:241-245`, dùng `collapsed && "lg:hidden"` thay `lg:sr-only` trên thẻ bọc `VersionBadge` (loại bỏ invisible Tab stop ở 64px rail desktop nhưng giữ nguyên hiển thị ở drawer mobile `< lg`), và truyền `onNavigate={closeDrawer}` vào `<VersionBadge />`.
  4. Cập nhật `VersionBadge` nhận `{ onNavigate?: () => void }`, dùng `useShellLink()` render `<Link href="/changelog" data-testid="app-version" aria-label={...v{__APP_VERSION__}...} onClick={onNavigate}>` bọc `<Badge>`.
  5. Cập nhật assertion trong `apps/web/src/components/layout/app-shell.test.tsx` kiểm tra `lg:hidden` khi collapsed và đóng drawer khi click `VersionBadge`.
- **Success criteria:** `version-badge.test.tsx` và `app-shell.test.tsx` đều pass, không còn focus stop ẩn khi sidebar desktop thu gọn.
- **Verify:** `pnpm --filter web test -- src/components/layout/version-badge.test.tsx src/components/layout/app-shell.test.tsx && pnpm --filter student test -- src/components/layout` exits 0.

### Task 3.2 — Gắn sidebar, breadcrumbs, và route matcher parity (`apps/web` + `apps/lms`)
- **Goal:** Người dùng truy cập `/teacher/changelog` qua sidebar, ⌘K, hoặc tải trực tiếp URL đều nhận HTTP 200 và highlight đúng menu/breadcrumb.
- **Target files and symbols:** `apps/web/src/components/layout/sidebar.tsx` (`TEACHER_NAV`, `ACTIVE_KEY_BY_PREFIX`), `apps/web/src/components/layout/app-shell.tsx` (`ROUTE_CRUMBS`), `apps/web/src/routes-matcher.ts` (`VALID_EXACT_ROUTES`), `apps/lms/src/routes-matcher.ts` (`VALID_TEACHER_EXACT_ROUTES`).
- **Steps:**
  1. Thêm `{ key: "changelog", label: "Nhật ký cập nhật", icon: History, href: "/changelog" }` cuối nhóm `"Kinh doanh"` (sau `profile`, KHÔNG thêm vào `FINANCE_NAV_KEY_MAP`) và thêm `"/changelog": "changelog"` vào `ACTIVE_KEY_BY_PREFIX`.
  2. Thêm `"/_auth/changelog": ["Nhật ký cập nhật"]` vào `ROUTE_CRUMBS`.
  3. Thêm `"/changelog": true` vào `VALID_EXACT_ROUTES` (`apps/web/src/routes-matcher.ts`) và `VALID_TEACHER_EXACT_ROUTES` (`apps/lms/src/routes-matcher.ts`).
  4. Cập nhật các unit test: `sidebar.test.tsx`, `app-shell.test.tsx`, `routes-matcher.test.ts`, `apps/lms/src/worker.test.ts`.
- **Success criteria:** Toàn bộ unit test của `web` và `lms` pass.
- **Verify:** `pnpm --filter web test && pnpm --filter lms test` exits 0.

### Task 3.3 — Kiểm tra build, cô lập bundle chunk, focused E2E, `design:compare` và POT screenshots
<!-- Updated: Red Team Session 1 - Include pnpm design:compare verification per AGENTS.md/REVIEW.md -->
- **Goal:** Xác minh 275 KB markdown chỉ nằm trong lazy chunk của `changelog`, trang hoạt động thật end-to-end, không tràn ngang ở `320px/375px/768px/1440px` trên Light & Dark, không regression shell trên `design:compare`, và lưu ảnh POT vào `plans/reports/`.
- **Target files and symbols:** `apps/e2e/specs/teacher-changelog.spec.ts`, `DESIGN.md`, `plans/reports/*-teacher-changelog-*.png`.
- **Steps:**
  1. Build `apps/web` và xác minh bằng `grep -l "2026-08-15" apps/web/dist/assets/*.js` chỉ ra đúng 1 file chunk lazy của `changelog` và tên file chunk đó không nằm trong `apps/web/dist/index.html` (`<script>` / `<link rel="modulepreload">`).
  2. Viết và chạy focused E2E spec `apps/e2e/specs/teacher-changelog.spec.ts` + `apps/e2e/specs/sidebar-collapse.spec.ts` với port `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105` (tuyệt đối KHÔNG chạy full E2E).
  3. Chụp screenshot Light & Dark ở `1440×900`, `768×1024`, `375×812` vào `plans/reports/` (dữ liệu seed/e2e sạch, không secret/PII) và tự kiểm tra bằng `read_file`.
  4. Chạy `pnpm design:compare --screens t-dashboard,t-profile` (không truyền `--` đứng riêng; thêm `--side app` nếu repo design private không clone được) để xác minh global sidebar/footer không làm hỏng screenshot shell.
  5. Cập nhật mục ngắn trong `DESIGN.md` mô tả quy ước trang `/teacher/changelog` và thêm 1 dòng nhắc ngắn trong phần quy ước đầu `CHANGELOG.md` (trước `---`) không ghi secret/token/PII/chi tiết lỗ hổng chưa vá vào changelog.
  6. Chạy full non-E2E gates: `pnpm check && pnpm check-types && pnpm test`.
- **Success criteria:** `pnpm check`, `pnpm check-types`, `pnpm test`, `design:compare`, kiểm tra tách bundle chunk và 2 focused E2E specs đều xanh; ảnh POT sạch và đúng 3 viewport Light/Dark.
- **Verify:** `pnpm check && pnpm check-types && pnpm test` exits 0, `grep -l "2026-08-15" apps/web/dist/assets/*.js | wc -l` equals `1`, và focused E2E exit 0.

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
