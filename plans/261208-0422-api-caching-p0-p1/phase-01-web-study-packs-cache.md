# Phase 1: `apps/web` Study Packs React Query Migration & Cache Sync

## Goal
Migrate toàn bộ Study Packs reads trên `apps/web` sang `@tanstack/react-query` v5 với `queryOptions` chuẩn hoá, `staleTime` tường minh, đồng bộ cache giữa tab lớp học / trang danh sách / modal gán / modal sửa, và kế thừa `HttpError` (kèm `reason`) để 401/403 đi qua `QueryCache.onError`.

## Target Files & Symbols
- `apps/web/src/lib/repos/study-pack.ts`: `StudyPackApiError`, `STUDY_PACK_STALE_TIME_MS`, `STUDY_PACK_SUBMISSIONS_STALE_TIME_MS`, `studyPacksQueryKey`, `studyPackDetailQueryKey`, `studyPackItemDetailQueryKey`, `studyPackItemDetailAllQueryKey`, `classStudyPacksAllQueryKey`, `classStudyPacksQueryKey`, `classStudyPackSubmissionsQueryKey`, `studyPacksQueryOptions`, `studyPackDetailQueryOptions`, `studyPackItemDetailQueryOptions`, `classStudyPacksQueryOptions`, `classStudyPackSubmissionsQueryOptions`
- `apps/web/src/routes/_auth/assignments/packs/index.tsx`: `StudyPacksRoute`
- `apps/web/src/components/classes/class-study-pack-section.tsx`: `ClassStudyPackSection`
- `apps/web/src/components/study-packs/assign-pack-to-class-modal.tsx`: `AssignPackToClassModal`
- `apps/web/src/routes/_auth/assignments/packs/$packId.tsx`: `StudyPackDetailRoute`
- `apps/web/src/components/study-packs/study-pack-editor-modal.tsx`: `StudyPackEditorModal`
- `apps/web/src/components/study-packs/study-pack-item-viewer.tsx`: `StudyPackItemViewer`
- `apps/web/src/lib/data-provider.tsx`: `DataProvider` (`refetch`)
- Tests: `apps/web/src/lib/repos/study-pack.test.ts` (mới), `class-study-pack-section.test.tsx`, `packs/index.test.tsx`, `packs/$packId.test.tsx`, `assign-pack-to-class-modal.test.tsx`, `study-pack-editor-modal.test.tsx`, `study-pack-item-viewer.test.tsx`

## Tasks & Steps

### Task 1.1 — Chuẩn hoá repo `study-pack.ts` với `StudyPackApiError` & `queryOptions` (TDD)
- **Goal:** Mọi GET study-pack hỗ trợ `AbortSignal`, throw `StudyPackApiError extends HttpError` (truyền đủ `code` và `reason` cho guard 401/403), và có `queryOptions` kèm `staleTime` tường minh.
- **Target files:** `apps/web/src/lib/repos/study-pack.ts`, `apps/web/src/lib/repos/study-pack.test.ts`
- **Steps:**
  1. Viết test `apps/web/src/lib/repos/study-pack.test.ts` kiểm tra `StudyPackApiError instanceof HttpError`, `isHttpError(err) === true`, giữ nguyên `status`, `studyPackErrorCode`, `code`, `reason`, và `staleTime` trên 5 `queryOptions`.
  2. Chạy vitest xác nhận fail trước khi sửa (red phase).
  3. Cập nhật `apps/web/src/lib/repos/study-pack.ts`: thêm `StudyPackApiError extends HttpError` (`super(status, errorCode, { code: errorCode, reason })`), đọc thêm `reason` từ JSON body nếu có (fallback `code ?? error`), thêm `signal?: AbortSignal` cho `fetchStudyPacks`, `fetchStudyPackDetail`, `fetchClassStudyPacks`, `getStudyPackItemDetail`, và export các `QueryKey` + `queryOptions` (`STUDY_PACK_STALE_TIME_MS = 60_000`, `STUDY_PACK_SUBMISSIONS_STALE_TIME_MS = 15_000`).
- **Success criteria:** `StudyPackApiError` tương thích 100% với cả `studyPackErrorCode`, `isHttpError()`, và `isStudentRoleRejected()`.
- **Verify:** `pnpm --filter web exec vitest run src/lib/repos/study-pack.test.ts` exits 0.

### Task 1.2 — Migrate `StudyPacksRoute`, `ClassStudyPackSection`, `AssignPackToClassModal`, `$packId`, `StudyPackEditorModal`, `StudyPackItemViewer` & `DataProvider`
- **Goal:** Chuyển toàn bộ consumer Study Packs sang dùng shared `queryOptions` và cập nhật/invalidate cache đồng nhất mà không gây race 404 khi xoá.
- **Target files:** 7 file UI/store + 6 file test mock tương ứng.
- **Steps:**
  1. Trong `packs/index.tsx`: thay `useEffect` + `loadPacks` bằng `useQuery(studyPacksQueryOptions())`, cập nhật `handleConfirmDelete` (`removeQueries` cho detail + item-detail, `setQueryData` lọc pack đã xoá + `invalidateQueries({ queryKey: studyPacksQueryKey, refetchType: "none" })`) và `onSaved` (`setQueryData` detail + `invalidateQueries` item-detail & `studyPacksQueryKey`).
  2. Trong `class-study-pack-section.tsx`: dùng `useQuery(classStudyPacksQueryOptions(classId))`, `useQuery(studyPacksQueryOptions())`, `useQuery({ ...classStudyPackSubmissionsQueryOptions(...), enabled: selectedAssignment !== null })`. Gate `error` trên `classPacksQuery.isError || availablePacksQuery.isError`, nút "Thử lại" chỉ gọi `refetch()` cho query đang lỗi; submissions modal nút "Thử lại" gọi `void submissionsQuery.refetch()`. Trong `handleAssignSubmit` & `handleCancelPack`, cập nhật `queryClient.setQueryData(classStudyPacksQueryKey(classId), res)`, và invalidate khi gặp 409 cancelled.
  3. Trong `assign-pack-to-class-modal.tsx`: dùng `classStudyPacksQueryOptions(selectedClassId)` và `classStudyPacksQueryKey(selectedClassId)`.
  4. Trong `packs/$packId.tsx`: dùng `studyPackDetailQueryOptions(packId)`. Khi xoá thành công: cập nhật `studyPacksQueryKey` (hoặc `invalidateQueries({ queryKey: studyPacksQueryKey, refetchType: "none" })`), **chuyển hướng `await navigate({ to: "/assignments/packs", search: {} })` trước**, rồi mới gọi `removeQueries` cho `studyPackDetailQueryKey(pack.id)` và `studyPackItemDetailAllQueryKey(pack.id)` (KHÔNG `invalidateQueries` `studyPackItemDetailAllQueryKey` khi xoá!). Trong `onSaved`: `setQueryData(studyPackDetailQueryKey(pack.id), { pack: updated })`, invalidate `studyPackItemDetailAllQueryKey(pack.id)` và `studyPacksQueryKey`.
  5. Trong `study-pack-editor-modal.tsx`: dùng `queryClient.ensureQueryData(studyPackDetailQueryOptions(targetPack.id))` thay vì raw `fetchStudyPackDetail`.
  6. Trong `study-pack-item-viewer.tsx`: dùng `studyPackItemDetailQueryOptions(packId, item.id)`.
  7. Trong `data-provider.tsx`: thêm `queryClient.invalidateQueries({ queryKey: classStudyPacksAllQueryKey })` vào `refetch`.
  8. Cập nhật 6 test file mock `@/lib/repos/study-pack`, bọc `<QueryClientProvider>` ở `class-study-pack-section.test.tsx` & `study-pack-editor-modal.test.tsx`, và bổ sung test verify cache reuse khi unmount/remount + sync sau cancel/delete/save.
- **Success criteria:** Đổi tab qua lại trong `/classes/$classId` không recall `/api/study-packs` hay `/api/classes/:id/study-packs` trong 60s; huỷ pack phản ánh ngay ở `AssignPackToClassModal`; xoá pack ở `$packId` không bắn refetch 404 item-detail.
- **Verify:** `pnpm --filter web exec vitest run src/lib/repos/study-pack.test.ts src/components/classes/class-study-pack-section.test.tsx src/routes/_auth/assignments/packs/index.test.tsx src/routes/_auth/assignments/packs/\$packId.test.tsx src/components/study-packs/assign-pack-to-class-modal.test.tsx src/components/study-packs/study-pack-editor-modal.test.tsx src/components/study-packs/study-pack-item-viewer.test.tsx src/routes/_auth/classes/\$classId.test.tsx` exits 0.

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
