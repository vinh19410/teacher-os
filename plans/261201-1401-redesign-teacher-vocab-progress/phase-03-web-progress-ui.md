# Phase 03 — Redesigned Progress UI & Component Tests

Status: Done

## Goal

Cài đặt repo query `vocab-progress.ts` (`staleTime: 0` + `HttpError`) và bộ UI mới cho tab `"Tiến độ"` (`vocab-progress-charts.tsx`, `vocab-progress-student-detail.tsx`, `vocab-progress-sheet.tsx`, `vocab-progress-class-view.tsx`, `vocab-progress-tab.tsx`) theo `open-design/vocab-progress-preview.html` và DESIGN.md v2, cùng unit tests đầy đủ (có mock router trong `vocab-hub.test.tsx`).

## Files to Create or Modify

- `apps/web/src/lib/repos/vocab-progress.ts`
- `apps/web/src/components/vocab/vocab-progress-charts.tsx`
- `apps/web/src/components/vocab/vocab-progress-student-detail.tsx`
- `apps/web/src/components/vocab/vocab-progress-sheet.tsx`
- `apps/web/src/components/vocab/vocab-progress-class-view.tsx`
- `apps/web/src/components/vocab/vocab-progress-tab.tsx`
- `apps/web/src/components/vocab/vocab-progress-tab.test.tsx`
- `apps/web/src/components/vocab/vocab-hub.test.tsx`

## Tasks & Steps

### Task 3.1 — TDD Red: Update `vocab-hub.test.tsx` and create `vocab-progress-tab.test.tsx`
- **Goal:** Viết trước các bài test cho UI Tiến độ mới (chế độ Cả lớp, Từng học viên, phạm vi Chưa xếp lớp, 7/30 ngày, lọc/tìm kiếm debounce/sắp xếp, drawer focus trap trong jsdom, skeleton/error/retry/empty states, mobile card layout).
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
  - `apps/web/src/components/vocab/vocab-progress-tab.test.tsx`
- **Steps:**
  1. Cập nhật `vocab-hub.test.tsx` với `routerMock()` và mock response `/api/kernel/vocab/progress/overview` cho tab Tiến độ.
  2. Tạo `vocab-progress-tab.test.tsx` kiểm tra đầy đủ KPIs, mastery bar, attention list & `"Xem tất cả"`, chips lọc + debounced search + `"Xóa bộ lọc"`, sort cột (gồm `act` 7 ngày khi `range=30`), mở/đóng slide-over sheet (`Escape`, Tab trap không dùng `offsetParent`, backdrop pointerdown guard, focus restore), chuyển sang `"Từng học viên"`, chuyển `7 ngày` / `30 ngày`, scope `"Chưa xếp lớp"`, skeleton, error + retry, empty class, empty org, và `<768px` card list qua `matchMedia`.
- **Success criteria:** Test chạy fail vì UI/repo mới chưa tồn tại.
- **Verify:** `pnpm --filter web exec vitest run src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-progress-tab.test.tsx` exits non-zero (failure expected before implementation).

### Task 3.2 — TDD Green: Implement repo `vocab-progress.ts` and UI components
- **Goal:** Xây dựng repo fetch với `HttpError` + `staleTime: 0` và tách các component rõ ràng, đúng token Light/Dark và a11y.
- **Target files and symbols:**
  - `apps/web/src/lib/repos/vocab-progress.ts`
  - `apps/web/src/components/vocab/vocab-progress-charts.tsx`
  - `apps/web/src/components/vocab/vocab-progress-student-detail.tsx`
  - `apps/web/src/components/vocab/vocab-progress-sheet.tsx`
  - `apps/web/src/components/vocab/vocab-progress-class-view.tsx`
  - `apps/web/src/components/vocab/vocab-progress-tab.tsx`
- **Steps:**
  1. Tạo `vocab-progress.ts` (`fetchVocabProgressOverview`, `vocabProgressOverviewQueryOptions` đặt `staleTime: 0`).
  2. Tạo `vocab-progress-charts.tsx` (`MasteryBar`, `MasteryLegend`, `ActivitySparkline`, `ActivityBarChart` dùng HTML/CSS columns + `title` + `aria-label`, `ProgressStatusBadge` dùng `text-foreground` + dot màu trên soft bg).
  3. Tạo `vocab-progress-student-detail.tsx` dùng chung cho Sheet và Student Mode (giữ các `data-testid` cần thiết cho E2E/unit).
  4. Tạo `vocab-progress-sheet.tsx` (`role="dialog" aria-modal="true"`, Escape, Tab focus trap jsdom-safe, backdrop guard, focus restore).
  5. Tạo `vocab-progress-class-view.tsx` (4 KPI responsive `min-[360px]:grid-cols-2 lg:grid-cols-4`, 2-col overview, bảng desktop / mobile cards qua `useMediaQuery("(min-width: 768px)")`, search debounce 300ms).
  6. Thay thế `vocab-progress-tab.tsx` kết nối toolbar (`Lớp` + `"Chưa xếp lớp"`, `Học viên`, `Chế độ xem`, `Khoảng thời gian`), `useQuery`, skeleton, error/retry, empty states, class view + sheet, student mode.
- **Success criteria:** Tất cả unit tests của vocab web pass 100%.
- **Verify:** `pnpm --filter web exec vitest run src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-progress-tab.test.tsx src/components/vocab/vocab-progress-helpers.test.ts` exits 0.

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
