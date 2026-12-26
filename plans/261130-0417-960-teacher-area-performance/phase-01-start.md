---
phase: 1
title: "Phase 1: Edge Caching & API Preconnect"
status: pending
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Edge Caching & API Preconnect

## Goal
Cache mọi asset build có content-hash của Vite ở cả trình duyệt (`immutable`) lẫn Cloudflare edge (`caches.default`) trong `apps/lms`, đồng thời chèn `<link rel="preconnect" ... crossorigin>` tới origin API trong `apps/web` để cắt ~1,8s asset TTFB và ~311ms TLS handshake.

## Files to Create / Modify
- Modify: `apps/lms/src/routes-matcher.ts`
- Modify: `apps/lms/src/worker.ts`
- Modify: `apps/lms/src/worker.test.ts`
- Modify: `apps/web/vite.config.ts`
- Create: `apps/web/src/lib/preconnect-origin.ts`
- Create: `apps/web/src/lib/preconnect-origin.test.ts`

## Tasks & Steps

### Task 1.1 — Nhận diện hashed build asset và bật `Cache-Control: immutable` + `caches.default` trong `apps/lms`
- **Goal**: Chỉ những file Vite asset có content-hash 8 ký tự trả HTTP 200 mới được cache 1 năm bất biến ở browser và Cloudflare edge (`caches.default`), không bao giờ đóng băng file tĩnh không hash hay response lỗi.
- **Target files and symbols**:
  - `apps/lms/src/routes-matcher.ts`: export `isHashedBuildAssetPath(pathname: string): boolean`
  - `apps/lms/src/worker.ts`: `IMMUTABLE_ASSET_CACHE_CONTROL`, `handleLmsRequest(request, env, ctx?)`, `export default { fetch: handleLmsRequest }`
  - `apps/lms/src/worker.test.ts`: unit tests cho hashed assets, unhashed assets, 404, query-string normalization, và `caches.default` hit/miss (kể cả `HEAD`)
- **Steps**:
  <!-- Updated: Red-Team Session 1 - strict 8-char hash + asset extension allowlist, normalized cacheKey without query string, HEAD body cancel, and strict no-wrapper default.fetch -->
  1. Trong `apps/lms/src/routes-matcher.ts`, viết `isHashedBuildAssetPath(pathname: string): boolean`:
     - Nếu `isDotFilePath(pathname)` trả `false`.
     - Strip query/hash bằng `stripQueryAndHash(pathname)`.
     - Kiểm tra `STATIC_ASSET_PREFIXES.some((p) => normalized.startsWith(p))` (`/assets/`, `/teacher/assets/`, `/student/assets/`, `/admin/assets/`).
     - Kiểm tra tên file cuối (`normalized.split("/").pop() ?? ""`) khớp đúng định dạng content-hash 8 ký tự của Vite và thuộc extension asset bất biến (không gồm `.html`/`.json`/`.webmanifest`/`.txt`/`.xml`):
       `/-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2?|ttf|eot|otf|svg|png|jpe?g|gif|webp|ico|wasm|mp3)$/i`.
  2. Trong `apps/lms/src/worker.ts`, định nghĩa `const IMMUTABLE_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";`.
  3. Mở rộng signature `handleLmsRequest(request: Request, env: WorkerEnv, ctx?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response>` và giữ nguyên `export default { fetch: handleLmsRequest };` (KHÔNG bọc wrapper arrow function để giữ `worker.fetch === handleLmsRequest` trong `worker.test.ts:99-101`).
  4. Tại nhánh `3. Static assets pass directly through ASSETS`:
     - Tính `const isHashedAsset = isHashedBuildAssetPath(pathname);`
     - Tính `const canEdgeCache = isHashedAsset && (request.method === "GET" || request.method === "HEAD") && !request.headers.has("range");`
     - Lấy `edgeCache` an toàn (không crash trên Node): `const edgeCache = canEdgeCache && typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;`
     - Chuẩn hóa `cacheKey = new Request(`${url.origin}${url.pathname}`, { method: "GET" })` (bỏ query string để tránh cache-busting DoS và nhân bản entry).
     - Nếu `edgeCache` tồn tại: gọi `const cached = await edgeCache.match(cacheKey)`. Nếu `cached`:
       - Khi `request.method === "HEAD"`, gọi `void cached.body?.cancel();` để đóng stream trước khi trả `new Response(null, ...)`.
       - Trả `new Response(request.method === "HEAD" ? null : cached.body, { status: cached.status, statusText: cached.statusText, headers: applySecurityHeaders(request, cached.headers, env.VITE_SERVER_URL) })`.
     - Khi miss: gọi `const res = await env.ASSETS.fetch(request)`, áp `applySecurityHeaders(request, res.headers, env.VITE_SERVER_URL)`.
     - **Chỉ khi `isHashedAsset && res.status === 200`**, set `headers.set("Cache-Control", IMMUTABLE_ASSET_CACHE_CONTROL)`.
     - Tạo `const out = new Response(res.body, { status: res.status, statusText: res.statusText, headers })`. Nếu `edgeCache && res.status === 200 && request.method === "GET"`, lưu `out.clone()` vào `edgeCache.put(cacheKey, out.clone())` qua `ctx ? ctx.waitUntil(...) : void edgeCache.put(...).catch(() => undefined)`. Trả `out`.
  5. Viết test trong `apps/lms/src/worker.test.ts` phủ cả: hashed 200 -> `immutable`, unhashed `/theme-init.js` & `/teacher/assets/main.js` & `pdf-worker.mjs` -> không `immutable`, 404 hashed -> không `immutable` & không cache, `caches.default` hit/miss + `HEAD` + chuẩn hóa query `?v=1`.
- **Success criteria**:
  - Hashed asset HTTP 200 nhận `Cache-Control: public, max-age=31536000, immutable` và ghi vào `caches.default` với key không query string.
  - Unhashed asset (kể cả tên có `-` dài >= 8 ký tự như `pdf-worker.mjs` hoặc `.json`/`.html`) và 404 không có `immutable` và không ghi `caches.default`.
- **Verify**: `pnpm --filter lms test` exits 0; `node --test scripts/topology-drift.test.mjs` exits 0.

### Task 1.2 — Inject `<link rel="preconnect" href="<apiOrigin>" crossorigin>` và `routeFileIgnorePattern` trong `apps/web/vite.config.ts`
- **Goal**: `apps/web/dist/index.html` tự động chèn `<link rel="preconnect" href="<origin>" crossorigin>` theo `VITE_SERVER_URL` và loại bỏ cảnh báo route test trong `vite build`.
- **Target files and symbols**:
  - `apps/web/src/lib/preconnect-origin.ts`: `resolvePreconnectOrigin(config, processEnv)`
  - `apps/web/src/lib/preconnect-origin.test.ts`: unit test cho `resolvePreconnectOrigin`
  - `apps/web/vite.config.ts`: `apiPreconnectPlugin()`, `tanstackRouter({ routeFileIgnorePattern: "\\.test\\.tsx?$" })`
- **Steps**:
  1. Tạo `apps/web/src/lib/preconnect-origin.ts` export `resolvePreconnectOrigin(config?, processEnv = process.env): string | null`: đọc `VITE_SERVER_URL` theo thứ tự ưu tiên: `config?.define?.["import.meta.env.VITE_SERVER_URL"]` (JSON.parse) -> `config?.env?.VITE_SERVER_URL` -> `processEnv.VITE_SERVER_URL`, parse `new URL(raw)` chỉ nhận `http:`/`https:` và trả `parsed.origin` (hoặc `null` nếu rỗng/relative/sai).
  2. Trong `apps/web/vite.config.ts`, thêm `apiPreconnectPlugin()` dùng `configResolved` + `transformIndexHtml` để prepend `<link rel="preconnect" href={origin} crossorigin />` và `<link rel="dns-prefetch" href={origin} />`.
  3. Thêm `routeFileIgnorePattern: "\\.test\\.tsx?$"` vào options của `tanstackRouter({...})` trong `apps/web/vite.config.ts:130-133`.
  4. Viết unit test trong `apps/web/src/lib/preconnect-origin.test.ts` kiểm tra origin hợp lệ, precedence `define` > `env` > `processEnv`, relative URL `/api`, và URL rác.
- **Success criteria**: Build với `VITE_SERVER_URL=https://api.staging.teacheros.io.vn` sinh `index.html` chứa `<link rel="preconnect" href="https://api.staging.teacheros.io.vn" crossorigin>` và không in warning route file `.test.tsx`.
- **Verify**: `pnpm --filter web test -- preconnect-origin` exits 0; `VITE_SERVER_URL=https://api.staging.teacheros.io.vn pnpm --filter web build` exits 0 và `grep -q 'rel="preconnect" href="https://api.staging.teacheros.io.vn" crossorigin' apps/web/dist/index.html` exits 0.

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
