---
phase: 1
title: "Phase 1: Fix Preview Backup Link & Harden Server Origin"
status: pending
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Fix Preview Backup Link & Harden Server Origin

## Goal

Sửa link backup dưới nút `Mở cổng học viên` trong khung *Xem trước Email HTML* của `ConfirmOpeningModal` sang `<origin>/student/classes` (fallback `https://lms.msmy.io.vn/student/classes`) và bổ sung kiểm tra URL tuyệt đối sạch trong `classOpeningConfirmedEvents`.

## Files to Create / Modify

- Modify: `apps/web/src/components/modals/confirm-opening-modal.tsx`
- Modify: `apps/web/src/components/modals/confirm-opening-modal.test.tsx`
- Modify: `apps/server/src/lib/notifications/templates.ts`
- Modify: `apps/server/src/lib/notifications/templates.test.ts`

## Tasks & Steps

### Task 1.1 — Write failing TDD tests for preview URL resolution and modal iframe
<!-- Updated: Red Team Session 1 - check control chars before trim, reject query/hash/path on rawOrigin, use literal assertion in modal test -->
- **Goal:** Có bộ unit + component test thất bại trước khi sửa code (red phase) khóa chặt `DEFAULT_OPENING_PREVIEW_PORTAL_URL`, `resolveOpeningPreviewPortalUrl`, và HTML trong `iframe[srcdoc]`.
- **Target files and symbols:** `apps/web/src/components/modals/confirm-opening-modal.test.tsx` (imports từ `./confirm-opening-modal`, `describe("resolveOpeningPreviewPortalUrl")`, assertions trong test `"renders editable date picker..."`, và test fallback khi `previewOrigin` không hợp lệ).
- **Steps:**
  1. Import `DEFAULT_OPENING_PREVIEW_PORTAL_URL` và `resolveOpeningPreviewPortalUrl` từ `./confirm-opening-modal`.
  2. Thêm `describe("resolveOpeningPreviewPortalUrl")` kiểm tra:
     - `DEFAULT_OPENING_PREVIEW_PORTAL_URL === "https://lms.msmy.io.vn/student/classes"`.
     - Origin hợp lệ: `"https://lms.msmy.io.vn"`, `"https://lms.msmy.io.vn/"`, `"https://lms.staging.teacheros.io.vn"`, `"http://localhost:8001"` → `<origin>/student/classes`.
     - Fallback về `DEFAULT_OPENING_PREVIEW_PORTAL_URL` với các input không hợp lệ (kể cả ký tự điều khiển ở cuối trên domain không phải mặc định và dot-segment): `""`, `"   "`, `"null"`, `"/classes"`, `"file:///tmp"`, `"javascript:alert(1)"`, `"https://user:pass@lms.msmy.io.vn"`, `"https://lms.staging.teacheros.io.vn\n"`, `"https://lms.staging.teacheros.io.vn\r\n"`, `"https://lms.msmy.io.vn /foo"`, `"https://lms.staging.teacheros.io.vn/teacher"`, `"https://lms.staging.teacheros.io.vn/teacher/.."`, `"https://lms.staging.teacheros.io.vn/."`, `"https://lms.staging.teacheros.io.vn/%2e%2e"`, `"https://lms.staging.teacheros.io.vn?x=1"`, `"https://lms.staging.teacheros.io.vn#top"`, `"https://lms.staging.teacheros.io.vn?"`.
  3. Trong test render `ConfirmOpeningModal` (môi trường jsdom mặc định `http://localhost:3000`), assert `initialSrcDoc` chứa chuỗi literal `href="http://localhost:3000/student/classes"` và `>http://localhost:3000/student/classes</a>`, đồng thời KHÔNG chứa `href="/classes"` hay `>/classes</a>`.
  4. Thêm test render `ConfirmOpeningModal` với `previewOrigin="https://lms.msmy.io.vn"` và `previewOrigin="null"` để chứng minh component render đúng `https://lms.msmy.io.vn/student/classes` cho cả hai trường hợp (không tự tham chiếu helper).
- **Success criteria:** Test chạy và fail vì chưa export `resolveOpeningPreviewPortalUrl` và modal vẫn render `/classes`.
- **Verify:** `CI=1 pnpm --filter web test src/components/modals/confirm-opening-modal.test.tsx` exits non-zero (red phase).

### Task 1.2 — Write failing TDD tests for `classOpeningConfirmedEvents` URL validation
<!-- Updated: Red Team Session 1 - also reject trailing ?/#, backslash, .. segments, and non-student paths -->
- **Goal:** Khóa hành vi sinh URL `/student/classes` cho unified LMS `studentOrigin`, giữ test legacy, và từ chối origin chứa relative path/credentials/query/hash/whitespace/control chars/path traversal.
- **Target files and symbols:** `apps/server/src/lib/notifications/templates.test.ts` (`classOpeningConfirmedEvents`).
- **Steps:**
  1. Thêm test mới cho `classOpeningConfirmedEvents`:
     - Positive: `"https://lms.msmy.io.vn/student"` và `"https://lms.msmy.io.vn/student///"` → `htmlBody` chứa `href="https://lms.msmy.io.vn/student/classes"` và `>https://lms.msmy.io.vn/student/classes</a>`, `textBody` chứa `"https://lms.msmy.io.vn/student/classes"`.
     - Staging: `"https://lms.staging.teacheros.io.vn/student"` → `"https://lms.staging.teacheros.io.vn/student/classes"`.
     - Legacy: `"https://student.teacheros.example///"` → `"https://student.teacheros.example/classes"`.
     - Negative: `"/student"`, `"/"`, `"https://user:pass@lms.msmy.io.vn/student"`, `"https://lms.msmy.io.vn/student?foo=1"`, `"https://lms.msmy.io.vn/student?"`, `"https://lms.msmy.io.vn/student#top"`, `"https://lms.msmy.io.vn/student#"`, `"https://lms.msmy.io.vn/student\n"`, `"https://lms.msmy.io.vn/stu\ndent"`, `"https://lms.msmy.io.vn/stu dent"`, `"https://lms.msmy.io.vn/student\\@evil"`, `"https://lms.msmy.io.vn/student/../admin"`, `"https://lms.msmy.io.vn/student/."`, `"https://lms.msmy.io.vn/teacher/%2e%2e/student"`, `"https://lms.msmy.io.vn/teacher"` → bỏ CTA (`not.toContain("Mở cổng học viên")`, `not.toContain("Nếu nút không hoạt động")`, `not.toContain("/classes")`).
- **Success criteria:** Test chạy và fail vì `classOpeningConfirmedEvents` chưa chặn các trường hợp âm tính trên.
- **Verify:** `pnpm --filter server exec vitest run src/lib/notifications/templates.test.ts` exits non-zero (red phase).

### Task 1.3 — Implement `resolveOpeningPreviewPortalUrl` in `ConfirmOpeningModal`
<!-- Updated: Red Team Session 1 - check control chars on raw input before trim, enforce root-only clean origin, support optional previewOrigin prop -->
- **Goal:** `ConfirmOpeningModal` truyền URL `<origin>/student/classes` (hoặc fallback `https://lms.msmy.io.vn/student/classes`) vào `renderClassOpeningEmail`.
- **Target files and symbols:** `apps/web/src/components/modals/confirm-opening-modal.tsx` (`DEFAULT_OPENING_PREVIEW_PORTAL_URL`, `resolveOpeningPreviewPortalUrl`, `ConfirmOpeningModalProps`, `ConfirmOpeningModal`).
- **Steps:**
  1. Import `hasControlChars` từ `@teacher-os/api/email-html`.
  2. Export `DEFAULT_OPENING_PREVIEW_PORTAL_URL = "https://lms.msmy.io.vn/student/classes"`.
  3. Export `resolveOpeningPreviewPortalUrl(rawOrigin?: string): string`:
     - Lấy `raw = rawOrigin ?? (typeof window !== "undefined" ? window.location.origin : "")`.
     - Nếu `hasControlChars(raw)` → trả `DEFAULT_OPENING_PREVIEW_PORTAL_URL` (kiểm tra TRƯỚC `.trim()` để không nuốt `\n`/`\r`/`\t` ở đầu/cuối).
     - `const candidate = raw.trim();`
     - Nếu `!candidate || /\s/.test(candidate) || candidate.includes("\\") || candidate.includes("?") || candidate.includes("#") || /%2e/i.test(candidate) || candidate.split("/").some((seg) => seg === "." || seg === "..") || !/^https?:\/\//i.test(candidate)` → trả `DEFAULT_OPENING_PREVIEW_PORTAL_URL`.
     - Parse `new URL(candidate)`; chỉ chấp nhận khi `(parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0 && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && (parsed.pathname === "/" || parsed.pathname === "")` để trả `` `${parsed.origin}/student/classes` ``; ngược lại hoặc khi `catch` trả `DEFAULT_OPENING_PREVIEW_PORTAL_URL`.
  4. Thêm optional prop `previewOrigin?: string` vào `ConfirmOpeningModalProps` (chủ yếu phục vụ kiểm thử nhánh fallback/prod mà không phải ghi đè `window.location` trong jsdom).
  5. Trong `ConfirmOpeningModal`, gọi `const previewPortalUrl = resolveOpeningPreviewPortalUrl(previewOrigin);`, thay `portalUrl: "/classes"` bằng `portalUrl: previewPortalUrl`, và thêm `previewPortalUrl` vào dependency array của `useMemo`.
- **Success criteria:** `confirm-opening-modal.test.tsx` pass toàn bộ.
- **Verify:** `CI=1 pnpm --filter web test src/components/modals/confirm-opening-modal.test.tsx` exits 0.

### Task 1.4 — Implement `resolveClassOpeningPortalUrl` in server notification templates
<!-- Updated: Red Team Session 1 - check control chars before trim, reject ?, #, \, .., and restrict path to "" or "/student" -->
- **Goal:** `classOpeningConfirmedEvents` chỉ dựng `portalUrl` từ `studentOrigin` `http(s)://` tuyệt đối hợp lệ không credentials/query/hash/whitespace/control chars/path traversal.
- **Target files and symbols:** `apps/server/src/lib/notifications/templates.ts` (`resolveClassOpeningPortalUrl`, `classOpeningConfirmedEvents`).
- **Steps:**
  1. Import `hasControlChars` từ `@teacher-os/api/email-html`.
  2. Tạo helper nội bộ `resolveClassOpeningPortalUrl(studentOrigin?: string): string | undefined`:
     - `const raw = studentOrigin ?? "";`
     - Nếu `hasControlChars(raw)` trả `undefined` (kiểm tra TRƯỚC `.trim()`).
     - `const trimmed = raw.trim();`
     - Nếu `!trimmed || /\s/.test(trimmed) || trimmed.includes("\\") || trimmed.includes("?") || trimmed.includes("#") || /%2e/i.test(trimmed) || trimmed.split("/").some((seg) => seg === "." || seg === "..") || !/^https?:\/\//i.test(trimmed)` trả `undefined`.
     - Parse `new URL(trimmed)`; kiểm tra `(parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0 && !parsed.username && !parsed.password && !parsed.search && !parsed.hash`.
     - Chuẩn hóa `const normalizedPath = parsed.pathname.replace(/\/+$/, "");`. Chỉ chấp nhận `normalizedPath === "" || normalizedPath === "/student"`.
     - Trả `` `${parsed.origin}${normalizedPath}/classes` ``.
  3. Thay 5 dòng tạo `portalUrl` cũ trong `classOpeningConfirmedEvents` bằng `const portalUrl = resolveClassOpeningPortalUrl(input.studentOrigin);`.
- **Success criteria:** `templates.test.ts` và `confirm-opening.test.ts` pass toàn bộ.
- **Verify:** `pnpm --filter server exec vitest run src/lib/notifications/templates.test.ts src/confirm-opening.test.ts` exits 0.

### Task 1.5 — Full local quality gates & Visual POT verification
<!-- Updated: Red Team Session 1 - run full pnpm test & pnpm build, use concrete issue-numbered POT files, scroll sandboxed iframe via Playwright frameLocator, emulate dark colorScheme, check 320px overflow -->
- **Goal:** Đảm bảo lint, typecheck, toàn bộ `pnpm test`, `pnpm build`, và ảnh POT 3 viewport Light/Dark (cùng kiểm tra `320px` overflow) đều đạt.
- **Target files and symbols:** toàn workspace + `plans/reports/1066-*.png` (issue `#1066`).
- **Steps:**
  1. Chạy đầy đủ bộ gate chính: `pnpm exec biome check . && pnpm exec turbo run check-types --concurrency=2 && pnpm test && pnpm exec turbo run build --concurrency=2`.
  2. Chụp ảnh POT email HTML production bằng `classOpeningConfirmedEvents` với `studentOrigin: "https://lms.msmy.io.vn/student"` trên Playwright (`1440×900` light/dark với `colorScheme: "dark"`, `375×812` light).
  3. Khởi động tạm API (`E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 pnpm --filter e2e run boot:api`) + web (`VITE_SERVER_URL=http://localhost:8100 VITE_TEACHER_SIGNUP_ENABLED=true pnpm --filter web exec vite --port 8101 --strictPort`), đăng ký giáo viên + tạo lớp trên `http://localhost:8101/teacher`, mở modal `ConfirmOpeningModal`, cuộn bên trong iframe `sandbox=""` thông qua Playwright `frameLocator` xuống nút `Mở cổng học viên` + link backup `http://localhost:8101/student/classes`, chụp `1440×900` light/dark, `768×1024` light, `375×812` light, và kiểm tra `scrollWidth <= innerWidth` tại `320px`.
  4. Dọn sạch tiến trình tạm trên port `8100`/`8101` và đọc kiểm tra từng ảnh bằng `read_file`.
- **Success criteria:** Mọi command exit 0; ảnh email prod hiện `https://lms.msmy.io.vn/student/classes`; ảnh modal hiện `http://localhost:8101/student/classes` (không còn bare `href="/classes"` hay `>/classes</a>`); không tràn ngang 375px/320px.
- **Verify:** Toàn bộ lệnh kiểm tra exit 0 và `ss -ltnp | grep -E ':(8100|8101)\b'` trả rỗng sau khi dọn tiến trình.

## Verification

- `pnpm --filter @teacher-os/api test src/class-opening-email.test.ts` exits 0
- `CI=1 pnpm --filter web test src/components/modals/confirm-opening-modal.test.tsx` exits 0
- `pnpm --filter server exec vitest run src/lib/notifications/templates.test.ts src/confirm-opening.test.ts` exits 0
- `pnpm exec biome check . && pnpm exec turbo run check-types --concurrency=2 && pnpm test && pnpm exec turbo run build --concurrency=2` exits 0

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
