---
phase: 1
title: "Phase 1: TDD Unit Tests & Readiness Barrier Implementation"
status: completed
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: TDD Unit Tests & Readiness Barrier Implementation

## Goal
Viết test TDD thuần Node (gồm test `node:vm` serialization) và cài đặt `evaluateAppScreenReadiness` + `waitForAppScreenReady` trong `scripts/design-compare/harness-lib.mjs`, nối vào vòng chụp `app` của `scripts/design-compare/capture.mjs`.

## Files to Create / Modify
- Modify: `scripts/design-compare.test.mjs`
- Modify: `scripts/design-compare/harness-lib.mjs`
- Modify: `scripts/design-compare/capture.mjs`

## Tasks & Steps

### Task 1.1 — Viết TDD unit tests thuần Node cho readiness & orchestration (Red phase)
- **Goal:** Tạo bộ kiểm thử thuần Node phủ kín `evaluateAppScreenReadiness` (cả serialization qua `node:vm`) và `waitForAppScreenReady` trước khi viết code cài đặt.
- **Target files and symbols:** `scripts/design-compare.test.mjs` (imports từ `harness-lib.mjs` + `node:vm`, test blocks mới cuối file).
- **Steps:**
  1. Import `vm` từ `"node:vm"` và destructure `evaluateAppScreenReadiness`, `waitForAppScreenReady` từ `lib` trong `scripts/design-compare.test.mjs`.
  2. Xây dựng helper tạo DOM giả lập thuần Node (`createMockDom`) hỗ trợ `querySelector`, `querySelectorAll`, `getAttribute`, `hasAttribute`, `closest`, `parentElement`, `children`, `innerText`, `textContent`, `tagName`, `getBoundingClientRect`, `getComputedStyle`.
  3. Viết các test cho `evaluateAppScreenReadiness`:
     - Serialization qua `vm.runInNewContext`: chạy `(${evaluateAppScreenReadiness.toString()})(authMode)` trong sandbox rỗng chỉ có `document`, `window`, `authMode` (không bind bất kỳ biến module nào).
     - Guard `no-body`: khi `document.body` là `null` -> `{ ready: false, reason: "no-body" }` (không ném `TypeError`).
     - Check 1: `#boot-status` tồn tại -> `{ ready: false, reason: "boot-status" }`.
     - Check 2: `[data-testid="workspace-loading-skeleton"]` hiển thị -> `{ ready: false, reason: "workspace-loading-skeleton" }`; khi ẩn (`hidden`, `display: none`, hoặc ancestor `opacity: 0`) -> bỏ qua.
     - Check 3 (blocking error views fail-fast):
       - `[role="alert"] h1` ngoài `[data-sonner-toaster]` khi `auth` là `"teacher" | "student"` và không có `<main>` -> `{ ready: false, reason: "fatal-alert", fatal: "..." }`; khi nằm trong `[data-sonner-toaster]` hoặc bên trong `<main>` đang hiển thị -> không chặn.
       - Các màn lỗi chặn đã biết của 3 portal (`AccountBlockedView` `h2` `"Đây là tài khoản học viên"`, `AttemptReviewError` `"Không tìm thấy bài làm"`/`"Không tải được kết quả"`, `StudentErrorView` `"Tài khoản chưa được liên kết"`/`"Không thể truy cập cổng học viên"`, `NotFoundPage` `h1` `"404"` kèm `"Trang không tồn tại"`, và `/pay/:token` `"Link thanh toán không tồn tại hoặc đã bị thu hồi."` trên `auth: null`) -> trả `{ ready: false, reason: "fatal-view", fatal: "..." }`.
     - Check 4: `svg.animate-spin` hiển thị -> `{ ready: false, reason: "spinner" }`; khi ẩn/ancestor `opacity: 0` hoặc `rect <= 1x1` -> bỏ qua.
     - Check 5: `teacher`/`student` thiếu `<main>` (`missing-main`), `<main>` rỗng (`empty-main`), `<main>` có text/child hợp lệ; `auth: null` (`/login` có `<section aria-label="Notifications alt+T" data-sonner-toaster>` và `<form hidden>` đứng trước `<form>` hiển thị -> chọn đúng landmark auth và trả `ready: true`; `/pay/:token` khi chưa có `h1`/`form` -> `missing-public-content`).
     - Check 6: `contentRoot` hoặc descendant có `aria-busy="true"` -> `aria-busy`; leaf element hiển thị có text khớp `/^Đang tải/i` -> `loading-placeholder`; bỏ qua `.sr-only` (1x1px), `<script>`/`<style>`/`<option>`, và non-leaf container.
  4. Viết các test cho `waitForAppScreenReady` với `mockPage`:
     - Validate tham số (`auth`, `origin`, `timeoutMs`, `settleTimeoutMs`, `pollMs`).
     - Chặn resolve sớm khi `networkidle` xong trước `boot-status -> spinner -> workspace-loading-skeleton -> ready`, xác nhận `fonts.ready`, `networkidle` (tối đa 1 lần trên cùng document), `rAF`, và re-check sau mount.
     - Khi re-check phát hiện spinner quay lại sau `networkidle` trên cùng document, tiếp tục poll tới `ready` và KHÔNG gọi lại `networkidle` lần 2.
     - Khi `remaining <= headroom` (`idleBudget <= 0`), tuyệt đối KHÔNG gọi `waitForLoadState("networkidle", { timeout: 0 })` (bỏ qua `networkidle` an toàn thay vì treo vô hạn trong Playwright).
     - Khi Phase 2 gặp transient navigation error (`Execution context was destroyed` ở `fonts.ready`, `double-rAF`, hoặc re-check), kiểm tra URL portal rồi reset cờ `networkIdleAttempted` để document mới vẫn được chạy `networkidle`.
     - Chịu lỗi/timeout từ `waitForLoadState("networkidle")` (màn polling 5s).
     - Fail-fast khi `page.isClosed()`, sai `origin` (cross-origin redirect), redirect ra ngoài allowlist portal (`/login?returnUrl=%2Fpay%2FSECRET_PAY_TOK`, `/login?returnUrl=%2Fverify-email%3Ftoken%3DSECRET_123`, `/student` khi `teacher`, `/teacher/dashboard` khi `auth: null`), hoặc `fatal` alert (kể cả chứa `\r\n`), đảm bảo message luôn chỉ 1 dòng và đã redact cả secret thường lẫn secret percent-encoded.
     - Fail ngay khi gặp lỗi không phải navigation (`TypeError`).
     - Timeout error 1 dòng chứa `auth`, `lastReason`, đã redact `/pay/...` và `?token=...`; xử lý `page.url()` lỗi định dạng an toàn.
- **Success criteria:** Tất cả test mới đã có trong `scripts/design-compare.test.mjs`, không dùng Chromium hay dependency ngoài.
- **Verify:** `pnpm test:design-compare` exits non-zero (fail do chưa export `evaluateAppScreenReadiness` / `waitForAppScreenReady` — xác nhận trạng thái Red của TDD).

### Task 1.2 — Cài đặt `evaluateAppScreenReadiness`, `waitForAppScreenReady` và mở rộng `redactLog` trong `harness-lib.mjs`
- **Goal:** Cài đặt hàng rào readiness và settle hai pha thuần khiết, serialize-safe, bảo vệ cross-origin/allowlist, chống `timeout: 0`, và che secret kể cả percent-encoded.
- **Target files and symbols:** `scripts/design-compare/harness-lib.mjs` (`redactLog`, export `evaluateAppScreenReadiness`, `waitForAppScreenReady`).
- **Steps:**
  1. Mở rộng `redactLog(s)` để che thêm token percent-encoded bên trong query `returnUrl` (`%3Ftoken%3D`, `%26token%3D`, `%2Fpay%2F`, `%2Fapi%2Fauth%2Freset-password%2F`), giữ tương thích 100% với các test hiện có.
  2. Export `evaluateAppScreenReadiness(authMode, env)` gần `waitForUrlMatch`: không tham chiếu biến/hằng/hàm module scope; dùng `const doc = env?.document ?? document; const win = env?.window ?? window;`. Đặt guard `if (!doc || !doc.body) return { ready: false, reason: "no-body" };` ngay đầu hàm.
  3. Cài đặt `isVisible(el)` duyệt ngược `parentElement` kiểm tra `[hidden]`, `display === "none"`, `visibility === "hidden" | "collapse"`, `Number.parseFloat(opacity) === 0`, và kiểm tra `typeof el.getBoundingClientRect === "function"` với `width > 1 && height > 1`.
  4. Cài đặt Check 1..6 đúng thứ tự:
     - Check 1: `#boot-status` -> `boot-status`.
     - Check 2: visible `[data-testid="workspace-loading-skeleton"]` -> `workspace-loading-skeleton`.
     - Check 3: tính `visibleMain`; khi `(authMode === "teacher" || authMode === "student") && !visibleMain`, kiểm tra `[role="alert"]` ngoài `[data-sonner-toaster]` có `h1` visible -> `fatal-alert`; đồng thời kiểm tra các màn lỗi chặn đã biết của 3 app (`"Đây là tài khoản học viên"`, `"Không tìm thấy bài làm"`, `"Không tải được kết quả"`, `"Không thể truy cập cổng học viên"`, `"Tài khoản chưa được liên kết"`, `h1 === "404"` kèm `"Trang không tồn tại"`, và trên `authMode === null` chuỗi `"Link thanh toán không tồn tại hoặc đã bị thu hồi."`) -> `fatal-view`.
     - Check 4: visible `svg.animate-spin` -> `spinner`.
     - Check 5: `teacher`/`student` cần `visibleMain` có text hoặc element con visible; `null` duyệt `doc.querySelectorAll("main, section[aria-label]")` bỏ qua `[data-sonner-toaster]`, tìm phần tử vừa `isVisible` vừa có `h1`/`form` visible -> `missing-main` / `empty-main` / `missing-public-content`.
     - Check 6: `contentRoot` hoặc descendant visible có `aria-busy="true"` -> `aria-busy`; leaf descendant visible có text khớp `/^Đang tải/i` (bỏ qua `SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION`, kiểm tra tag + `children.length === 0` + regex trước `isVisible`) -> `loading-placeholder`.
  5. Export `waitForAppScreenReady(page, { auth, origin, timeoutMs = 30_000, settleTimeoutMs = 4_000, pollMs = 100 } = {})`:
     - Validate chặt tham số (`auth` thuộc `"teacher" | "student" | null`, `origin` hợp lệ qua `normalizeStrictOrigin` nếu được truyền, `timeoutMs > 0`, `settleTimeoutMs >= 0`, `pollMs > 0`).
     - Kiểm tra `page.isClosed()` và `assertPortalUrlMatchesAuth(page.url(), auth, expectedOrigin)`: kiểm tra `parsed.origin === expectedOrigin` (khi có `origin`), `"teacher"` bắt buộc `/teacher` hoặc `/teacher/...`, `"student"` bắt buộc `/student` hoặc `/student/...`, `null` bắt buộc khớp allowlist root LMS (`/`, `/login`, `/forgot-password`, `/reset-password`, `/verify-email`, `/pay/<token>`). Bọc `new URL(...)` trong `try/catch` và luôn chuẩn hóa 1 dòng + `redactLog`.
     - Phase 1: poll `page.evaluate(evaluateAppScreenReadiness, auth)` tới khi `ready === true`, fail-fast trên `res.fatal` (sanitized single-line + redacted), retry transient nav error nếu `!page.isClosed()`.
     - Phase 2: chạy `document.fonts?.ready` có bound timeout (`fontsBudget >= 50`, hủy timer trong `finally`, nuốt late rejection); chạy `page.waitForLoadState("networkidle", { timeout: idleBudget })` chỉ khi `!networkIdleAttempted && settleTimeoutMs > 0 && idleBudget >= 50` (`headroom = Math.min(1_500, Math.floor(timeoutMs / 4))`, `idleBudget = Math.min(settleTimeoutMs, Math.max(0, remaining - headroom))`, đặt `networkIdleAttempted = true`); chạy double-`rAF` có timer dự phòng ~250ms; re-check `evaluateAppScreenReadiness` — nếu cùng document quay lại chưa ready thì quay về vòng poll (giữ `networkIdleAttempted = true`), còn nếu bắt được transient navigation error ở Phase 2 thì reset `networkIdleAttempted = false`, kiểm tra URL portal rồi quay về Phase 1.
     - Đảm bảo mọi `Error` ném ra đều chỉ có 1 dòng (`[\r\n\t]+` -> space, strip control chars) và đã đi qua `redactLog`.
- **Success criteria:** Toàn bộ test TDD trong `scripts/design-compare.test.mjs` pass 100%.
- **Verify:** `pnpm test:design-compare` exits `0` và in `fail 0`.

### Task 1.3 — Gắn `waitForAppScreenReady` vào `capture.mjs`
- **Goal:** Thay `settle(stepPage)` ở vòng chụp `app` của `capture.mjs` bằng `waitForAppScreenReady(stepPage, { auth: sc.auth, origin: LMS })` mà không làm thay đổi nhánh `design` hay `assertNonBlankPngFile`.
- **Target files and symbols:** `scripts/design-compare/capture.mjs` (import block lines 37-58, app loop line 849).
- **Steps:**
  1. Thêm `waitForAppScreenReady` vào danh sách import từ `"./harness-lib.mjs"` (đúng thứ tự chữ cái Biome).
  2. Thay `await settle(stepPage);` tại dòng 849 bằng `await waitForAppScreenReady(stepPage, { auth: sc.auth, origin: LMS });`.
  3. Giữ nguyên `await settle(page);` ở nhánh `design` (dòng 959) và giữ nguyên `assertNonBlankPngFile`.
- **Success criteria:** `capture.mjs` gọi `waitForAppScreenReady` với `auth` và `origin: LMS` cho mọi màn `app`, pass `biome check` và `check-types`.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test:design-compare` exits `0`.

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
