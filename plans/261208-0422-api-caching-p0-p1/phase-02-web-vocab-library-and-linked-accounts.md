# Phase 2: `apps/web` Vocab Library Catalog & Linked Accounts Caching

## Goal
Cache danh mục thư viện từ vựng hệ thống (`courses`, `courses/:courseId/decks`) và danh sách tài khoản liên kết (`/api/auth/list-accounts`) bằng React Query với `staleTime` tường minh, giữ nguyên UX auto-select, race guard, error propagation (`HttpError`), và toàn bộ test suite `profile.test.tsx`.

## Target Files & Symbols
- `apps/web/src/lib/repos/vocab-library.ts` (mới): `VOCAB_LIBRARY_STALE_TIME_MS`, `vocabLibraryCoursesQueryKey`, `vocabLibraryCourseDecksQueryKey`, `fetchVocabLibraryCourses`, `fetchVocabLibraryCourseDecks`, `vocabLibraryCoursesQueryOptions`, `vocabLibraryCourseDecksQueryOptions`
- `apps/web/src/components/vocab/vocab-library-dialog.tsx`: `VocabLibraryDialog`
- `apps/web/src/lib/use-linked-accounts.ts`: `linkedAccountsQueryKey`, `LINKED_ACCOUNTS_STALE_TIME_MS`, `useLinkedAccounts`
- Tests: `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`, `apps/web/src/lib/use-linked-accounts.test.tsx` (mới), `apps/web/src/routes/_auth/profile.test.tsx`

## Tasks & Steps

### Task 2.1 — Tạo `vocab-library.ts` và migrate `VocabLibraryDialog`
- **Goal:** Đóng/mở lại `VocabLibraryDialog` hoặc bấm lại cùng khóa học trong 5 phút tái dùng cache, đồng thời `autoSelectAvailable` chạy chuẩn khi hit cache mà không leak sang lần chọn thủ công tiếp theo hay chạy trên stale background refetch.
- **Target files:** `apps/web/src/lib/repos/vocab-library.ts`, `apps/web/src/components/vocab/vocab-library-dialog.tsx`, `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`
- **Steps:**
  1. Tạo `apps/web/src/lib/repos/vocab-library.ts`: dùng `encodeURIComponent(courseId)` cho URL `/courses/:courseId/decks`, parse `{ error, code, reason }` để throw `new HttpError(res.status, ..., { code, reason })`, truyền `signal`, `staleTime: 5 * 60_000`.
  2. Chuyển `VocabLibraryDialog` sang `useQuery({ ...vocabLibraryCoursesQueryOptions(), enabled: open })` và `useQuery({ ...vocabLibraryCourseDecksQueryOptions(selectedCourseId ?? ""), enabled: open && activeTab === "library" && step === "decks" && selectedCourseId !== null })`. Dùng `isPending` cho `coursesLoading`/`decksLoading` (không dùng `isFetching` để không khóa nút khi background refetch).
  3. Thay logic `autoSelectAvailable` imperative bằng state `pendingAutoSelectCourseId`:
     - Clear `setPendingAutoSelectCourseId(null)` trong `handleBackToCourses`, `handleTabChange`, và `open` reset effect.
     - Gate `useEffect` auto-select trên `open && activeTab === "library" && step === "decks" && pendingAutoSelectCourseId !== null && pendingAutoSelectCourseId === selectedCourseId && decksQuery.isSuccess && !decksQuery.isFetching && decksQuery.data !== undefined`.
  4. Thêm test cache reuse + `autoSelectAvailable` on cache hit vào `vocab-library-dialog.test.tsx`.
- **Success criteria:** Mở lại modal và chọn lại cùng khóa học không bắn request trùng; quay lại giữa chừng không auto-select nhầm; test race guard cũ vẫn pass 100%.
- **Verify:** `pnpm --filter web exec vitest run src/components/vocab/vocab-library-dialog.test.tsx` exits 0.

### Task 2.2 — Migrate `useLinkedAccounts` sang `useQuery` & cập nhật `profile.test.tsx`
- **Goal:** Giữ nguyên interface `LinkedAccountsState`, cache 60s để chuyển trang `/profile` không recall `authClient.listAccounts()`, ném `HttpError` khi API trả 401/403, và cập nhật `profile.test.tsx` bọc `<QueryClientProvider>` cô lập cho từng test.
- **Target files:** `apps/web/src/lib/use-linked-accounts.ts`, `apps/web/src/lib/use-linked-accounts.test.tsx`, `apps/web/src/routes/_auth/profile.test.tsx`
- **Steps:**
  1. Viết `apps/web/src/lib/use-linked-accounts.test.tsx` trước (test remount reuse, error + retry `reload()`, 401 `HttpError` propagation, và reset khi `queryClient.clear()`).
  2. Cập nhật `apps/web/src/routes/_auth/profile.test.tsx`: tạo helper `renderProfile()` bọc `<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>` (và truyền `wrapper` vào `rerender` ở dòng 123).
  3. Chuyển `useLinkedAccounts` sang `useQuery({ queryKey: linkedAccountsQueryKey, queryFn: ..., staleTime: 60_000 })`; nếu `authClient.listAccounts()` trả `{ error }` có HTTP `status` (số > 0) thì ném `new HttpError(status, message, { code, reason })`, ngược lại ném `new Error(message)`. Bảo toàn `googleLinked`, `loading` (`isPending || (isFetching && error != null)` khi retry), `error`, `reload`.
- **Success criteria:** Tất cả test trong `profile.test.tsx` và `use-linked-accounts.test.tsx` pass; remount trong 60s không gọi lại `listAccounts`.
- **Verify:** `pnpm --filter web exec vitest run src/lib/use-linked-accounts.test.tsx src/routes/_auth/profile.test.tsx` exits 0.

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
