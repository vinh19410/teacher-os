---
title: "P2 API Caching Follow-ups (Issue #1235)"
description: "Refactor VocabDeckEditorDialog, normalize apps/web global staleTime to 60s with full invalidations & HttpError, add versioned HTTP caching for vocab images, migrate exam-imports/:jobId & memoize PDF/seed, optimize student history/inbox/route loaders, and add admin library tests facets endpoint + 401 guards."
status: completed
priority: P2
issue: 1235
branch: perf/p2-api-caching-1235
mode: beta
created: 2026-12-28
---

# Plan: P2 API Caching Follow-ups (#1235)

## Outcome
Hoàn tất 6 hạng mục P2 từ đợt kiểm toán API reads (`plans/reports/perf-api-caching-audit-261208.md`) bằng thuần `@tanstack/react-query` v5 và HTTP caching có phiên bản (`?v=`), không cài Zustand, giữ an toàn tuyệt đối dữ liệu đang gõ dở và hợp đồng 401 `reauth()`.

## Advisor Scope Lock (`--advice`, Checkpoint 1 `kongming`)
- **Locked Scope:** Cả 6 hạng mục P2 trong 1 PR beta vào `develop`, kèm 6 bản vá bẫy kỹ thuật đã xác minh trên source code (bug màn trắng `/placement-test` sau >60s, nhánh `applyPatch` trong `DataProvider`, `ephemeralJob` + `QueryClientProvider` ở `ExamImportScreen`/`import.test.tsx`, `resetPlacementSeedCacheForTest()`, non-blocking `void prefetchQuery` cho `apps/student` loaders, và guard 401 cho 5 direct-write components + 4 mutation toast ở `apps/admin`).
- **Explicit Non-Goals:** Không cài Zustand; không mở cờ PROD `STUDENT_PRACTICE_ENABLED`; không xoá `GET /api/admin/library/tests` unpaginated; không lưu `blob:` URL vào React Query; không đụng `#580` trên `/assignments` (`apps/student`).

## Phases
1. [Phase 1 — Web VocabDeckEditorDialog & VocabDeckWordsDialog](./phase-01-web-vocab-deck-words.md)
2. [Phase 2 — Web Global staleTime 60s, Invalidations & HttpError](./phase-02-web-global-staletime-and-httperror.md)
3. [Phase 3 — Server & Web Vocab Image Versioned HTTP Caching](./phase-03-vocab-image-http-cache.md)
4. [Phase 4 — Web ExamImportScreen Query & PDF/Seed Memoization](./phase-04-web-exam-import-and-pdf-memoize.md)
5. [Phase 5 — Student History, Inbox Polling & Non-blocking Route Loaders](./phase-05-student-history-inbox-loaders.md)
6. [Phase 6 — Admin Library Tests Facets & 401 Guards](./phase-06-admin-facets-and-mutation-401.md)
