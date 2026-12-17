# QA Gate Report — PR 1: Tối ưu hiệu năng API Giai đoạn 1 (`api_ctx` + Smart Placement + Notifications)

- **Ngày kiểm định:** 2026-12-17
- **Người kiểm định:** Trang (Test Architect)
- **Worktree / Nhánh:** `/data/projects/teacher-os-perf-api-phase1` — nhánh `perf/api-phase-1-infra-auth-notifs`
- **Commit kiểm định:** `19d8d358` (`perf(infra,server,auth,web): add Smart Placement, Server-Timing, api_ctx HMAC cookie, and decouple notifications`, 17 files changed, +1910 / -81)
- **Chuẩn đối chiếu:** `/data/projects/teacher-os-perf-api-phase2/plans/261217-api-perf-phase1-2/phase2-tech-spec.md` (Phần 3, dòng 728–742: `AC-SEC-01` .. `AC-SEC-08`)

---

## Phán quyết Chính thức (Quality Gate Decision)

> **VERDICT: `FAIL` (BLOCK MERGE / BLOCK STAGING & PRODUCTION DEPLOY)**

Toàn bộ 7 bộ lệnh lint/typecheck/unit/integration test hiện có đều xanh, phần hạ tầng Smart Placement (`packages/infra/alchemy.run.ts`), session cache (`packages/auth/src/session-cache.ts`), batching `teacher-notifications`, và decoupling query key cơ bản tốt. Tuy nhiên, đối chiếu độc lập với 8 tiêu chí **hard gate** `AC-SEC-01` .. `AC-SEC-08` phát hiện **4 tiêu chí FAIL ở mức P0** (thiếu ràng buộc `exp`, so sánh `th` không constant-time, thiếu thu hồi `api_ctx` trên `/api/auth/revoke-other-sessions` / `/api/auth/reset-password/*` và lỗi phát/không xóa `api_ctx` trên `403`, thuộc tính `SameSite=None` thiếu `Secure` khi `secure: false` + thiếu guard `Cache-Control`), kèm **1 lỗi hồi quy chức năng P1** làm stale thẻ nhắc việc Dashboard (`remindersBaseQueryKey`) sau khi lưu điểm danh hoặc đối soát học phí, và các khoảng trống bằng chứng test ở `AC-SEC-05`, `AC-SEC-07`, `AC-SEC-08`.

---

## 1. Bảng Nghiệm thu Hard-Gate `AC-SEC-01` .. `AC-SEC-08`

| ID | Hạng mục | Kết quả | Tóm tắt bằng chứng & lỗ hổng chính |
| --- | --- | --- | --- |
| **AC-SEC-01** | Domain-Separated HMAC-SHA256 & Constant-Time Verify | **FAIL (P0)** | Domain separation `"teacher-os:api-ctx:v1"` (`api-ctx-cookie.ts:9,68-102`) và `crypto.subtle.verify` kèm guard độ dài 32 byte (`api-ctx-cookie.ts:218-228`) **ĐẠT**. **FAIL:** `api-ctx-cookie.ts:271-277` KHÔNG kiểm `Number.isInteger(record.exp)` và KHÔNG chặn trần trên `exp <= now + 300 + skew`. Thiếu unit test cho payload hợp lệ chữ ký nhưng sai `v`, sai JSON, non-integer `exp`, `exp` vượt trần. |
| **AC-SEC-02** | `session_token` Hash Binding (`th`) | **FAIL (P0)** | Ràng buộc `th` và chặn thiếu `session_token` hoạt động. **FAIL:** `api-ctx-cookie.ts:279` so sánh `record.th !== expectedTh` không constant-time (trong khi `apps/server/src/lib/safe-equal.ts` đã có sẵn `safeEqual`). Ngoài ra `computeSessionTokenHash` (`api-ctx-cookie.ts:147-160`) trả 24 ký tự hex (96-bit) thay vì SHA-256 base64url theo spec (P2); thiếu test đổi sang `session_token` hợp lệ khác (Test B) và xoay token qua `replaceSessionTokenCookie` (Test C). |
| **AC-SEC-03** | Staging `cookiePrefix` Isolation (#125) | **PASS** *(P2 note)* | `resolveApiCtxCookieNames` (`api-ctx-cookie.ts:108-118`) kế thừa đúng `BETTER_AUTH_COOKIE_PREFIX` + `__Secure-`; `readExactCookie` (`api-ctx-cookie.ts:124-145`) exact-name first-wins; `api-ctx-middleware.test.ts:606-688` chứng minh prod cookie đứng trước không che được `teacheros-staging`. Lưu ý P2: `index.ts:270-271` đặt `secure` theo `https:// || Boolean(COOKIE_DOMAIN)` hơi lệch điều kiện `__Secure-` của Better-Auth (`baseURL.startsWith("https://")`); nên thêm test explicit cho cookie giả trùng suffix `evil_teacheros-staging.api_ctx`. |
| **AC-SEC-04** | Thu hồi tức thời trên Auth Mutations & Auth Failures | **FAIL (P0)** | **FAIL ở 3 điểm:** (1) Thiếu `/api/auth/revoke-other-sessions` trong `AUTH_CLEAR_POST_PATHS` (`app.ts:315-323`); (2) Thiếu biến thể path `/api/auth/reset-password/*` (vd `GET /api/auth/reset-password/:token`) tại `app.ts:896-898`; (3) Trên `403` role/allowlist/unverified block: Teacher (`app.ts:518,567`) chỉ xóa khi `!hitPayload` nên **cache hit bị `403` không xóa cookie**; Student/Admin (`app.ts:674-681,847-865`) không xóa khi `403` và **nghiêm trọng hơn, trên cache miss bị `403`, `app.ts:857-865` cấp mới `Set-Cookie: api_ctx=...; Max-Age=300` ngay trên response `403`**. |
| **AC-SEC-05** | Bypass Endpoint Nhạy Cảm & Live In-RAM Checks | **CONCERNS (P1)** | Code bypass `/api/auth/*` (`app.ts:431,890`), `/api/mcp-tokens*` (`app.ts:325-329,441,449-462,580`), `/mcp` (`app.ts:957`) và live RAM checks (`teacherEmails`, `adminEmails`, `emailVerified`, role gates) **ĐẠT**. **Gap (P1):** thiếu test bắt buộc gọi `GET`/`POST /api/mcp-tokens` với `api_ctx` hợp lệ nhưng session đã bị xóa trong DB → phải trả `401` + xóa `api_ctx` (`api-ctx-middleware.test.ts:466-512` mới chỉ test session còn sống → `200`). |
| **AC-SEC-06** | Thuộc tính Cookie, Redaction & Anti-Edge-Caching | **FAIL (P0)** | `Server-Timing` sạch PII/secret (`app.ts:868-883`), không log secret/cookie; hiện không có route `/api/*` nào set `Cache-Control: public`. **FAIL ở 2 điểm:** (1) `api-ctx-cookie.ts:303-312` khi `config.secure === false` phát `SameSite=None` nhưng **thiếu `Secure`** (vi phạm hard-gate item 1 và bị Chromium chặn trên `http://localhost`, trái với Better-Auth ở `packages/auth/src/index.ts:876-880`); (2) `app.ts:857-865` không có guard chặn gắn `Set-Cookie: api_ctx` lên response `Cache-Control: public` và không gắn `Cache-Control: private, no-store` cho các `/api/*` JSON response chưa set `Cache-Control` khi phát `Set-Cookie: api_ctx`; thiếu test assert `Cache-Control` và spy `console.log`/`console.error`. |
| **AC-SEC-07** | DB Query Count = 0 khi Cache Hit | **CONCERNS (P1)** | Kiến trúc đạt 0 DB query auth/membership trên Teacher (`app.ts:527-537`), 0 Better-Auth session query trên Student (`app.ts:653-668`), và 0 DB query trên Admin `/api/admin/me` (dedup 2 lần gọi `getSessionUser` trong cùng request). **Gap (P1):** `api-ctx-middleware.test.ts` chỉ mock `getSessionUser` bằng map RAM và proxy `rawDb.select`, **chưa có test dùng real `createAuth` + instrumented `libsql` `client.execute` (`dbExecuteCount`)** và **chưa assert HTTP response body Request 1 === Request 2** trên cả 3 surface (Teacher `/api/kernel` hoặc `/api/dashboard/reminders`, Student `/api/student/me` hoặc `/api/student/orgs`, Admin `/api/admin/me`). |
| **AC-SEC-08** | Isolate Safety, Multi-Org & Cửa sổ TTL cứng 300s | **CONCERNS (P1)** | Không có biến global/module-level lưu session (`WeakMap<Headers, ApiRequestState>` ở `app.ts:599`; `derivedKeyCache` ở `api-ctx-cookie.ts:33` chỉ lưu `CryptoKey` theo `secret`); Student multi-org vẫn chạy live DB qua `createStudentGuard`. **Gap (P1):** (1) `app.ts:580-592` cho phép re-mint `api_ctx` với `exp = now + 300s` khi `hitPayload` hợp lệ nhưng thiếu `oid`/`mr` mà **không** re-verify `session` ở DB; (2) thiếu trần `exp` (xem `AC-SEC-01`); (3) thiếu test concurrent `Promise.all` (User A & User B) và test multi-org Student (`org-1` → `org-2` → `org-foreign` `403 STUDENT_ORG_MISMATCH`) trên cache hit. |

---

## 2. Danh sách Phát hiện Chi tiết (`P0` / `P1` / `P2`)

### P0 — Blocker (Bắt buộc sửa trước khi merge/deploy)

1. **[P0][AC-SEC-01] Thiếu kiểm tra `Number.isInteger(exp)` và trần trên `exp <= now + 300 + skew`**
   - **Vị trí:** `apps/server/src/lib/api-ctx-cookie.ts:271-277`
   - **Hiện trạng:** Chỉ kiểm `typeof record.exp !== "number" || !Number.isFinite(record.exp) || record.exp <= Math.floor(nowMs / 1000)`.
   - **Rủi ro:** Chấp nhận `exp` thập phân và không giới hạn trần TTL cứng 300s nếu cookie bị ký với `exp` xa trong tương lai (clock skew / bug phát hành).
   - **Khắc phục:** Bắt buộc `!Number.isInteger(record.exp) || record.exp <= nowSec || record.exp > nowSec + API_CTX_TTL_SECONDS + MAX_CLOCK_SKEW_SECONDS` (vd `skew = 5` giây), kèm unit test với token ký hợp lệ nhưng `v !== 1`, `exp` float, `exp > now + 300 + skew`, JSON lỗi, thiếu field.

2. **[P0][AC-SEC-02] So sánh `th` dùng `!==` không constant-time**
   - **Vị trí:** `apps/server/src/lib/api-ctx-cookie.ts:278-281`
   - **Hiện trạng:** `if (record.th !== expectedTh) { return null; }`.
   - **Rủi ro:** Vi phạm trực tiếp tiêu chí hard-gate `AC-SEC-02` (constant-time verify cho `th`) và quy tắc không dùng `===`/`!==` so sánh digest ở `AC-SEC-01`.
   - **Khắc phục:** Dùng `safeEqual(record.th, expectedTh)` từ `apps/server/src/lib/safe-equal.ts:9-14` (hoặc constant-time byte XOR sau khi kiểm độ dài).

3. **[P0][AC-SEC-04] Thiếu thu hồi `api_ctx` trên `/api/auth/revoke-other-sessions` và biến thể `/api/auth/reset-password/*`**
   - **Vị trí:** `apps/server/src/app.ts:315-323`, `apps/server/src/app.ts:894-898`
   - **Hiện trạng:** `AUTH_CLEAR_POST_PATHS` thiếu `"/api/auth/revoke-other-sessions"`; nhánh match không bắt `GET /api/auth/reset-password/:token` hoặc `POST /api/auth/reset-password/*` (đều là endpoint thật của Better-Auth trong `dist/api/routes/session.mjs:450` và `dist/api/routes/password.mjs:92`).
   - **Khắc phục:** Thêm `"/api/auth/revoke-other-sessions"` (và cân nhắc `"/api/auth/delete-user"`, `"/api/auth/change-email"`), đồng thời match `normalizedPath === "/api/auth/reset-password" || normalizedPath.startsWith("/api/auth/reset-password/")` cho cả `GET` và `POST`, kèm integration test xác nhận header `Set-Cookie` có `Max-Age=0` + `Secure` + `Domain`.

4. **[P0][AC-SEC-04] Lỗi xử lý `api_ctx` trên `403` role/allowlist/unverified block: không xóa khi cache hit và CẤP MỚI `api_ctx` trên `403` khi cache miss**
   - **Vị trí:** `apps/server/src/app.ts:517-525`, `apps/server/src/app.ts:566-574`, `apps/server/src/app.ts:674-681`, `apps/server/src/app.ts:839-866`
   - **Hiện trạng:**
     - Teacher (`app.ts:518,567`): điều kiện `rawApiCtx && !hitPayload` bỏ sót trường hợp **cache hit bị `403`** (vd vừa gỡ email khỏi `deps.teacherEmails` hoặc tài khoản `student`/`admin` gửi `api_ctx` hợp lệ vào teacher API) → không phát `Set-Cookie` xóa `api_ctx`.
     - Student/Admin (`app.ts:674-681` + `app.ts:847-865`): `wrappedGetSessionUser` gán `state.pendingApiCtxAction = "set"` **trước** khi guard role/allowlist/emailVerified chạy; sau đó khi route trả `403` (`ACCOUNT_NOT_ADMIN`, `ACCOUNT_TEACHER_ON_STUDENT_PORTAL`, `STUDENT_EMAIL_UNVERIFIED`), điều kiện `c.res.status !== 401 && c.res.status < 500` ở `app.ts:859` vẫn là `true` → **gắn `Set-Cookie: api_ctx=...; Max-Age=300` lên response `403` bị từ chối quyền**! Còn khi cache hit bị `403`, L848 chỉ kiểm `c.res.status === 401` nên không xóa `api_ctx`.
   - **Khắc phục:**
     - Không bao giờ gắn `pendingApiCtxAction === "set"` trên response `403` (chỉ gắn khi `c.res.status >= 200 && c.res.status < 400`, hoặc rõ ràng loại `401` & `403`).
     - Trên `checkTeacherBootstrapAccess` fail (`app.ts:517-525`), `!first` (`app.ts:566-574`), và các `403` auth/role/allowlist/unverified gate của `/api/student/*` & `/api/admin/*` (hoặc đặt cờ/check mã lỗi `ACCOUNT_*` / `STUDENT_EMAIL_UNVERIFIED` / `c.res.status === 403` tại auth middleware), luôn phát `serializeClearApiCtxCookie(apiCtxRuntime.config)` khi có `rawApiCtx` hoặc hủy `pendingApiCtxAction = "set"`.

5. **[P0][AC-SEC-06] `SameSite=None` thiếu `Secure` khi `config.secure === false` và thiếu guard `Cache-Control` khi gắn `Set-Cookie: api_ctx`**
   - **Vị trí:** `apps/server/src/lib/api-ctx-cookie.ts:303-312`, `apps/server/src/app.ts:857-866`
   - **Hiện trạng:**
     - `serializeApiCtxSetCookie` luôn ghi `SameSite=None` nhưng chỉ push `Secure` nếu `config.secure === true`. Khi chạy dev/E2E trên `http://localhost` (`secure: false`), header `Set-Cookie` chứa `SameSite=None` không có `Secure` — vi phạm trực tiếp `AC-SEC-06` mục 1 và bị trình duyệt hiện đại/Chromium từ chối lưu cookie (trái với Better-Auth ở `packages/auth/src/index.ts:876-880` vốn luôn bật `sameSite: "none", secure: true, httpOnly: true` và chỉ gating tiền tố tên `__Secure-` theo `https://`).
     - `app.ts:857-866` không kiểm tra `Cache-Control` trước khi append `Set-Cookie: ...api_ctx=...`: không chặn nếu route trả `Cache-Control: public`, và để nguyên các `/api/*` response (như `/api/teacher-notifications`, `/api/student/orgs`, `/api/admin/me`) không có header `Cache-Control` dù đang gắn `Set-Cookie: api_ctx`.
   - **Khắc phục:**
     - Tách rõ tiền tố tên `__Secure-` (theo `https://`) với thuộc tính `Secure` trên `Set-Cookie` (luôn phát `HttpOnly; SameSite=None; Secure; Path=/; Max-Age=...` đồng bộ với `packages/auth/src/index.ts:876-880`).
     - Tại `app.ts:857-866`: nếu `Cache-Control` hiện có chứa `public` → KHÔNG gắn `Set-Cookie: api_ctx`; nếu response có gắn `Set-Cookie: api_ctx` mà chưa có `Cache-Control` (hoặc chưa chứa `private`/`no-store`) → đặt `Cache-Control: private, no-store` (và giữ nguyên `Vary: Cookie` trên media routes).

---

### P1 — High (Nên sửa trong cùng PR trước khi merge)

6. **[P1][Functional Regression] Thay `["kernel"]` thành `exact: true` làm stale thẻ nhắc việc Dashboard (`remindersBaseQueryKey`) sau khi lưu điểm danh & đối soát học phí**
   - **Vị trí:** `apps/web/src/routes/_auth/attendance.tsx:282-285`, `apps/web/src/components/modals/invoice-payment-modal.tsx:95,292` (đối chiếu `apps/web/src/lib/query-client.ts:53`, `apps/web/src/lib/repos/dashboard-reminders.ts:10-14`, `apps/web/src/routes/_auth/dashboard.tsx:80-108`, `apps/web/src/routes/_auth/grading/$attemptId.tsx:496-507`)
   - **Hiện trạng:** `createKernelQueryClient()` đặt `staleTime: Number.POSITIVE_INFINITY`. Trước commit `19d8d358`, `invalidateQueries({ queryKey: ["kernel"] })` (prefix match) tự invalidate luôn `remindersBaseQueryKey = ["kernel", "dashboard", "reminders"]`. Khi chuyển sang `{ queryKey: ["kernel"], exact: true }`:
     - `attendance.tsx:282-285` chỉ thêm `attendanceBaseQueryKey`, **quên `remindersBaseQueryKey`**.
     - `invoice-payment-modal.tsx:95,292` cũng **quên `remindersBaseQueryKey`**.
     - Vì `DashboardRoute` không mount khi giáo viên đang ở `/attendance` hoặc `/debts`, lúc quay lại `/dashboard`, `prevKernelUpdatedAtRef` khởi tạo bằng `kernelUpdatedAt` mới → `useEffect` không refetch, còn `prefetchQuery` bỏ qua vì `staleTime: Infinity` → **thẻ "Ca dạy chưa điểm danh" và thẻ "Học phí" trên Dashboard hiển thị số liệu cũ cho tới khi reload trang** (so sánh `grading/$attemptId.tsx:504-507` đã phải invalidate tường minh `remindersBaseQueryKey`).
   - **Khắc phục:** Bổ sung `queryClient.invalidateQueries({ queryKey: remindersBaseQueryKey })` cùng `exact: true` tại `attendance.tsx:282-285` (và nhánh `invalidateKernel` tại L428-435) cũng như `invoice-payment-modal.tsx:95,292`.

7. **[P1][AC-SEC-08] Edge case tự gia hạn TTL 300s không re-verify DB khi `hitPayload` thiếu `oid`/`mr`**
   - **Vị trí:** `apps/server/src/app.ts:484-497`, `apps/server/src/app.ts:580-592`
   - **Hiện trạng:** Nếu một `api_ctx` hợp lệ nhưng không có `oid`/`mr` (vd từng bị mint từ nhánh `wrappedGetSessionUser` trên `/api/student/*` hoặc `/api/admin/*`) đi vào `bootstrapMiddleware`, `hitPayload` xác thực được `session` mà không gọi `deps.getSessionUser`, sau đó rơi xuống đọc `membership` và gọi `buildApiCtxSetCookie(..., getNowMs())` cấp `exp = now + 300s` mới **mà chưa re-verify session dưới DB**.
   - **Khắc phục:** Nếu `hitPayload` đã được dùng nhưng thiếu `oid`/`mr`, buộc gọi lại `deps.getSessionUser` trước khi mint `api_ctx` mới (hoặc giữ nguyên `exp` gốc từ `hitPayload.exp`, không kéo dài vượt quá `exp` ban đầu).

8. **[P1][AC-SEC-05 / AC-SEC-07 / AC-SEC-08] Thiếu các test chứng minh bắt buộc theo bảng Spec Phần 3**
   - **Vị trí:** `apps/server/src/api-ctx-middleware.test.ts`, `apps/server/src/lib/api-ctx-cookie.test.ts`
   - **Các kịch bản cần bổ sung:**
     - `AC-SEC-05`: `GET`/`POST /api/mcp-tokens` gửi kèm `api_ctx` hợp lệ nhưng session đã bị xóa trong DB → assert `401` + `Set-Cookie` xóa `api_ctx`.
     - `AC-SEC-07`: Integration test dùng **real `createAuth` + instrumented `libsql` `client.execute`** đếm chính xác `dbExecuteCount` và `authGetSessionCalls` giữa Request 1 (miss) và Request 2 (hit) trên cả 3 surface Teacher (`/api/kernel` hoặc `/api/dashboard/reminders`), Student (`/api/student/me` hoặc `/api/student/orgs`), Admin (`/api/admin/me`), đồng thời assert payload HTTP Request 1 và Request 2 **giống hệt nhau**.
     - `AC-SEC-08`: Test gửi đồng thời User A & User B qua `Promise.all` (chứng minh không leak chéo isolate) và test Student multi-org đổi `x-student-org-id` từ `org-1` → `org-2` → `org-foreign` (`403 STUDENT_ORG_MISMATCH`) khi `api_ctx` hit.
     - `AC-SEC-02`: Test B (giữ `api_ctx` của User A nhưng đổi `session_token` sang session hợp lệ của User B → miss, re-resolve đúng User B, cấp `api_ctx` mới) & Test C (xoay `session_token` làm `api_ctx` cũ không thể replay).
     - `AC-SEC-06`: Test spy `console.log`/`console.error` không chứa token/secret/PII và assert `Cache-Control` trên response chứa `Set-Cookie: ...api_ctx=...`.

---

### P2 — Low / Hardening

9. **[P2][AC-SEC-02] Định dạng `th` đang là 24 ký tự hex (96-bit) thay vì SHA-256 base64url (256-bit) theo spec**
   - **Vị trí:** `apps/server/src/lib/api-ctx-cookie.ts:147-160`, `247`
   - **Chi tiết:** `computeSessionTokenHash` trả `hex.slice(0, 24)` (96-bit). Dù 96-bit thực tế đủ an toàn cho binding phiên đơn, spec `AC-SEC-02` nêu `SHA-256 (base64url)` (43 ký tự, chỉ tăng 19 byte cookie nhưng full 256-bit và khớp tuyệt đối spec).

10. **[P2][AC-SEC-03] Điều kiện `secure` tại `apps/server/src/index.ts:270-271` hơi lệch Better-Auth & thiếu test suffix-collision**
    - **Vị trí:** `apps/server/src/index.ts:270-271`, `apps/server/src/lib/api-ctx-cookie.test.ts:68-85`
    - **Chi tiết:** Better-Auth gắn tiền tố tên `__Secure-` dựa trên `baseURL.startsWith("https://")` (`better-auth/dist/cookies/index.mjs:24`), trong khi `index.ts:271` dùng `env.BETTER_AUTH_URL.startsWith("https://") || Boolean(env.COOKIE_DOMAIN)`. Hiện staging/prod đều dùng `https://` nên trùng khớp, nhưng nếu ai cấu hình `http://` kèm `COOKIE_DOMAIN` sẽ lệch tên cookie. Nên gắn cờ tiền tố tên theo `env.BETTER_AUTH_URL.startsWith("https://")` và bổ sung test `evil_teacheros-staging.api_ctx=...; __Secure-teacheros-staging.api_ctx=...` vào `api-ctx-cookie.test.ts`.

11. **[P2][AC-SEC-04] Cân nhắc clear `api_ctx` thêm trên `/api/auth/delete-user`, `/api/auth/change-email` và khẳng định đầy đủ `Domain=` + `Secure` trong test clear**
    - **Vị trí:** `apps/server/src/app.ts:315-323`, `apps/server/src/api-ctx-middleware.test.ts:588-590`
    - **Chi tiết:** Bổ sung `delete-user` / `change-email` vào danh sách clear để đóng cửa sổ stale `em`/`uid`, và assert đầy đủ `; Secure; Domain=.msmy.io.vn` trong `api-ctx-middleware.test.ts:588-590`.

---

## 3. Audit Các Hạng Mục Ngoài `api_ctx` trong Commit `19d8d358`

- **`packages/infra/alchemy.run.ts:263`:** Thêm `placement: { mode: "smart" }` trên `Cloudflare.Worker("server", ...)`. Đã kiểm chứng `@alchemy.run/cloudflare` truyền trực tiếp `placement: props.placement` vào Cloudflare Worker metadata (`WorkerProvider.js:874`) và `Cloudflare.D1.Database("database", ...)` (L205–210) không bị chỉnh sửa. **PASS.**
- **`packages/auth/src/session-cache.ts:22-24` & `.test.ts`:** Tăng `SESSION_CACHE_TTL_MS` `15s → 60s`, `MAX_FALLBACK_AGE_MS` `90s → 180s`, cập nhật test vòng lặp consecutive fallbacks chính xác. **PASS.**
- **`apps/server/src/routes/teacher-notifications.ts:59-73`:** Đổi `Promise.all` 2 truy vấn sang `db.batch([...])` (1 round-trip D1), giữ nguyên predicate RBAC `teacherNotificationVisibilityWhere`. **PASS.**
- **`apps/web/src/lib/repos/teacher-notifications.ts:14-17` & `topbar.tsx:25,118-128`:** Tách query key sang `["teacher-notifications"]` (`staleTime: 30s`, `poll: 60s`), `queryClient.clear()` khi sign-out/401 vẫn dọn sạch cache; mở chuông chỉ refetch khi data cũ > `5_000ms`. **PASS.**
- **`apps/web/src/routes/_auth/attendance.tsx` & `invoice-payment-modal.tsx`:** Phát hiện hồi quy P1 thiếu invalidate `remindersBaseQueryKey` (xem mục P1 #6 ở trên).
- **`apps/web/src/lib/repos/invitations.ts:255-258`:** Chuyển sang `exact: true` ở nhánh `onError` (`404`/`409`/`CLASS_PAUSED`) — hợp lý, không ảnh hưởng thông báo. **PASS.**

---

## 4. Kết quả Tái Kiểm Chứng Tự Động (Chạy Tuần Tự)

Tất cả 7 lệnh chạy tuần tự trong `/data/projects/teacher-os-perf-api-phase1` ở commit `19d8d358`:

| # | Lệnh kiểm chứng | Trạng thái | Kết quả quan sát thực tế |
| --- | --- | --- | --- |
| 1 | `pnpm exec biome check .` | **PASS** (exit 0) | Checked 3049 files in 7s; 0 errors (177 warnings, 14 infos pre-existing; trên 17 file thay đổi: 0 errors, 4 warnings ở `attendance.test.tsx`, 2 infos ở `invoice-payment-modal.tsx`). |
| 2 | `pnpm exec turbo run check-types --concurrency=1` | **PASS** (exit 0) | `Tasks: 14 successful, 14 total` (14 cached, 0 errors). |
| 3 | `node --test scripts/topology-drift.test.mjs` | **PASS** (exit 0) | `16 passed, 0 failed` (235ms). |
| 4 | `pnpm --filter @teacher-os/auth test` | **PASS** (exit 0) | `Test Files: 15 passed (15)`, `Tests: 190 passed (190)` (21.80s). |
| 5 | `pnpm --filter @teacher-os/infra test` | **PASS** (exit 0) | `Test Files: 4 passed (4)`, `Tests: 60 passed (60)` (1.37s). |
| 6 | `pnpm --filter server exec vitest run src/lib/api-ctx-cookie.test.ts src/api-ctx-middleware.test.ts src/routes/teacher-notifications.test.ts src/cookie-prefix.test.ts src/auth-roundtrip.test.ts src/auth-role-roundtrip.test.ts src/role-gates.test.ts src/security.test.ts src/readiness.test.ts` | **PASS** (exit 0) | `Test Files: 9 passed (9)`, `Tests: 84 passed (84)` (21.01s). |
| 7 | `pnpm --filter web exec vitest run src/lib/repos/teacher-notifications.test.ts src/components/layout/topbar.test.tsx src/components/layout/app-shell.test.tsx src/routes/_auth/attendance.test.tsx src/lib/auth-client.test.ts src/routes/_auth/grading-nav.test.tsx` | **PASS** (exit 0) | `Test Files: 6 passed (6)`, `Tests: 74 passed (74)` (8.82s). |

**Chưa kiểm chứng trong phạm vi audit tĩnh/local này:**
- E2E trình duyệt thực tế & đo `Server-Timing` / Smart Placement p95 trên Cloudflare Staging Worker (chỉ kiểm chứng sau khi PR 1 khắc phục hết P0 và được deploy lên staging).
- Full server/web test suite ngoài danh sách 7 lệnh trọng yếu trên.

---

## 5. Điều kiện Mở Gate (`PASS` Criteria cho Vòng Re-Audit)

1. Khắc phục đủ **5 mục P0** (`#1`–`#5`) và khuyến nghị xử lý **3 mục P1** (`#6`–`#8`).
2. Bổ sung đầy đủ test case còn thiếu cho `AC-SEC-01`, `AC-SEC-02`, `AC-SEC-04`, `AC-SEC-05`, `AC-SEC-06`, `AC-SEC-07` (real `createAuth` + instrumented `libsql` `dbExecuteCount` + payload equality trên Teacher/Student/Admin), `AC-SEC-08` (concurrent `Promise.all` + multi-org Student).
3. Chạy lại toàn bộ 7 lệnh tuần tự xanh 100% và gửi lại Trang re-audit.
