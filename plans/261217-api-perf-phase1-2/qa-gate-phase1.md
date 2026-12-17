# QA Gate Report — PR 1: Tối ưu hiệu năng API Giai đoạn 1 (`api_ctx` + Smart Placement + Notifications)

- **Ngày kiểm định:** 2026-12-17 (Vòng 1: `FAIL` trên `19d8d358` → Vòng 2 Re-audit: **`PASS`** trên `6a6f89ee`)
- **Người kiểm định:** Trang (Test Architect)
- **Worktree / Nhánh:** `/data/projects/teacher-os-perf-api-phase1` — nhánh `perf/api-phase-1-infra-auth-notifs`
- **Commit kiểm định mới nhất:** `6a6f89ee` (`fix(server,web): address Phase 1 QA gate findings (AC-SEC-01..08 & reminders invalidation)`, 10 files changed, +1305 / -52)
- **Tổng hợp diff `origin/develop..HEAD`:** 20 files changed (+3321 / -87), gồm `19d8d358`, `9c05c3c7`, `6a6f89ee`
- **Chuẩn đối chiếu:** `/data/projects/teacher-os-perf-api-phase2/plans/261217-api-perf-phase1-2/phase2-tech-spec.md` (Phần 3, dòng 728–742: `AC-SEC-01` .. `AC-SEC-08`)

---

## Phán quyết Chính thức (Quality Gate Decision — Re-Audit Vòng 2)

> **VERDICT: `PASS` (APPROVED FOR MERGE & STAGING DEPLOY)**
>
> - **Hard-Gate `AC-SEC-01` .. `AC-SEC-08`:** **8/8 PASS**
> - **Phát hiện còn mở:** **0 P0 · 0 P1 · 0 P2** (đã đóng toàn bộ **11/11** phát hiện từ Vòng 1)
> - **Kiểm chứng tự động:** **7/7 lệnh PASS** (chạy tuần tự)

---

## 1. Bảng Nghiệm thu Hard-Gate `AC-SEC-01` .. `AC-SEC-08` (Cập nhật sau `6a6f89ee`)

| ID | Hạng mục | Vòng 1 (`19d8d358`) | Vòng 2 (`6a6f89ee`) | Bằng chứng xác nhận trực tiếp |
| --- | --- | --- | --- | --- |
| **AC-SEC-01** | Domain-Separated HMAC-SHA256 & Constant-Time Verify | FAIL (P0) | **PASS** | Domain separation `"teacher-os:api-ctx:v1"` (`api-ctx-cookie.ts:11,70-104`); `crypto.subtle.verify` với guard 32 byte (`api-ctx-cookie.ts:215-228`); kiểm tra đầy đủ `v === 1`, `Number.isInteger(record.exp)`, `exp > nowSec`, và trần `exp <= nowSec + 300 + 5` (`MAX_CLOCK_SKEW_SECONDS = 5`, `api-ctx-cookie.ts:8-9,268-276`). Unit test đầy đủ cho `v: 2`, `exp` float, `exp > now + 305`, biên `now + 305`, JSON lỗi, thiếu `uid`, role lạ (`api-ctx-cookie.test.ts:325-429`). |
| **AC-SEC-02** | `session_token` Hash Binding (`th`) | FAIL (P0) | **PASS** | `computeSessionTokenHash` trả full SHA-256 base64url 43 ký tự (`api-ctx-cookie.ts:149-157,244`); đối chiếu constant-time qua `safeEqual(record.th, expectedTh)` (`api-ctx-cookie.ts:6,277-280`, dùng `timingSafeEqual` + length guard UTF-8 tại `safe-equal.ts:9-14`). Đủ 3 kịch bản test: Test A thiếu `session_token` → `401` + clear (`api-ctx-middleware.test.ts:265-281`), Test B swap sang `session_token` hợp lệ của user khác → miss & re-resolve đúng user B (`:703-818`), Test C xoay `session_token` → `api_ctx` cũ không replay được (`:819-836`). |
| **AC-SEC-03** | Staging `cookiePrefix` Isolation (#125) | PASS *(P2)* | **PASS** | `apps/server/src/index.ts:270` gắn `secure: env.BETTER_AUTH_URL.startsWith("https://")` khớp 1:1 Better-Auth (`cookies/index.mjs:24`). `resolveApiCtxCookieNames` & `readExactCookie` exact-name first-wins (`api-ctx-cookie.ts:110-147`). Đã có unit test suffix-collision (`evil_teacheros-staging.api_ctx`, `evil_better-auth.api_ctx` tại `api-ctx-cookie.test.ts:128-145`) và integration test prod cookie đứng trước staging cookie (`api-ctx-middleware.test.ts:619-701`). |
| **AC-SEC-04** | Thu hồi tức thời trên Auth Mutations & Auth Failures | FAIL (P0) | **PASS** | `AUTH_CLEAR_POST_PATHS` phủ đủ `sign-out`, `reset-password`, `change-password`, `update-user`, `verify-email`, `revoke-session`, `revoke-sessions`, `revoke-other-sessions`, `delete-user`, `change-email` (`app.ts:315-329`), kèm `isResetPasswordPath` cho `GET`/`POST /api/auth/reset-password` và `/api/auth/reset-password/*` (`app.ts:955-961`) + `get-session` `401`/`null` (`:962-979`). Trên `/api/*`: không bao giờ mint `api_ctx` khi `status >= 400` (`app.ts:917-924`); clear `api_ctx` trên cả hit & miss cho Teacher `403` (`app.ts:561,610`) và JSON auth-gate `403` (`ACCOUNT_*`, `ADMIN_*`, `STUDENT_EMAIL_UNVERIFIED` tại `app.ts:334-341,887-916`); không xóa nhầm trên business `403` (`FORBIDDEN`, `STUDENT_ORG_MISMATCH`). Verified tại `api-ctx-middleware.test.ts:522-617,838-990`. |
| **AC-SEC-05** | Bypass Endpoint Nhạy Cảm & Live In-RAM Checks | CONCERNS (P1) | **PASS** | Bypass `/api/auth/*`, `/api/mcp-tokens*`, `/mcp` (`app.ts:361-365,477,485-498,623,948,1022`). Live RAM checks cho `teacherEmails`, `adminEmails`, `emailVerified`, role isolation trên cache hit. Đã bổ sung test `GET` & `POST /api/mcp-tokens` với `api_ctx` hợp lệ nhưng session đã xóa trong DB (cả mock harness `:992-1035` lẫn real `createAuth` + `libsql` xóa dòng `schema.session` `:1586-1612`) → đều trả `401` + `Max-Age=0`. |
| **AC-SEC-06** | Thuộc tính Cookie, Redaction & Anti-Edge-Caching | FAIL (P0) | **PASS** | `serializeApiCtxSetCookie` (`api-ctx-cookie.ts:295-314`) luôn đặt `HttpOnly; SameSite=None; Secure; Path=/; Max-Age=...` (và `Domain` khi có `COOKIE_DOMAIN`), chỉ gating tiền tố tên `__Secure-` theo `config.secure`. `attachApiCtxSetCookieWithCacheGuard` (`app.ts:343-359,916,923`) & nhánh `/api/auth/*` (`app.ts:983-997`) bỏ qua gắn `Set-Cookie: api_ctx` nếu có `Cache-Control: public`, và tự đặt `Cache-Control: private, no-store` nếu response chưa có `private`/`no-store` (giữ nguyên `Vary: Cookie` trên media routes). Verified spy `console.log`/`console.error` + `Server-Timing` không rò secret/token/PII và test `public` vs `private, no-store` (`api-ctx-middleware.test.ts:1037-1110`). |
| **AC-SEC-07** | DB Query Count = 0 khi Cache Hit | CONCERNS (P1) | **PASS** | Integration test end-to-end với **real `createAuth` + instrumented `libsql` (`client.execute` & `client.batch`)** (`api-ctx-middleware.test.ts:1351-1585`) chứng minh trên cả 3 surface: Teacher (`/api/dashboard/reminders`: `authGetSessionCalls=0`, 0 SQL chạm `session`/`user`/`membership`, payload `req2 === req1`), Student (`/api/student/orgs`: `authGetSessionCalls=0`, 0 SQL chạm `session`/`user`, payload `req2 === req1`), Admin (`/api/admin/me`: `authGetSessionCalls=0`, **`dbExecuteCount === 0`**, payload `req2 === req1`). |
| **AC-SEC-08** | Isolate Safety, Multi-Org & Cửa sổ TTL cứng 300s | CONCERNS (P1) | **PASS** | Không có session state global/module-level (`WeakMap<Headers, ApiRequestState>` ở `app.ts:642`; `derivedKeyCache` chỉ giữ `CryptoKey` theo `secret`). `bootstrapMiddleware` (`app.ts:520-537`) chỉ nhận `verified` khi `(oid && mr) || ur === "student" || ur === "admin"`, nên `api_ctx` teacher thiếu `oid`/`mr` buộc re-verify DB trước khi mint (`api-ctx-middleware.test.ts:1230-1246`). Test 20 request đồng thời `Promise.all` trộn hit/miss giữa User A & User B không cross-contamination (`:1248-1293`) và Student multi-org chuyển `x-student-org-id` `org-conc-a` → `org-conc-b` → `org-foreign` (`403 STUDENT_ORG_MISMATCH`) trên cache hit (`:1295-1348`). |

---

## 2. Trạng thái Khắc phục 11 Phát hiện Vòng 1 (`#1` .. `#11`)

| # | Mức độ | Tiêu chí | Vị trí vá (`6a6f89ee`) | Trạng thái |
| --- | --- | --- | --- | --- |
| 1 | P0 | AC-SEC-01 | `apps/server/src/lib/api-ctx-cookie.ts:8-9,268-276`, `api-ctx-cookie.test.ts:325-429` | **CLOSED** — Kiểm `Number.isInteger(exp)` & trần `nowSec + 300 + 5` + đủ unit test biên/lỗi. |
| 2 | P0 | AC-SEC-02 | `apps/server/src/lib/api-ctx-cookie.ts:6,277-280` | **CLOSED** — Chuyển sang `safeEqual(record.th, expectedTh)`. |
| 3 | P0 | AC-SEC-04 | `apps/server/src/app.ts:326,955-961`, `api-ctx-middleware.test.ts:567-604` | **CLOSED** — Đã clear trên `revoke-other-sessions` và `GET`/`POST /api/auth/reset-password/*`. |
| 4 | P0 | AC-SEC-04 | `apps/server/src/app.ts:334-341,561,610,882-925`, `api-ctx-middleware.test.ts:838-990` | **CLOSED** — Chặn mint khi `status >= 400`, clear auth-gate `403` (hit & miss), giữ nguyên `api_ctx` trên business `403`. |
| 5 | P0 | AC-SEC-06 | `apps/server/src/lib/api-ctx-cookie.ts:302-313`, `apps/server/src/app.ts:331-359,916,923,983-997` | **CLOSED** — Luôn phát `SameSite=None; Secure`; thêm `Cache-Control` guard (`public` bypass & `private, no-store`). |
| 6 | P1 | Functional | `apps/web/src/routes/_auth/attendance.tsx:33,286,436-438`, `apps/web/src/components/modals/invoice-payment-modal.tsx:9,97,295` | **CLOSED** — Invalidate tường minh `remindersBaseQueryKey` kèm test tại `attendance.test.tsx`, `invoice-payment-modal.test.tsx`, `tuition/$invoiceId.test.tsx`. |
| 7 | P1 | AC-SEC-08 | `apps/server/src/app.ts:521-536`, `api-ctx-middleware.test.ts:1230-1246` | **CLOSED** — Teacher `api_ctx` thiếu `oid`/`mr` rơi về `deps.getSessionUser` re-verify DB. |
| 8 | P1 | AC-SEC-02/05/06/07/08 | `apps/server/src/api-ctx-middleware.test.ts:703-1613` | **CLOSED** — Đủ bộ integration test real `createAuth` + instrumented `libsql`, `mcp-tokens` revoked session, log redaction spy, `Promise.all` concurrency, multi-org Student. |
| 9 | P2 | AC-SEC-02 | `apps/server/src/lib/api-ctx-cookie.ts:149-157,244`, `api-ctx-cookie.test.ts:148-151` | **CLOSED** — Đổi `th` sang full SHA-256 base64url 43 ký tự. |
| 10 | P2 | AC-SEC-03 | `apps/server/src/index.ts:270`, `api-ctx-cookie.test.ts:128-145` | **CLOSED** — Gắn `secure: env.BETTER_AUTH_URL.startsWith("https://")` và thêm test suffix-collision. |
| 11 | P2 | AC-SEC-04 | `apps/server/src/app.ts:327-328`, `api-ctx-middleware.test.ts:579-580,601-603` | **CLOSED** — Thêm `delete-user`, `change-email` và assert exact `Secure; Domain=.msmy.io.vn`. |

---

## 3. Kiểm tra Tổng hợp Diff `origin/develop..HEAD` (Ngoài `api_ctx`)

- **`packages/infra/alchemy.run.ts:263`:** Chỉ thêm `placement: { mode: "smart" }` trên `Cloudflare.Worker("server", ...)`, không chạm `Cloudflare.D1.Database("database", ...)`. **PASS.**
- **`packages/auth/src/session-cache.ts:22-24` & `.test.ts`:** `SESSION_CACHE_TTL_MS = 60_000`, `MAX_FALLBACK_AGE_MS = 180_000`. **PASS.**
- **`apps/server/src/routes/teacher-notifications.ts:59-73`:** `db.batch([...])` giữ nguyên predicate RBAC. **PASS.**
- **`apps/web/src/lib/repos/teacher-notifications.ts:14-17` & `topbar.tsx:25,93-106,118-128`:** Tách query key `["teacher-notifications"]` (`staleTime: 30s`, `poll: 60s`), mở chuông refetch khi data cũ > `5_000ms`. **PASS.**
- **`apps/web/src/routes/_auth/attendance.tsx`, `invoice-payment-modal.tsx`, `invitations.ts`:** Invalidate `["kernel"]` (`exact: true`) + `remindersBaseQueryKey` đúng chỗ, không kích hoạt refetch thừa `["teacher-notifications"]`. **PASS.**

---

## 4. Kết quả Tái Kiểm Chứng Tự Động Vòng 2 (Chạy Tuần Tự trên `6a6f89ee`)

| # | Lệnh kiểm chứng | Trạng thái | Kết quả quan sát thực tế |
| --- | --- | --- | --- |
| 1 | `pnpm exec biome check .` | **PASS** (exit 0) | Checked 3049 files in 7s; 0 errors (177 warnings, 14 infos pre-existing; trên 19 file code thay đổi `origin/develop..HEAD`: 0 errors, 4 warnings pre-existing ở `attendance.test.tsx`, 2 infos ở `invoice-payment-modal.tsx`). |
| 2 | `pnpm exec turbo run check-types --concurrency=1` | **PASS** (exit 0) | `Tasks: 14 successful, 14 total` (0 errors). |
| 3 | `node --test scripts/topology-drift.test.mjs` | **PASS** (exit 0) | `16 passed, 0 failed` (233.6ms). |
| 4 | `pnpm --filter @teacher-os/auth test` | **PASS** (exit 0) | `Test Files: 15 passed (15)`, `Tests: 190 passed (190)` (21.98s). |
| 5 | `pnpm --filter @teacher-os/infra test` | **PASS** (exit 0) | `Test Files: 4 passed (4)`, `Tests: 60 passed (60)` (1.01s). |
| 6 | `pnpm --filter server exec vitest run src/lib/api-ctx-cookie.test.ts src/api-ctx-middleware.test.ts src/routes/teacher-notifications.test.ts src/cookie-prefix.test.ts src/auth-roundtrip.test.ts src/auth-role-roundtrip.test.ts src/role-gates.test.ts src/security.test.ts src/readiness.test.ts` | **PASS** (exit 0) | `Test Files: 9 passed (9)`, `Tests: 92 passed (92)` (18.97s; tăng +8 security/integration tests mới từ `6a6f89ee`). |
| 7 | `pnpm --filter web exec vitest run src/lib/repos/teacher-notifications.test.ts src/components/layout/topbar.test.tsx src/components/layout/app-shell.test.tsx src/routes/_auth/attendance.test.tsx src/components/modals/invoice-payment-modal.test.tsx 'src/routes/_auth/tuition/$invoiceId.test.tsx' src/lib/auth-client.test.ts src/routes/_auth/grading-nav.test.tsx` | **PASS** (exit 0) | `Test Files: 8 passed (8)`, `Tests: 95 passed (95)` (7.28s). |

**Chưa kiểm chứng trong phạm vi audit tĩnh/local này:**
- Runtime Cloudflare Staging Worker thực tế (đo `Server-Timing` `auth;dur` / `membership;dur` / `total;dur`, xác nhận hiệu quả `placement: { mode: "smart" }` p50/p95 và cookie `__Secure-teacheros-staging.api_ctx` trên trình duyệt thật sau khi deploy staging).
- Full E2E trình duyệt và các file test server/web nằm ngoài 7 lệnh trọng yếu ở trên.
