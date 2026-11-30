---
phase: 4
title: "Phase 4: Frontend-Prefetch-Skeleton-SWR"
status: pending
priority: P1
effort: "3h"
dependencies: [3]
---

# Phase 4: Frontend-Prefetch-Skeleton-SWR

## Goal
Xóa màn hình trắng khi chờ `GET /api/kernel`, loại bỏ waterfall API trên 7 route chính bằng non-blocking `loader` (không bắn API lúc hover, không double-fetch trên `/dashboard` hay `/materials`, và vẫn invalidate reminders khi mutate ở trang khác), và loại bỏ độ trễ 400–600ms sau mỗi 15 giây khi chuyển menu sidebar bằng SWR session an toàn.

## Files to Create / Modify
- Modify: `apps/web/src/lib/data-provider.tsx`
- Modify: `apps/web/src/lib/data-provider.test.tsx`
- Modify: `apps/web/src/components/layout/app-shell.tsx`
- Modify: `apps/web/src/components/layout/app-shell.test.tsx`
- Modify: `apps/web/src/lib/repos/dashboard-reminders.ts`
- Modify: `apps/web/src/routes/_auth/dashboard.tsx`
- Modify: `apps/web/src/routes/_auth/dashboard.test.tsx`
- Modify: `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- Modify: `apps/web/src/routes/_auth/attendance.tsx`
- Modify: `apps/web/src/routes/_auth/grading/index.tsx`
- Modify: `apps/web/src/routes/_auth/materials/index.tsx`
- Modify: `apps/web/src/routes/_auth/notifications/index.tsx`
- Modify: `apps/web/src/routes/_auth/leads/index.tsx`
- Modify: `apps/web/src/routes/_auth/courses/index.tsx`
- Modify: `packages/auth/src/session-cache.ts`
- Modify: `packages/auth/src/session-cache.test.ts`
- Modify: `apps/web/src/lib/role-block.ts` (hoặc tiny revalidation guard cho `QueryCache.onError`)
- Modify: `apps/web/src/lib/query-client.ts`
- Modify: `apps/web/src/routes/_auth/route.tsx`
- Modify: `apps/web/src/routes/_auth/route.test.ts`

## Tasks & Steps

### Task 4.1 — Skeleton tải workspace không leak nav tài chính (`DataProvider` + `AppShell`)
- **Goal**: Hiển thị khung skeleton trung tính ngay khi `AppShell` chờ `GET /api/kernel` thay vì trắng màn hình, giữ nguyên mặc định `null` của `DataProvider` cho unit test.
- **Target files and symbols**:
  - `apps/web/src/lib/data-provider.tsx`: `DataProvider({ children, loadingFallback = null })`
  - `apps/web/src/components/layout/app-shell.tsx`: `WorkspaceLoadingSkeleton`, `AppShell`
  - `apps/web/src/components/layout/app-shell.test.tsx`, `apps/web/src/lib/data-provider.test.tsx`
- **Steps**:
  1. Trong `DataProvider`, thêm prop optional `loadingFallback?: ReactNode = null`; tại nhánh `if (isPending || !snapshot)` trả `<>{loadingFallback}</>`.
  2. Trong `AppShell`, tạo `WorkspaceLoadingSkeleton` có `role="status"`, `aria-label="Đang tải không gian làm việc…"`, `data-testid="workspace-loading-skeleton"` hiển thị khung sidebar + topbar + skeleton nội dung bằng `animate-pulse motion-reduce:animate-none bg-muted`. KHÔNG render nhãn nav tài chính, KHÔNG dùng `role="navigation" name="Breadcrumb"`, `data-testid="sidebar-user-email"`, `data-testid="app-version"`, chữ `"Giảng dạy"`, hoặc nút `"Đăng xuất"`.
  3. Truyền `loadingFallback={<WorkspaceLoadingSkeleton collapsed={collapsed} />}` vào `<DataProvider>` trong `AppShell`.
  4. Bổ sung test trong `app-shell.test.tsx` và `data-provider.test.tsx`.
- **Success criteria**: Khi kernel đang pending, `AppShell` hiển thị skeleton (không trắng màn, không lộ mục tài chính), và chuyển sang shell thật khi kernel resolve.
- **Verify**: `pnpm --filter web test -- app-shell.test.tsx data-provider.test.tsx` exits 0.

### Task 4.2 — Non-blocking `loader` prefetch + sửa bẫy double-fetch trên `/dashboard` & `/materials` + giữ đồng bộ reminders
- **Goal**: Khi vào thẳng URL hoặc bấm menu, các API riêng của route chạy song song (0 `await`, bỏ qua `preload === true`, bảo vệ quyền tài chính cho `/leads` và `/courses` trên warm nav, và không bắn 2 lần `/api/dashboard/reminders?v=2` hay `/api/materials` khi có khoảng trắng đầu/cuối), đồng thời đảm bảo reminders luôn invalidate sau mọi mutation kể cả khi `DashboardRoute` đã unmount.
- **Target files and symbols**:
  - `apps/web/src/lib/repos/dashboard-reminders.ts`: `dashboardRemindersQueryOptions` dùng key ổn định `remindersBaseQueryKey`
  - `apps/web/src/lib/data-provider.tsx`: `getBus().refetch` invalidate `remindersBaseQueryKey`
  - `apps/web/src/routes/_auth/grading/$attemptId.tsx`: `invalidateQueries({ queryKey: remindersBaseQueryKey })` cùng `kernelQueryKey`
  - `apps/web/src/routes/_auth/dashboard.tsx`: `Route` `loader`, `DashboardRoute` (`prevKernelUpdatedAtRef`)
  - `apps/web/src/routes/_auth/attendance.tsx`, `grading/index.tsx`, `materials/index.tsx`, `notifications/index.tsx`, `leads/index.tsx`, `courses/index.tsx`: `loader` (+ `loaderDeps` khi dùng search)
  - `apps/web/src/routes/_auth/dashboard.test.tsx` (và test kiểm tra `loader` `preload: true` + `canAccessFinance: false` + cross-route invalidation)
- **Steps**:
  <!-- Updated: Red-Team Session 1 - invalidate remindersBaseQueryKey in DataProvider and grading/$attemptId so unmounted DashboardRoute never gets stuck stale; trim q and prefetch folders in materials loader; document leads/courses warm-nav finance guard -->
  1. Cập nhật `dashboardRemindersQueryOptions(baseUrl = getApiBaseUrl())` trong `apps/web/src/lib/repos/dashboard-reminders.ts` dùng key `remindersBaseQueryKey` (`["kernel", "dashboard", "reminders"]`).
  2. Trong `apps/web/src/lib/data-provider.tsx` (`getBus().refetch`, cạnh `attendanceBaseQueryKey`) và `apps/web/src/routes/_auth/grading/$attemptId.tsx` (cạnh `invalidateQueries({ queryKey: kernelQueryKey, exact: true })`), bổ sung `await queryClient.invalidateQueries({ queryKey: remindersBaseQueryKey });` để mọi mutation ngoài `/dashboard` đánh dấu `remindersBaseQueryKey` stale ngay cả khi `DashboardRoute` đang unmount! (Và kiểm tra lại tất cả caller của `kernelQueryKey` với `exact: true` — đã xác minh chỉ có `data-provider.tsx` và `grading/$attemptId.tsx` refetch/invalidate `kernelQueryKey`.)
  3. Trong `dashboard.tsx`:
     - Thêm `loader: ({ preload }) => { if (preload || typeof window === "undefined") return; void getAppQueryClient().prefetchQuery(dashboardRemindersQueryOptions(getApiBaseUrl())).catch(() => undefined); }`.
     - Trong `DashboardRoute`, gọi `useQuery(dashboardRemindersQueryOptions(baseUrl))` (bỏ `enabled: kernelUpdatedAt > 0`).
     - Giữ `prevKernelUpdatedAtRef = useRef(kernelUpdatedAt)`: khi `kernelUpdatedAt` chuyển từ `0 -> T1` chỉ gán ref (không bắn request thứ 2); khi `prevKernelUpdatedAtRef.current > 0 && kernelUpdatedAt !== prevKernelUpdatedAtRef.current` vẫn gọi `void refetchRemindersRef.current()` (giữ xanh `KernelRefreshProbe` test ở `dashboard.test.tsx:585-618`).
  4. Thêm non-blocking `loader` (`if (preload || typeof window === "undefined") return;`) cho:
     - `attendance.tsx`: `loaderDeps: ({ search }) => ({ date: search.date })`, prefetch cả `dailyAttendanceQuery(deps.date)` và `overdueAttendanceQuery(todayISOVietnam())`.
     - `grading/index.tsx`: prefetch `gradingQueueQueryOptions()`.
     - `materials/index.tsx`: `loaderDeps: ({ search }) => ({ q: search.q, folderId: search.folderId })`, prefetch **cả** `materialFoldersQueryKey` (`fetchMaterialFolders`) lẫn `materialListQueryKey(listParams)` với `q: deps.q?.trim()` khớp hệt `MaterialsRoute`.
     - `notifications/index.tsx`: `loaderDeps: ({ search }) => ({ q: search.q, event: search.event, status: search.status, page: search.page })`, prefetch `notificationLogsQueryOptions(queryParams)` khớp hệt `NotificationsRoute`.
     - `leads/index.tsx` (`loaderDeps: ({ search }) => ({ q: search.q, status: search.status, page: search.page })`) & `courses/index.tsx`: kiểm tra `const snapshot = queryClient.getQueryData<KernelSnapshot>(kernelQueryKey); if (snapshot?.viewer?.canAccessFinance !== true) return;` (prefetches trên warm nav khi đã xác nhận quyền tài chính; trên cold load chủ đích bỏ qua để fail-closed trước khi kernel trả về `viewer`).
  5. Viết/cập nhật test kiểm chứng: 0 double-fetch trên `dashboard`, `KernelRefreshProbe` và cross-route `invalidateQueries` vẫn làm reminders tải lại khi quay về `/dashboard`, `preload: true` không gọi fetch, `materials` `loader` trim `q` và prefetch cả folders, và `canAccessFinance !== true` trên `leads`/`courses` không gọi fetch.
- **Success criteria**: `/api/dashboard/reminders?v=2` chỉ gọi 1 lần khi mở `/dashboard`, tự làm mới sau mutation dù ở trang khác hay đang đứng trên `/dashboard`, và không có route nào bắn double-fetch.
- **Verify**: `pnpm --filter web test -- dashboard.test.tsx attendance.test.tsx grading/index.test.tsx leads/index.test.tsx` exits 0.

### Task 4.3 — Warm-navigation SWR session check trong `packages/auth` và `apps/web/src/routes/_auth/route.tsx`
- **Goal**: Điều hướng SPA giữa các trang `/teacher/*` sau > 15s (trong cửa sổ `MAX_FALLBACK_AGE_MS = 90s`) trả kết quả ngay 0ms và tự kiểm tra lại phiên nền; thu hồi phiên gọi `reauth()`, đổi role gọi chuyển cổng không `signOut()`, đổi user reload để xóa cache org cũ, và không gây race `markRoleBlocked`.
- **Target files and symbols**:
  - `packages/auth/src/session-cache.ts`: `GetCachedSessionOptions` (`staleWhileRevalidate?`, `onRevalidated?`), `externalClearEpoch`, `resetInternalCacheState()`, `getCachedSession`
  - `packages/auth/src/session-cache.test.ts`
  - `apps/web/src/lib/role-block.ts` & `apps/web/src/lib/query-client.ts`: `setSessionRevalidating`, guard tránh `markRoleBlocked` đua trước `onRevalidated`
  - `apps/web/src/routes/_auth/route.tsx`: `beforeLoad`
  - `apps/web/src/routes/_auth/route.test.ts`
- **Steps**:
  <!-- Updated: Red-Team Session 1 - separate externalClearEpoch from internal fail-closed cache reset; guard isTransientSessionError on resolved payload; check user.id mismatch; preserve role===undefined compatibility; guard preload call shape for route.test.ts:245; avoid markRoleBlocked race during SWR revalidation -->
  1. Trong `packages/auth/src/session-cache.ts`:
     - Giữ nguyên `SESSION_CACHE_TTL_MS` (15s), `MAX_FALLBACK_AGE_MS` (90s), nhánh fresh cache hit, và nhánh `allowStale`.
     - Tách `let externalClearEpoch = 0;` và `resetInternalCacheState()` (tăng `cacheEpoch`, hủy in-flight/cache nội bộ). `clearSessionCache()` (được gọi từ ngoài như `signOut`/`updateUser`/`resetPassword`) tăng `externalClearEpoch += 1` rồi gọi `resetInternalCacheState()`; còn các nhánh fail-closed bên trong `execute()` (`!isTransientSessionError(res?.error)`, `isDefinitiveClientThrownError`, hết retry) chỉ gọi `resetInternalCacheState()` (giữ nguyên `externalClearEpoch`)!
     - Khi `!force && staleWhileRevalidate && hasFreshAllowStale(currentNow)`:
       - Lưu `const snapshotSession = lastKnownSession as TResult` và `const swrExternalEpoch = externalClearEpoch`.
       - Lấy `const bgPromise = inFlightSessionPromise ?? getCachedSession({ force: true });`.
       - Gắn `void bgPromise.then((res) => { if (swrExternalEpoch !== externalClearEpoch) return; if (res?.data == null && isTransientSessionError(res?.error)) return; onRevalidated?.(res); }, (err) => { if (swrExternalEpoch !== externalClearEpoch) return; if (isDefinitiveClientThrownError(err)) onRevalidated?.(emptyFailClosed()); });`.
       - Trả về `snapshotSession` ngay lập tức (0ms).
  2. Trong `apps/web/src/lib/role-block.ts` và `apps/web/src/lib/query-client.ts`:
     - Thêm tracker đếm số SWR revalidation đang bay (`beginSessionRevalidation()` trả hàm `endSessionRevalidation()`). Nếu `QueryCache.onError` nhận `isStudentRoleRejected(error)` trong khi đang có SWR revalidation nền, trì hoãn hoặc bỏ qua `markRoleBlocked` (hoặc `onRevalidated` sẽ chạy ngay và redirect `window.location.assign("/student")`, chỉ `markRoleBlocked` nếu revalidation xong mà user vẫn là `teacher` — tức thực sự kẹt phiên).
  3. Trong `apps/web/src/routes/_auth/route.tsx`:
     - Khi `isPreload` là `true` HOẶC `queryClient.getQueryData(kernelQueryKey) === undefined`, giữ **chính xác** lời gọi cũ:
       `authClient.getCachedSession({ allowStale: isPreload })` (không truyền thêm key nào để giữ nguyên contract `route.test.ts:245`).
     - Chỉ khi `!isPreload && queryClient.getQueryData(kernelQueryKey) !== undefined` (warm nav có `lastKnownSession` tiềm năng):
       - Lưu `let prevUserId: string | undefined` từ session trả về (hoặc đọc trong closure sau khi `await` resolve ngay tức thì).
       - Gọi `endRevalidation` trong `onRevalidated`:
         - Bật `const endRevalidation = beginSessionRevalidation();` trước `getCachedSession` và đảm bảo gọi `endRevalidation()` khi `onRevalidated` chạy (hoặc nếu cache hit tươi 0-network — tốt nhất gọi `beginSessionRevalidation()` ngay trong một wrapper hoặc khi `!res?.data` check; nếu `getCachedSession` trả cache tươi <15s mà không gọi `onRevalidated`, không bật `beginSessionRevalidation()`! Cụ thể: `getCachedSession` có thể nhận `onBackgroundStart?: () => void` hoặc `onRevalidated` chỉ kích `beginSessionRevalidation` nếu truyền callback `onRevalidateStart` -> clean và không bao giờ kẹt `revalidatingCount > 0`!).
         - Trong `onRevalidated(fresh)`:
           1. `if (fresh?.error && isTransientSessionError(fresh.error)) return;`
           2. `if (!fresh?.data) { reauth(); return; }`
           3. `const freshRole = (fresh.data.user as { role?: string | null } | undefined)?.role;`
           4. `if (freshRole && resolveUserRole(freshRole) !== "teacher") { authClient.clearSessionCache?.(); markWrongRoleNotice(); if (typeof window !== "undefined") window.location.assign(roleHomePath(freshRole)); return; }`
           5. `const freshUserId = (fresh.data.user as { id?: string } | undefined)?.id;`
           6. `if (prevUserId && freshUserId && freshUserId !== prevUserId) { authClient.clearSessionCache?.(); queryClient.clear(); if (typeof window !== "undefined") window.location.reload(); }`
  4. Viết TDD tests trong `packages/auth/src/session-cache.test.ts` (gồm test thu hồi `{ data: null }`, test HTTP 401 thrown, test resolved 503 transient KHÔNG gọi `onRevalidated`, test `clearSessionCache()` bên ngoài bỏ qua `onRevalidated`, test quá 90s block lại) và `apps/web/src/routes/_auth/route.test.ts` (gồm warm nav SWR, revocation -> `reauth()`, student role -> redirect không `signOut()`, `role: undefined` -> KHÔNG loop redirect, đổi `user.id` -> reload, và `preload: true` vẫn gọi `{ allowStale: true }`).
- **Success criteria**:
  - Warm navigation trong [15s, 90s) hoàn tất 0ms; revocation (kể cả qua `resetInternalCacheState`) kích hoạt `reauth()`, transient 503 không kích hoạt `reauth()`, role-mismatch chuyển cổng không `signOut()`, `role: undefined` giữ nguyên không loop, cross-account reload xóa cache.
  - Cold load và `preload: true` giữ nguyên 100% hành vi cũ.
- **Verify**: `pnpm --filter @teacher-os/auth test` exits 0; `pnpm --filter web test -- route.test.ts login-return-url.test.tsx` exits 0.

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
