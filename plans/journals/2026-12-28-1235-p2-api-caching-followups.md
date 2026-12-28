# 2026-12-28 — P2 API Caching Follow-ups (#1235)

## Tóm tắt
Hoàn tất toàn bộ 6 hạng mục P2 từ đợt kiểm toán API reads (`plans/reports/perf-api-caching-audit-261208.md`) bằng thuần `@tanstack/react-query` v5 và HTTP caching có phiên bản (`?v=`), không cài thêm thư viện state ngoài, giữ nguyên an toàn bản nháp đang gõ và hợp đồng `401 -> reauth()`.

## Thay đổi chính
1. **`apps/web` VocabDeckEditorDialog & VocabDeckWordsDialog:** Tách `serverWords` (React Query `vocabDeckWordsQueryOptions`) và `draftRows` (local state), dùng `capturedDeckId` chống race, hủy audio poll khi save/remove, thêm guard `401 -> reauth()` cho 6 direct fetches.
2. **`apps/web` Global `staleTime: 60_000`, Invalidations & `HttpError`:** Pin `kernelQueryOptions` ở `Infinity` và `invoicePaymentQueryOptions` ở `0`; hợp nhất `invalidateAfterKernelWrite` cho cả `applyPatch` và `refetch` trong `DataProvider`; chuẩn hoá `HttpError` ở 5 repo; vá màn trắng `/placement-test` khi `!hydratedFromServer && query.isFetching`.
3. **Vocab Image Versioned HTTP Caching (`apps/server`, `apps/web`):** `GET /api/kernel/vocab/words/:wordId/image` trả `private, max-age=86400, immutable` khi `?v=` khớp `imageKey`, `private, max-age=86400` khi khớp `imageUrl`, fail-closed `private, no-store` khi thiếu/lệch; `VocabWordRow` gắn `?v=` và bỏ `cache: "no-store"`.
4. **`ExamImportScreen` & PDF/Seed Memoization (`apps/web`):** Chuyển `exam-imports/:jobId` sang `useQuery(examImportJobQueryOptions)` giữ `ephemeralJob`; memoize `pdfMake`/font VFS trong `placement-result-pdf.ts`; tách `loadPlacementSeedQuestions`/`resetPlacementSeedCacheForTest` sang `apps/web/src/lib/placement-seed.ts` (giữ code-splitting của route).
5. **`apps/student` History, Inbox & Non-blocking Route Loaders:** `keepPreviousData` + `staleTime: 10m` cho tháng/tuần quá khứ; inbox poll 60s (`refetchIntervalInBackground: false`) + bell-open refetch 5s; non-blocking `void prefetchQuery` loaders trên 7 route (giữ nguyên `/assignments` cho `#580`).
6. **`packages/api` + `apps/server` + `apps/admin` Facets & 401 Guards:** Thêm `GET /api/admin/library/tests/facets` (trước `/tests/:id`, `Cache-Control: no-store`) + `libraryTestFacetsResponseSchema`; chuyển `/library/tests/new` sang facets; thêm guard `401 -> reauth()` cho 5 component ghi trực tiếp và chặn toast `401` thừa ở `/library/packs`.

## Lỗi phát hiện & xử lý trong quá trình kiểm chứng
- `code-splitting-guard.test.ts` bắt export `resetPlacementSeedCacheForTest` từ file route `_auth/placement-test/index.tsx` → tách helper sang `apps/web/src/lib/placement-seed.ts`.
- `tuition/$invoiceId.test.tsx` kỳ vọng 3 lượt `invalidateQueries` → cập nhật thành 4 lượt kèm `["billing-timeline"]`.
- `quiz-route-pending.test.tsx` mock `studentQueryClient.fetchQuery`/`ensureQueryData` trả `undefined` → đổi loader `/` dùng `prefetchQuery` + `getQueryData` và mock `studentQueryClient.prefetchQuery` trong test.
