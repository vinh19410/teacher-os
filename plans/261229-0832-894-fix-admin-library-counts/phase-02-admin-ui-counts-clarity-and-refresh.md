# Phase 2: Admin UI Counts Clarity & Manual Refresh

## Goal
Update `/platform/library/tests` so admins clearly understand why system library counts legitimately differ from the Student Practice catalog, see the `(X đã xuất bản · Y nháp)` breakdown inside the single `aria-live="polite"` status line, and can click `"Làm mới"` to invalidate cached list pages after out-of-band imports.

## Files to Create or Modify
- `apps/admin/src/routes/_auth/library/tests/index.test.tsx` (update status assertion + add UI clarity, breakdown guard, and refresh cache invalidation tests)
- `apps/admin/src/routes/_auth/library/tests/index.tsx` (`LibraryTestsRoute` subtitle, status breakdown, and Refresh button)

## Tasks & Steps

### Task 2.1 — Add/update Red unit tests in `index.test.tsx`
- **Goal:** Express all new UI behaviors in unit tests before modifying `index.tsx`.
- **Target files and symbols:** `apps/admin/src/routes/_auth/library/tests/index.test.tsx`
- **Steps:**
  1. Update the existing assertion on `[role="status"]` (~line 149) from `"Tìm thấy 25 bộ đề."` to `"Tìm thấy 25 bộ đề (18 đã xuất bản · 7 nháp)."` while keeping `expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);`.
  2. Add a test verifying the subtitle explains both sides clearly without leaking DB table names (includes system library with drafts vs student practice showing published synced tests plus center-authored shared tests).
  3. Add a test verifying breakdown parentheses are omitted when `status` filter is `"ready"`, when `status` filter is `"draft"`, and when `counts.status.ready + counts.status.draft !== total` (e.g., unknown status row).
  4. Add a test verifying clicking `"Làm mới"`:
     - Invalidates the entire `["admin", "library", "tests"]` query prefix — note this intentionally also invalidates `["admin", "library", "tests", "facets"]` (distinct collection/group suggestions) alongside cached list pages, matching existing `deleteMutation` / `statusMutation` behavior. Seed a sibling cached query key `["admin", "library", "tests", "page", { skill: "listening", page: 1, pageSize: 20 }]` and assert `queryClient.getQueryState(...)?.isInvalidated === true` after clicking.
     - Sets `aria-disabled="true"` (keeping keyboard focus intact instead of native `disabled`) and ignores double-clicks while the refetch promise is in flight.
     - Updates counts from stale pre-import (`reading: 350, listening: 1, total: 351`) to fresh post-import (`reading: 350, listening: 499, total: 849, draft: 3, ready: 846`) with status text `"Tìm thấy 849 bộ đề (846 đã xuất bản · 3 nháp)."`.
  5. Add a test verifying that when an initial request fails (`query.isError`) and the user clicks `"Làm mới"`, the status line announces `"Đang tải lại danh sách bộ đề…"` while fetching.
- **Success criteria:** New/updated assertions fail before `index.tsx` is edited.
- **Verify:** `pnpm --filter admin exec vitest run src/routes/_auth/library/tests/index.test.tsx` exits non-zero with assertion failures on the new status text, subtitle text, and missing `"Làm mới"` button.

### Task 2.2 — Update `LibraryTestsRoute` in `index.tsx`
- **Goal:** Implement subtitle source explanation, conditional ready/draft breakdown inside the single `aria-live="polite"` region, and `"Làm mới"` button.
- **Target files and symbols:** `apps/admin/src/routes/_auth/library/tests/index.tsx` (function `LibraryTestsRoute`)
- **Steps:**
  1. Import `Button` alongside `buttonVariants` from `@teacher-os/ui/components/web-kit/button`.
  2. Import `RefreshCw` alongside `Plus` from `lucide-react`.
  3. Derive:
     - `const counts = query.data?.counts;`
     - `const isUpdating = query.isFetching && query.isPlaceholderData;` (unchanged for `PaginationBar`)
     - `const isRefreshing = query.isFetching && !query.isPending;`
     - `const statusBreakdown = !query.isPlaceholderData && filters.status === "all" && total > 0 && counts !== undefined && counts.status.ready + counts.status.draft === total ? \` (${counts.status.ready} đã xuất bản · ${counts.status.draft} nháp)\` : "";`
  4. In header:
     - Wrap `<h1>` and subtitle `<p>` in `<div className="min-w-0 max-w-2xl">`.
     - Replace subtitle text with: `Quản lý đề Reading / Listening của thư viện hệ thống (bộ đếm gồm cả bản nháp; mục Luyện tập của học viên chỉ hiển thị đề đã xuất bản đã đồng bộ về trung tâm, cộng thêm đề chia sẻ trung tâm tự soạn).`
     - In `<div className="flex flex-wrap items-center gap-2">`, prepend `<Button variant="outline" aria-disabled={query.isFetching || undefined} className={query.isFetching ? "cursor-not-allowed opacity-50" : undefined} onClick={() => { if (query.isFetching) return; void queryClient.invalidateQueries({ queryKey: ["admin", "library", "tests"] }); }}><RefreshCw aria-hidden="true" className={isRefreshing ? "motion-safe:animate-spin" : undefined} />Làm mới</Button>` before the `Self Study Plan` link.
  5. Keep exactly one `<p aria-live="polite" role="status">` element and render:
     `{query.isPending ? "Đang tải danh sách bộ đề…" : query.isError ? (isRefreshing ? "Đang tải lại danh sách bộ đề…" : "") : \`Tìm thấy ${total} bộ đề${statusBreakdown}.${isRefreshing ? " Đang cập nhật…" : ""}\`}`
  6. Keep `PaginationBar` receiving `isFetching={isUpdating}`.
  7. Do not modify `apps/admin/src/components/library/library-filters.ts` or `apps/admin/src/lib/query-client.ts`.
- **Success criteria:** All `admin` tests, `biome check`, and `check-types` pass cleanly.
- **Verify:** Run `pnpm --filter admin test && pnpm exec biome check . && pnpm check-types` — all exit 0 with 0 errors.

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
