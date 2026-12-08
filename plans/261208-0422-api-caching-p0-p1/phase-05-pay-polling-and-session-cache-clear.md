# Phase 5: `/pay/$token` Polling Fix & Logout/Reauth/Cross-Account Cache Hygiene

## Goal
Dứt điểm lỗi poll vô ích 15 phút trên `/pay/$token` (khi 404 hoặc `payable === false`) và lỗi giữ QR cũ sau khi thu hồi ở cả `apps/lms` và `apps/web`, cấu hình `QueryClient` mặc định cho `apps/lms`, bổ sung `MutationCache.onError` + xóa cache khi logout/`reauth()`/chuyển tài khoản ở `apps/web` và `apps/admin`.

## Target Files & Symbols
- `apps/lms/src/main.tsx`: `queryClient`
- `apps/lms/src/routes/pay.$token.tsx`: `PayTokenRoute`
- `apps/web/src/routes/pay.$token.tsx`: `PayTokenRoute`
- `apps/web/src/lib/reauth.ts`: `registerReauthCacheClearer`, `reauth`
- `apps/web/src/lib/query-client.ts`: `createKernelQueryClient`, `getAppQueryClient`, `resetAppQueryClientForTest`
- `apps/web/src/components/layout/app-shell.tsx`: logout handler (`useQueryClient`)
- `apps/web/src/routes/_auth/route.tsx`: `beforeLoad` cross-account/wrong-role/missing-session cache clear
- `apps/admin/src/lib/query-client.ts`: `createAdminQueryClient`, `reauth`
- `apps/admin/src/components/layout/admin-shell.tsx`: `handleSignOut`
- `apps/admin/src/routes/_auth/route.tsx`: `beforeLoad` cross-account/wrong-role/401/403 cache clear
- Tests: `apps/lms/src/routes/pay.$token.test.tsx` (mới), `apps/web/src/routes/pay.$token.test.tsx` (mới), `apps/web/src/lib/reauth.test.ts`, `apps/web/src/components/layout/app-shell.test.tsx`, `apps/web/src/lib/query-client.test.ts`, `apps/admin/src/lib/query-client.test.ts`, `apps/admin/src/components/layout/admin-shell.test.tsx`

## Tasks & Steps

### Task 5.1 — Migrate `/pay/$token` ở `apps/lms` và `apps/web` sang `useQuery` + cấu hình `apps/lms` `QueryClient`
- **Goal:** Dừng poll ngay khi 404 hoặc `payable === false`, giữ `staleTime: 0`, `gcTime: 0` (tránh giữ PII thanh toán công khai trong RAM `appQueryClient`), hiển thị màn hình thu hồi ngay cả khi 404 xảy ra sau lần 200 đầu tiên, hỗ trợ `visibilitychange` resume & `"Làm mới"` + đổi `$token`, không ném `HttpError` ở route public.
- **Target files:** `apps/lms/src/main.tsx`, `apps/lms/src/routes/pay.$token.tsx`, `apps/web/src/routes/pay.$token.tsx`, và 2 file test tương ứng.
- **Steps:**
  1. Viết `apps/lms/src/routes/pay.$token.test.tsx` và `apps/web/src/routes/pay.$token.test.tsx` (dùng fake timers): kiểm tra 404 ban đầu & 404 sau lần 200 đầu tiên dừng poll và ẩn QR ngay; `payable: false` dừng poll ngay; `payable: true` poll theo `POLL_INTERVAL_MS`; ẩn tab tạm dừng và hiện tab lại resume + `refetch()`; sau `POLL_CAP_MS` hiện `"Làm mới"` và bấm `"Làm mới"` bắn `GET` ngay; đổi `token` reset trạng thái cap.
  2. Chạy vitest xác nhận lỗi hiện tại fail trước khi sửa.
  3. Cập nhật `apps/lms/src/main.tsx` với `defaultOptions` rõ ràng (`staleTime: 60_000`, `gcTime: 5 * 60_000`, `refetchOnWindowFocus: false`, `refetchOnReconnect: false`, `retry: false`, `networkMode: "offlineFirst"`).
  4. Chuyển cả 2 file `pay.$token.tsx` sang `useQuery({ queryKey: ["public-pay", token], queryFn, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchInterval })`:
     - Trên `!res.ok`, ném plain `Error` (KHÔNG `HttpError` để không trigger `reauth()`).
     - Trong `refetchInterval: (query) => ...`, **bắt buộc kiểm tra `if (isHidden || query.state.status === "error" || Boolean(query.state.error)) return false;` TRƯỚC khi đọc `query.state.data?.payable`** (vì khi poll sau trả `404`, `query.state.data` vẫn giữ payload cũ).
     - Khi `token` đổi, reset `refreshedAt`, `pollExhausted = false`, `lastVisibleAt`.
     - Dùng `setTimeout` theo `Math.max(0, POLL_CAP_MS - (Date.now() - refreshedAt))` khi `view?.payable && !pollExhausted && !payQuery.isError` để bật `setPollExhausted(true)` kể cả khi tab bị ẩn không chạy tick 5s.
     - `visibilitychange`: cập nhật `isHidden`; khi `!document.hidden`, nếu `view?.payable && !pollExhausted && !payQuery.isError`, cập nhật `lastVisibleAt = Date.now()` và gọi `void payQuery.refetch()`.
     - Nút `"Làm mới"`: set `refreshedAt = Date.now()`, `pollExhausted = false`, và gọi `void payQuery.refetch()`.
     - Render: kiểm tra `if (payQuery.isError)` **trước** `if (!payQuery.data)` để chuyển ngay sang màn hình thu hồi khi poll sau gặp 404.
- **Success criteria:** Cả 2 bộ test `pay.$token.test.tsx` pass.
- **Verify:** `pnpm --filter lms exec vitest run src/routes/pay.\$token.test.tsx && pnpm --filter web exec vitest run src/routes/pay.\$token.test.tsx` exits 0.

### Task 5.2 — Clear `QueryClient` khi `reauth()`, đăng xuất, đổi tài khoản/thu hồi quyền & `MutationCache.onError` (`apps/web`, `apps/admin`)
- **Goal:** Xóa sạch RAM `QueryClient` đúng thời điểm (tránh unmount `DataProvider`/`signOutBtn` sớm trước khi `signOut()` settle và tránh gãy các test mock `@/lib/reauth`), đồng thời chặn rò rỉ cache chéo tài khoản và xử lý 401 từ `MutationCache`.
- **Target files:** `apps/web/src/lib/reauth.ts`, `apps/web/src/lib/query-client.ts`, `apps/web/src/components/layout/app-shell.tsx`, `apps/web/src/routes/_auth/route.tsx`, `apps/admin/src/lib/query-client.ts`, `apps/admin/src/components/layout/admin-shell.tsx`, `apps/admin/src/routes/_auth/route.tsx`, và các test tương ứng.
- **Steps:**
  1. Trong `apps/web/src/lib/reauth.ts`: giữ `registerReauthCacheClearer(fn: () => void): () => void` lưu vào `Set<() => void>` (cho cả `getAppQueryClient()` lẫn `createKernelQueryClient()`), và gọi toàn bộ registered clearers **ngay trước `window.location.assign(targetUrl)`** (sau `signOutPromise` settle/timeout) để không làm `<DataProvider>` unmount workspace hay bắn refetch 401 trong lúc đang chờ signOut. Export `resetReauthForTests()` dọn luôn `Set` clearers? Không, giữ registered clearers hoặc chỉ reset `started`/`epoch`, tránh test sau bị mất đăng ký singleton.
  2. Trong `apps/web/src/lib/query-client.ts`:
     - Dùng `import * as reauthModule from "@/lib/reauth"` và gọi `(reauthModule as { registerReauthCacheClearer?: (fn: () => void) => void }).registerReauthCacheClearer?.(() => client.clear())` trong `createKernelQueryClient()` (tương thích 100% với tất cả file test hiện đang mock `{ reauth }` mà không phải sửa mock ở 10+ file!).
     - Bổ sung `mutationCache: new MutationCache({ onError })` xử lý `HttpError(401) -> reauth()` và `isStudentRoleRejected(error) -> markRoleBlockedFromRead(error.reason)`.
  3. Trong `apps/web/src/components/layout/app-shell.tsx`: lấy `const queryClient = useQueryClient()`, và gọi `authClient.clearSessionCache?.(); queryClient.clear();` **bên trong `goToLogin()`** ngay trước `window.location.assign("/login")` (không gọi trước `signOut` để tránh unmount `DataProvider` khi `signOutBtn` đang xử lý).
  4. Trong `apps/web/src/routes/_auth/route.tsx`: track `lastWebUserId` (chỉ cập nhật khi `!isPreload` sau khi pass role check; reset về `null` khi `queryClient.clear()`, `resetAppQueryClientForTest()`, hoặc đổi user trong `onRevalidated`); gọi `queryClient.clear()` khi `!session?.data && !isPreload`, khi `wrongRole`, và khi `userId` hiện tại khác `lastWebUserId`.
  5. Trong `apps/admin/src/lib/query-client.ts`: thêm `MutationCache({ onError })` xử lý `401 -> reauth()`, và trong `reauth()` gọi `adminQueryClient.clear()` ngay trước `window.location.assign(targetUrl)`.
  6. Trong `apps/admin/src/components/layout/admin-shell.tsx`: giữ `if (error) { toast.error(...); return; }` và chỉ gọi `authClient.clearSessionCache?.(); adminQueryClient.clear();` ngay trước `window.location.assign("/login")` (không dùng `useQueryClient()`).
  7. Trong `apps/admin/src/routes/_auth/route.tsx`: track `lastAdminUserId` (reset về `null` bên trong `clearAdminGateCache()` và chỉ cập nhật sau khi pass `/api/admin/me`); gọi `adminQueryClient.clear()` ở `!session?.data && !isPreload`, `wrongRole`, lỗi `401`/`403` từ `/api/admin/me`, và khi `sessionUserId !== lastAdminUserId`.
  8. Cập nhật test trong `reauth.test.ts`, `app-shell.test.tsx` (thêm `clearSessionCache: vi.fn()` vào mock `authClient`), `web/src/lib/query-client.test.ts`, `admin/src/lib/query-client.test.ts`, `admin-shell.test.tsx`.
- **Success criteria:** `reauth()`, logout, đổi tài khoản và lỗi 401 trên mutation dọn sạch cache và trigger reauth ở cả 2 app; `app-shell.test.tsx`, `admin-shell.test.tsx`, `route.test.ts` đều pass 100%.
- **Verify:** `pnpm --filter lms exec vitest run src/routes/pay.\$token.test.tsx && pnpm --filter web exec vitest run src/routes/pay.\$token.test.tsx src/lib/reauth.test.ts src/components/layout/app-shell.test.tsx src/lib/query-client.test.ts src/routes/_auth/route.test.ts && pnpm --filter admin exec vitest run src/lib/query-client.test.ts src/components/layout/admin-shell.test.tsx src/routes/_auth/route.test.ts` exits 0.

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
