# Journal: Khắc phục race condition `settle()` vs `DataProvider` mount trong `capture.mjs` (#987)

- **Date:** 2026-11-30 18:20 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#987](https://github.com/vinh19410/teacher-os/issues/987)
- **Branch:** `vinh19410/fix-design-compare-settle-in-capture.mjs-races-d`
- **Plan:** `plans/261130-1730-987-fix-design-compare-settle-race/plan.md`
- **Component:** `scripts/design-compare`
- **Status:** Ready for Beta PR (`develop`)

## Bối cảnh & Nguyên nhân gốc

Khi chạy `node scripts/design-compare/capture.mjs --screens t-student-detail` trên máy chia sẻ nhiều worktree, cả 6 ảnh phía `app` thất bại với `Error: Ảnh chụp trắng/rỗng` (`nonDominant=0.000%` hoặc `0.014%-0.022%` — spinner `<Loader2 />`), trong khi ảnh debug chụp vài trăm ms sau trong khối `catch` đã hiển thị đủ UI.

Nguyên nhân được xác định qua mã nguồn:
- `capture.mjs` tạo mới cold `BrowserContext` cho từng tổ hợp `(viewport, theme)`, sau đó gọi `stepPage.goto(targetUrl, { waitUntil: "load" })` và `settle(stepPage)` vốn chỉ chờ `document.fonts.ready` + `waitForLoadState("networkidle", { timeout: 8_000 })` trong `try/catch` nuốt lỗi.
- Cả 3 portal (`apps/web`, `apps/student`, `apps/lms`) đều bật `autoCodeSplitting: true`, khởi đầu với `#boot-status`, tiếp nối bởi `beforeLoad` (`get-session`), lazy chunk route, `DataProvider` (`GET /api/kernel` dựng `WorkspaceLoadingSkeleton` không có `<main>`), và các query phụ (`aria-busy="true"` hoặc placeholder `"Đang tải…"`). Khoảng nghỉ CPU giữa các nhịp waterfall trên máy tải cao khiến `networkidle` trả về sớm trước khi UI thật mount xong.

## Thay đổi đã thực hiện

1. **`scripts/design-compare/harness-lib.mjs`:**
   - Mở rộng `redactLog` che thêm token percent-encoded trong `returnUrl` (`%3Ftoken%3D`, `%26token%3D`, `%2Fpay%2F`, `%2Fapi%2Fauth%2Freset-password%2F`) kèm guard `String(s ?? "")`.
   - Export `evaluateAppScreenReadiness(authMode, env)`: hàm thuần khiết serialize-safe (không closure ngoài scope module), có guard `!doc?.body`, kiểm tra ancestor-aware `isVisible` (gồm `opacity: 0`, `hidden`, `display: none`, `visibility`, `rect > 1x1` bỏ qua `.sr-only`), và kiểm tra tuần tự 6 tầng (`#boot-status`, `workspace-loading-skeleton`, `fatal-alert` ngoài `[data-sonner-toaster]` khi `!visibleMain` + `fatal-view` độc lập `visibleMain`, `svg.animate-spin`, landmark nội dung theo `auth` bỏ qua Sonner toaster, `aria-busy="true"` trên root/hậu duệ và leaf text `/^Đang tải/i`).
   - Export `waitForAppScreenReady(page, { auth, origin, timeoutMs = 30_000, settleTimeoutMs = 4_000, pollMs = 100 })`: validate tham số, neo `origin` + allowlist portal theo `auth`, poll Phase 1 tới khi mount xong, chạy Phase 2 (`document.fonts.ready` + tối đa 1 lượt `networkidle` mỗi document với guard `idleBudget >= 50` và `headroom` + double-`rAF` có fallback timer + final re-check), đồng bộ `handleWaitError` ở cả Phase 1 và Phase 2 (chỉ reset `networkIdleAttempted` khi gặp lỗi navigation nhất thời), và chuẩn hóa mọi lỗi thành 1 dòng đã redact.
2. **`scripts/design-compare/capture.mjs`:**
   - Thay `await settle(stepPage)` ở vòng lặp chụp `app` bằng `await waitForAppScreenReady(stepPage, { auth: sc.auth, origin: LMS })`. Giữ nguyên `settle(page)` của nhánh `design` và giữ nguyên `assertNonBlankPngFile`.
3. **`scripts/design-compare.test.mjs`:**
   - Bổ sung 6 khối unit test thuần Node (không cần Chromium trên CI), gồm kiểm tra serialization qua `node:vm` (`vm.runInNewContext`), đầy đủ Check 1–6, validation, guard `idleBudget < 50`, reset cờ khi transient nav error ở cả Phase 1 & Phase 2, cross-origin/allowlist fail-fast, và redact secret thường lẫn percent-encoded.

## Quyết định kỹ thuật & Đánh đổi

- **Cô lập hoàn toàn trong harness thay vì gắn `data-screen-ready` lên 3 app:** tránh chạm 15+ route/component và không đưa test hook vào bundle production; kiểm chứng được trên cả 36/36 màn hiện có mà không làm tăng blast radius.
- **Đặt `settleTimeoutMs = 4_000` (nhỏ hơn `POLL_INTERVAL_MS = 5_000` của `pay` và `t-invoice`) kèm `idleBudget >= 50`:** cho đủ thời gian tải `lazy(RevenueChart)` trên `t-tuition` và secondary queries trên `s-dashboard`, đồng thời tuyệt đối không truyền `timeout: 0` gây treo vô hạn vào Playwright.

## Kiểm chứng

- `node scripts/design-compare/capture.mjs --side app --force --screens t-student-detail`: pass 6/6 ảnh, 0 lỗi (chạy lại sau chỉnh sửa cuối cùng).
- Sweep live Chromium toàn bộ 36/36 màn (`t-student-detail` 6 + 13 màn rủi ro cao 78 + 22 màn còn lại 132 = 216 ảnh, 0 lỗi, `errors.log` không tồn tại).
- `pnpm exec biome check .`: pass (0 lỗi).
- `pnpm check-types`: pass (14/14 tasks).
- `pnpm test`: pass toàn bộ 15 workspace packages + 5 bộ test script gốc (trong đó `pnpm test:design-compare` 37/37 pass).
