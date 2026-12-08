# Phase 4: `apps/admin` Library Packs Migration & Tests Cache Sync

## Goal
Chuyển `/admin/library/packs` sang React Query (`useQuery` + `useMutation`) để tránh recall kép và bắt 401 qua `QueryCache`/`MutationCache`, đồng thời sửa cache mismatch khi xóa đề và refetch thừa khi sửa header/status đề thi ở `/admin/library/tests`.

## Target Files & Symbols
- `apps/admin/src/lib/repos/library.ts`: `ADMIN_LIBRARY_PACKS_QUERY_KEY`, `ADMIN_LIBRARY_EXERCISES_QUERY_KEY`, `adminLibraryPacksQueryOptions`, `adminLibraryExercisesQueryOptions`, `createAdminLibraryPack`, `deleteAdminLibraryPack`, `createAdminLibraryExercise`, `deleteAdminLibraryExercise`
- `apps/admin/src/routes/_auth/library/packs.tsx`: `AdminLibraryPacksRoute`
- `apps/admin/src/routes/_auth/library/tests/index.tsx`: `deleteMutation`
- `apps/admin/src/routes/_auth/library/tests/$testId.tsx`: `headerMutation`, `statusMutation`
- Tests: `apps/admin/src/routes/_auth/library/packs.test.tsx` (mới), `apps/admin/src/routes/_auth/library/tests/index.test.tsx`

## Tasks & Steps

### Task 4.1 — Migrate `/library/packs` sang React Query & chuẩn hóa tests cache invalidation
- **Goal:** Tách cache độc lập giữa `packs` và `exercises`, đồng bộ `quickExerciseId` và trạng thái lỗi/rỗng theo từng panel, xóa cache detail khi delete test, và cập nhật detail cache trực tiếp (không race, không refetch inactive) cho `headerMutation`/`statusMutation`.
- **Target files:** 4 source files + 2 test files trên.
- **Steps:**
  1. Thêm query keys, `queryOptions`, và mutation helpers vào `apps/admin/src/lib/repos/library.ts` (dùng `apiJson`).
  2. Viết `apps/admin/src/routes/_auth/library/packs.test.tsx` kiểm tra cache reuse khi remount, invalidation tách biệt giữa pack và exercise, lỗi/retry từng panel độc lập, `quickExerciseId` tự cập nhật khi xoá exercise đang chọn, và lỗi 401 đi qua `HttpError` (không bị nuốt).
  3. Cập nhật `apps/admin/src/routes/_auth/library/packs.tsx`: dùng 2 `useQuery` và 4 `useMutation`; đồng bộ `quickExerciseId` qua `useEffect` whenever `!exercises.some(ex => ex.id === quickExerciseId)` -> chọn `exercises[0]?.id ?? ""`; tách hiển thị lỗi + nút `"Thử lại"` theo từng query (`!isPending && !isError && length === 0`); delete dùng `setQueryData` + `invalidateQueries({ queryKey, refetchType: "none" })`.
  4. Cập nhật `apps/admin/src/routes/_auth/library/tests/index.tsx` (`removeQueries({ queryKey: ["admin", "library", "test", deletedId] })` trong `deleteMutation.onSuccess`) và thêm test vào `index.test.tsx`.
  5. Cập nhật `apps/admin/src/routes/_auth/library/tests/$testId.tsx`:
     - `headerMutation.onSuccess`: cập nhật các trường header từ `updated` lên `queryClient.setQueryData<LibraryTestDetail>(["admin", "library", "test", testId], (prev) => prev ? { ...prev, title: updated.title, description: updated.description, timeLimitSeconds: updated.timeLimitSeconds, collection: updated.collection, testGroup: updated.testGroup, updatedAt: updated.updatedAt } : updated)` + `void queryClient.invalidateQueries({ queryKey: ["admin", "library", "tests"], refetchType: "none" })`.
     - `statusMutation.onSuccess`: cập nhật `status` & `updatedAt` lên `queryClient.setQueryData<LibraryTestDetail>(["admin", "library", "test", testId], (prev) => prev ? { ...prev, status: updated.status, updatedAt: updated.updatedAt } : updated)` + `void queryClient.invalidateQueries({ queryKey: ["admin", "library", "tests"], refetchType: "none" })`.
- **Success criteria:** Toàn bộ test library admin pass; tạo pack không gọi lại `/exercises`; xoá đề dọn sạch cache detail đơn lẻ; sửa header/status không bắn refetch nền cho các trang list inactive và không ghi đè chéo nhau.
- **Verify:** `pnpm --filter admin exec vitest run src/routes/_auth/library/packs.test.tsx src/routes/_auth/library/tests/index.test.tsx src/routes/_auth/library/tests/\$testId.test.tsx` exits 0.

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
