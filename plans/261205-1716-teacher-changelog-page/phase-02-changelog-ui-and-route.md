---
phase: 2
title: "Phase 2: Changelog UI Components & Lazy Route (TDD)"
status: completed
priority: P1
dependencies: [1]
---

# Phase 2: Changelog UI Components & Lazy Route (TDD)

## Goal

Xây dựng giao diện trang Nhật ký cập nhật (`ChangelogRichText`, `ChangelogPage`) và route mỏng `/_auth/changelog` tuân thủ `DESIGN.md`, `REVIEW.md`, `code-splitting-guard.test.ts`, cô lập `virtual:changelog-raw` hoàn toàn vào lazy chunk của route `changelog`.

## Files to Create / Modify

- Create: `apps/web/src/lib/changelog-search.ts`
- Create: `apps/web/src/components/changelog/changelog-page.test.tsx` (viết trước theo TDD)
- Create: `apps/web/src/components/changelog/changelog-rich-text.tsx`
- Create: `apps/web/src/components/changelog/changelog-page.tsx`
- Create: `apps/web/src/routes/_auth/changelog.tsx`

## Tasks & Steps

### Task 2.1 — Viết unit test TDD cho `ChangelogPage` và `validateChangelogSearch`
- **Goal:** Khoá toàn bộ hành vi filter URL, debounce 300ms, cross-filtered counts, a11y (`aria-live`, `aria-expanded`), batching 10 ngày, XSS safety, và không dùng `bg-destructive` trước khi viết component (Red phase).
- **Target files and symbols:** `apps/web/src/components/changelog/changelog-page.test.tsx`.
- **Steps:**
  1. Mock `@tanstack/react-router` với `@/test/router-mock`.
  2. Viết test cho:
     - `validateChangelogSearch` (trim `q`, giới hạn 200 ký tự, chuẩn hóa `type`, regex `month` `YYYY-MM` bác bỏ tháng 13 / chuỗi rác).
     - Render ngày (`dd/mm/yyyy`), badge `"Mới nhất"`, badge loại thay đổi (không chứa `bg-destructive`), sub-bullet, bold + inline code (`[overflow-wrap:anywhere]`) + issue ref, và chống XSS (`<script>` không tạo thẻ `<script>`).
     - Tìm kiếm không dấu debounce 300ms gọi `navigate` đúng 1 lần (`replace: true, resetScroll: false`).
     - Click `ChipFilter` cập nhật `?type=` và hiển thị `aria-hidden` counts chính xác theo `q` + `month`.
     - Đổi `<Select>` tháng cập nhật `?month=`.
     - Bấm `"Xóa bộ lọc"` xóa sạch input và điều hướng `search: {}`.
     - Batching 10 ngày/lượt + nút `"Xem thêm"` + reset về 10 ngày khi đổi bộ lọc.
     - Nút mở/đóng bộ lọc trên mobile (`aria-expanded` toggle) và đúng 1 vùng `aria-live="polite"`.
- **Success criteria:** Test fail ở Red phase vì component và route chưa tồn tại.
- **Verify:** `pnpm --filter web test -- src/components/changelog/changelog-page.test.tsx` exits non-zero (Red phase).

### Task 2.2 — Tạo `changelog-search.ts`, `ChangelogRichText`, và `ChangelogPage`
<!-- Updated: Red Team Session 1 - Separate changelog-search.ts, specify router paths, add fallback month option -->
- **Goal:** Render an toàn token inline markdown và UI lọc/tìm kiếm/phân lô theo chuẩn `DESIGN.md` & `REVIEW.md`, không tạo circular import với route file.
- **Target files and symbols:** `apps/web/src/lib/changelog-search.ts` (`ChangelogSearch`, `validateChangelogSearch`), `apps/web/src/components/changelog/changelog-rich-text.tsx` (`ChangelogRichText`), `apps/web/src/components/changelog/changelog-page.tsx` (`ChangelogPage`).
- **Steps:**
  1. Tạo `apps/web/src/lib/changelog-search.ts` (không import `virtual:changelog-raw`) định nghĩa `ChangelogSearch` (`q?`, `type?`, `month?`) và `validateChangelogSearch`.
  2. Tạo `ChangelogRichText` render `tokenizeInlineMarkdown(text)` bằng React element thuần (không `dangerouslySetInnerHTML`); thẻ `<code>` gắn `[overflow-wrap:anywhere]`.
  3. Tạo `ChangelogPage({ rawContent = changelogRaw })` import `changelogRaw` từ `"virtual:changelog-raw"` (chỉ đặt import này tại đây, KHÔNG đặt trong route config) và `ChangelogSearch` từ `@/lib/changelog-search`:
     - Dùng `useSearch({ from: "/_auth/changelog" })` và `navigate({ to: "/changelog", search: ..., replace: true, resetScroll: false })`.
     - Dùng `PageHead`, `Card`, `ChipFilter`, `Badge` (chấm `bg-success` / `bg-primary` / `bg-warn` / `bg-muted-foreground` + `text-foreground`, tuyệt đối không dùng `variant="destructive"`), `Select` từ `@/components/ui/field` (KHÔNG truyền `px-*`/`p-*` vào `className`; nếu URL `?month=` hợp lệ nhưng không nằm trong `availableMonths`, vẫn render fallback `<option value={month}>{formatChangelogMonth(month)}</option>` để tránh lệch hiển thị), `Button`, `inputCls`.
     - Sync URL search (`q`, `type`, `month`), debounce 300ms với `lastEmittedQuery`, phím tắt `/` focus ô tìm kiếm an toàn.
     - Card bộ lọc gập được dưới `< lg` kèm nút toggle hiển thị badge số filter đang bật; nút `"Xóa bộ lọc"` khi có filter.
     - Một vùng `aria-live="polite"` duy nhất, phân lô `10` ngày/lượt (`"Xem thêm"`), tự reset về `10` khi filter đổi.
- **Success criteria:** `ChangelogPage` render đúng cả fixture lẫn `changelogRaw` thật, không tràn ngang ở `320px`, không có circular dependency với route file.
- **Verify:** `no verification needed` (kiểm chứng cùng route ở Task 2.3).

### Task 2.3 — Tạo route mỏng `/_auth/changelog` và vượt qua Green test + code-splitting guard
<!-- Updated: Red Team Session 1 - Re-export validateChangelogSearch from changelog-search.ts per vocab/index.tsx -->
- **Goal:** Đăng ký route `/_auth/changelog` tuân thủ `code-splitting-guard.test.ts` (chỉ export `Route` và re-export `validateChangelogSearch`, không import `virtual:changelog-raw` ở top-level route config).
- **Target files and symbols:** `apps/web/src/routes/_auth/changelog.tsx` (`validateChangelogSearch`, `Route`).
- **Steps:**
  1. Tạo `apps/web/src/routes/_auth/changelog.tsx` import `validateChangelogSearch` từ `@/lib/changelog-search`, `export { validateChangelogSearch };`, và khai báo `Route = createFileRoute("/_auth/changelog")({ validateSearch: validateChangelogSearch, component: ChangelogRoute })` (không export gì khác).
  2. Chạy unit test `changelog-page.test.tsx`, `code-splitting-guard.test.ts`, và `check-types`.
- **Success criteria:** Toàn bộ test trong `changelog-page.test.tsx` và `code-splitting-guard.test.ts` pass, `tsc --noEmit` exits 0.
- **Verify:** `pnpm --filter web test -- src/components/changelog/changelog-page.test.tsx src/routes/code-splitting-guard.test.ts && pnpm --filter web check-types` exits 0.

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
