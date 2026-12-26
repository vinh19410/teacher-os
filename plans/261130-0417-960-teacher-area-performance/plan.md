---
title: "960-teacher-area-performance"
description: "Tối ưu tốc độ tải trang và điều hướng khu vực giáo viên (/teacher/*) qua edge asset caching, TanStack Router autoCodeSplitting, D1 db.batch, và frontend prefetch + skeleton + SWR session."
status: completed
priority: P1
effort: "1d"
tags: [performance, bugfix, issue-960]
created: 2026-11-30
---

# 960-teacher-area-performance

## Overview

Khắc phục triệt để tình trạng các trang khu vực giáo viên (`/teacher/*`) tải chậm 3,5–4,8 giây trên staging (Issue #960, tiếp nối phần khởi đầu của PR #1068) qua 4 trụ cột đã được `kongming` chốt phạm vi:

1. **Edge & Browser Immutable Asset Caching + API Preconnect**: gắn `Cache-Control: public, max-age=31536000, immutable` và `caches.default` trong `apps/lms/src/worker.ts` cho asset có content-hash status 200; chèn `<link rel="preconnect" href="<apiOrigin>" crossorigin />` trong `apps/web/vite.config.ts`.
2. **Khôi phục TanStack Router `autoCodeSplitting`**: tách screen/helpers test cần props (`ExamImportScreen`, helpers ở `assignments/new.tsx`) ra khỏi file route, gỡ `export` khỏi 20 component route trong `apps/web/src/routes/_auth/`, thêm `routeFileIgnorePattern` và test guard để giảm eager JS từ 2,42 MB / 60 file xuống < 700 KB (loại `pdfjs-dist` 425 KB và `Tiptap` 397 KB khỏi initial load).
3. **Server D1 `db.batch([...])` & SQL Hot-Path**: chuyển `loadSnapshot` (`snapshot.ts`), `computeReminders` (`dashboard-reminders.ts`), `loadGradingQueue` (`grading.ts`), `leads.ts`, `notification-logs.ts`, `daily-attendance.ts` sang `db.batch([...])`; tính `wordCount` bằng SQL `GROUP BY` và giữ guard `AUTO_GRADABLE_SKILLS` trong `grading.ts`.
4. **Frontend Waterfall, Skeleton & Warm-Nav SWR Session**: thêm `loadingFallback` skeleton trung tính trong `DataProvider`/`AppShell` (không leak nav tài chính), thêm non-blocking `loader` (không chạy khi `preload: true`, sửa double-fetch `/dashboard` bằng key ổn định), và bổ sung `staleWhileRevalidate` + `onRevalidated` vào `packages/auth/src/session-cache.ts` nối vào `apps/web/src/routes/_auth/route.tsx`.

**Non-goals (Defer / Rejected)**: Không cắt `assignmentPrompts.{passage,transcript,questions}` khỏi `GET /api/kernel` trong PR này; không bật `cookieCache` của Better-Auth; không cache `membership` trong RAM; không gỡ `runWorkerFirst: true` ở `packages/infra/alchemy.run.ts`.

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Cache edge (`caches.default`) và browser (`immutable`) cho Vite hashed assets + preconnect `crossorigin` tới API | P1 |
| 2 | Khôi phục `autoCodeSplitting` cho toàn bộ 20 route `_auth` và hạ eager JS < 700 KB | P1 |
| 3 | Gom query D1 độc lập thành `db.batch([...])` và tối ưu SQL `vocabWord` + `grading.ts` | P1 |
| 4 | Loại bỏ waterfall frontend, hiển thị skeleton khi chờ kernel, và chuyển trang warm SPA không block 15s | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Edge Caching & API Preconnect](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Bundle Code Splitting](./phase-02-bundle-code-splitting.md) | Pending |
| 3 | [Phase 3: Server D1 Batch & SQL](./phase-03-server-d1-batch-and-sql.md) | Pending |
| 4 | [Phase 4: Frontend Prefetch, Skeleton & SWR](./phase-04-frontend-prefetch-skeleton-swr.md) | Pending |

## Success Criteria

- [ ] `apps/lms/src/worker.ts` trả `Cache-Control: public, max-age=31536000, immutable` + `caches.default` chỉ cho hashed asset status 200 (không áp cho `/theme-init.js`, `/favicon.ico`, hoặc 404).
- [ ] `apps/web/dist/index.html` có `<link rel="preconnect" ... crossorigin>`, tổng eager JS preload < 700 KB, không chứa `blob-document-view`/`pdfjs` hay `rich-text-editor`/`tiptap`.
- [ ] `loadSnapshot` giảm từ 31 RPC xuống 1 `db.batch()`; `computeReminders` giảm từ 3 RTT tuần tự xuống 1 `db.batch()`; `grading.ts`, `leads.ts`, `notification-logs.ts`, `daily-attendance.ts` dùng `db.batch()`.
- [ ] `DataProvider` hiển thị skeleton trung tính khi tải kernel; route `loader` prefetch song song (tránh double-fetch trên `/dashboard` và bỏ qua khi `preload: true`); warm SPA nav sau 15s không block UI nhưng vẫn thu hồi phiên / chuyển hướng sai vai trò qua `onRevalidated`.
- [ ] Toàn bộ `pnpm exec biome check .`, `pnpm check-types`, unit tests (`auth`, `lms`, `server`, `web`), `topology-drift.test.mjs`, và các spec E2E lẻ liên quan đều xanh; sau merge `develop` & deploy staging, đo thực tế `curl` trên staging cho thấy `cf-cache-status: HIT` và `immutable`.

## Red Team Review

### Session — 2026-11-30
**Findings:** 9 unique (9 accepted, 0 rejected) — từ 3 reviewer song song (Security Adversary, Failure Mode Analyst, Assumption Destroyer)
**Severity breakdown:** 2 Critical, 4 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `swrEpoch === cacheEpoch` vô hiệu hoá `onRevalidated` khi thu hồi phiên / 401 | Critical | Accept | Phase 4 (tách `externalClearEpoch` khỏi `resetInternalCacheState`) |
| 2 | Bỏ `kernelDataUpdatedAt` khỏi `remindersQueryKey` làm đóng băng thẻ nhắc việc sau mutation ở route khác | Critical | Accept | Phase 4 (invalidate `remindersBaseQueryKey` tại `DataProvider` và `grading/$attemptId`) |
| 3 | Resolved transient error (`5xx`/`429`/`408`) từ Better-Auth kích hoạt nhầm `reauth()` | High | Accept | Phase 4 (guard `isTransientSessionError` ở `session-cache.ts` & `route.tsx`) |
| 4 | `onRevalidated` thiếu kiểm tra `user.id`, check thô `role !== "teacher"` gây loop với `role === undefined`, và phá `route.test.ts:245` | High | Accept | Phase 4 (giữ `resolveUserRole`, check `user.id` mismatch, giữ nguyên call `{ allowStale: true }` trên preload) |
| 5 | Non-blocking `loader` chạy trước SWR revalidation gây race `markRoleBlocked`; `/materials` lệch `.trim()` & thiếu folders | High | Accept | Phase 4 (tracker `beginSessionRevalidation`, `.trim()` + prefetch folders ở `materials`, ghi rõ warm-nav guard cho `leads`/`courses`) |
| 6 | `cacheKey` giữ query string + regex hashed asset thiếu extension allowlist + `HEAD` hit chưa `body.cancel()` | High | Accept | Phase 1 (chuẩn hoá `${origin}${pathname}`, strict 8-char hash + asset ext, `cached.body?.cancel()`) |
| 7 | Tách `NewAssignmentScreen` + `Route.options.component` làm gãy mock router cũ và test `searchFixture.current` | High | Accept | Phase 2 (giữ `NewAssignmentPage`/`NewAssignmentRoute` local với `Route.useSearch()`, dùng fallback `Route.options?.component ?? Route.component`, mở rộng guard mọi `routes/**/*.tsx`) |
| 8 | `db.batch()` nhận mảng động thay vì tuple không rỗng; `computeReminders` thiếu role exclusion & offset unpack; `grading.ts` thiếu `includeAuto` & `AS je` | Medium | Accept | Phase 3 (`[first, ...rest]`, offset slice + role exclusion, giữ `includeAuto` & `AS je`) |
| 9 | Tuỳ chọn wrapper `fetch(request, env, ctx)` phá `expect(worker.fetch).toBe(handleLmsRequest)` | Medium | Accept | Phase 1 (giữ `export default { fetch: handleLmsRequest }` trực tiếp) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-bundle-code-splitting.md`, `phase-03-server-d1-batch-and-sql.md`, `phase-04-frontend-prefetch-skeleton-swr.md`
- Decision deltas checked: 9
- Reconciled stale references: 9 (cập nhật đồng bộ file target & test notes trên cả 4 phase)
- Unresolved contradictions: 0

<!-- slug: 960-teacher-area-performance -->
