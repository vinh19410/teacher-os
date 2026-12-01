# Phase 02 — Tokens, Contrast, Helpers & Route Wiring

Status: Done

## Goal

Thêm CSS tokens `--vocab-mastery-*` và `--vocab-chart-total` cho Light/Dark đạt chuẩn contrast WCAG AA, tách pure helpers trong `vocab-progress-helpers.ts` kèm unit tests TDD, nối `validateVocabSearch` trên route `/_auth/vocab/` và cập nhật `ROUTE_CRUMBS`.

## Files to Create or Modify

- `packages/ui/src/styles/globals.css`
- `apps/web/src/components/vocab/vocab-progress-helpers.test.ts`
- `apps/web/src/components/vocab/vocab-progress-helpers.ts`
- `apps/web/src/routes/_auth/vocab/index.tsx`
- `apps/web/src/components/layout/app-shell.tsx`

## Tasks & Steps

### Task 2.1 — Add emerald mastery & chart tokens and verify Light/Dark WCAG contrast
- **Goal:** Khai báo `--vocab-mastery-new`, `--vocab-mastery-1..5`, `--vocab-chart-total` ở `:root`, `.dark` và `@theme inline` mà không sửa `--vocab-lv-1..5`.
- **Target files and symbols:** `packages/ui/src/styles/globals.css`.
- **Steps:**
  1. Thêm tokens vào `:root` và `.dark`, ánh xạ `--color-vocab-mastery-*` và `--color-vocab-chart-total` trong `@theme inline`.
  2. Chạy script Node tính contrast OKLCH -> WCAG cho mọi cặp text/nền dự kiến dùng (kể cả `text-foreground` trên `bg-success-soft`/`bg-warn-soft`/`bg-destructive-soft`, `text-muted-foreground` trên `bg-muted`/`bg-card`, `text-warn`/`text-destructive` chỉ trên `bg-card` hoặc số lớn `>= 24px`).
- **Success criteria:** Mọi cặp chữ thường `>= 4.5:1`, số lớn / thành phần UI `>= 3.0:1` trên cả Light và Dark.
- **Verify:** Node contrast script prints `>= 4.50` for all normal text pairs and exits 0.

### Task 2.2 — TDD Red: Write unit tests for `vocab-progress-helpers.ts`
- **Goal:** Khóa kiểm chứng tính metric, status (`ok`/`warn`/`danger`/`idle`), mốc ngày VN (`17:30Z` = `00:30 VN`), `sort` theo `act` 7 ngày khi `range=30`, `validateVocabSearch`, và `formatDeckSourceLabel`.
- **Target files and symbols:** `apps/web/src/components/vocab/vocab-progress-helpers.test.ts`.
- **Steps:**
  1. Viết test cho `validateVocabSearch` & `buildVocabSearchParams` (loại bỏ giá trị không hợp lệ, bỏ mặc định, xóa param tiến độ khi `tab="decks"`, lọc ký tự điều khiển ở `q`).
  2. Viết test cho `daysSinceVN` và `computeStudentMetrics` (bao gồm timestamp `17:30Z` hôm trước = `00:30 VN` hôm nay trả về `0` ngày, `since >= 5` -> `"danger"`, backlog `> 20` / `acc < 0.6` / `activeDays <= ceil(range*0.3)` -> `"warn"`, 0 decks hoặc `lastActivityAt === null` -> `"idle"`).
  3. Viết test cho `filterAndSortStudentRows` (tìm không dấu tiếng Việt, `act` sort đúng theo 7 ngày gần nhất kể cả khi `range=30`) và `resolveDefaultScopeId`.
- **Success criteria:** Test chạy fail vì `vocab-progress-helpers.ts` chưa tồn tại.
- **Verify:** `pnpm --filter web exec vitest run src/components/vocab/vocab-progress-helpers.test.ts` exits non-zero (failure expected before implementation).

### Task 2.3 — TDD Green: Implement `vocab-progress-helpers.ts` & wire route/breadcrumbs
- **Goal:** Cài đặt `vocab-progress-helpers.ts`, đồng bộ URL search params trên `/_auth/vocab/` (giữ nguyên 2 tab và tuân thủ `code-splitting-guard.test.ts`), và thêm breadcrumb `/_auth/vocab`.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-progress-helpers.ts`
  - `apps/web/src/routes/_auth/vocab/index.tsx`
  - `apps/web/src/components/layout/app-shell.tsx` (`ROUTE_CRUMBS`)
- **Steps:**
  1. Cài đặt toàn bộ types, search validators/builders, `daysSinceVN`, `computeStudentMetrics`, `computeClassSummary`, `filterAndSortStudentRows`, `resolveDefaultScopeId`, và formatters dùng `vietnamDateKeyOf`, `daysBetweenInclusiveISO`, `roundHalfAwayFromZero`.
  2. Cập nhật `apps/web/src/routes/_auth/vocab/index.tsx` dùng `validateSearch: validateVocabSearch`, `Route.useSearch()`, `useNavigate()`, giữ 2 tab `"Bộ từ vựng"` | `"Tiến độ"`, xóa param tiến độ khi chuyển về `"Bộ từ vựng"`. Chỉ export `validateVocabSearch` và `Route` từ file route.
  3. Thêm `"/_auth/vocab": ["Từ vựng"]` và `"/_auth/vocab/": ["Từ vựng"]` vào `ROUTE_CRUMBS` ở `app-shell.tsx`.
- **Success criteria:** `vocab-progress-helpers.test.ts` và `code-splitting-guard.test.ts` pass 100%.
- **Verify:** `pnpm --filter web exec vitest run src/components/vocab/vocab-progress-helpers.test.ts src/routes/code-splitting-guard.test.ts` exits 0.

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
