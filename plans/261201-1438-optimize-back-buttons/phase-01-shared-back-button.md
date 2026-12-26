# Phase 1 — Tạo primitive dùng chung `@teacher-os/ui/components/back-button` (TDD)

## Overview
- **Goal:** Tạo shared primitive `BackButton`, `BackButtonIcon`, `backButtonVariants` trong `@teacher-os/ui` theo quy trình TDD (red test trước, green implementation sau).
- **Files to Create:**
  - `packages/ui/src/components/back-button.test.tsx`
  - `packages/ui/src/components/back-button.tsx`

## Tasks & Steps

### Task 1.1 — Viết unit test (Red phase) cho `back-button`
- **Goal:** Xác định hợp đồng API, kích thước (`default` / `compact`), `aria-hidden="true"` trên icon, accessible name sạch, `ref` forwarding, và `w-full` override trước khi code component.
- **Target files and symbols:** `packages/ui/src/components/back-button.test.tsx`.
- **Steps:**
  1. Tạo file `packages/ui/src/components/back-button.test.tsx` dùng `@testing-library/react` và `vitest` (`afterEach(cleanup)`).
  2. Test `BackButton` mặc định: render `<button type="button">`, chứa `<svg aria-hidden="true">`, `screen.getByRole("button", { name: "Quay lại" })` khớp chính xác, có các class `min-h-11`, `sm:min-h-10`, `border-input`, `w-fit`, `focus-visible:shadow-[var(--focus-ring)]`.
  3. Test `BackButton` với `size="compact"`: chứa `min-h-10`, `sm:min-h-9`, `px-3`, `py-1.5`, không chứa `min-h-11`.
  4. Test `BackButton` truyền `ref`, xử lý `onClick`, và hỗ trợ `disabled` (khi `disabled` không kích hoạt `onClick`).
  5. Test `backButtonVariants({ className: "w-full" })` thay thế `w-fit` bằng `w-full` qua `cn()`.
  6. Test `BackButtonIcon` render SVG có `aria-hidden="true"` và `motion-reduce:transition-none`.
- **Success criteria:** Test fail ở bước Red do chưa tồn tại `./back-button`.
- **Verify:** `pnpm --filter @teacher-os/ui test -- src/components/back-button.test.tsx` exits non-zero (module `./back-button` not found).

### Task 1.2 — Triển khai `packages/ui/src/components/back-button.tsx` (Green phase)
- **Goal:** Cài đặt `BackButtonSize`, `backButtonVariants`, `BackButtonIcon`, `BackButtonProps`, `BackButton` đáp ứng toàn bộ test ở Task 1.1.
- **Target files and symbols:** `packages/ui/src/components/back-button.tsx` (`BackButtonSize`, `backButtonVariants`, `BackButtonIcon`, `BackButtonProps`, `BackButton`).
- **Steps:**
  1. Export type `BackButtonSize = "default" | "compact"`.
  2. Export `backButtonVariants({ size = "default", className }?: { size?: BackButtonSize; className?: string }): string` sử dụng `cn(...)` với base classes: `group/back inline-flex w-fit max-w-full shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md border border-input bg-background font-medium text-foreground text-sm shadow-xs outline-none transition-[color,background-color,border-color,box-shadow] duration-150 ease-[var(--ease-standard)] hover:bg-accent hover:text-accent-foreground active:bg-accent/80 focus-visible:shadow-[var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50` và size classes (`default`: `min-h-11 px-4 py-2 gap-2 sm:min-h-10`; `compact`: `min-h-10 px-3 py-1.5 gap-1.5 sm:min-h-9`). Không thêm variant `ghost`.
  3. Export `BackButtonIcon({ className }: { className?: string })` render `<ArrowLeft aria-hidden="true" className={cn("size-4 shrink-0 transition-transform duration-150 ease-[var(--ease-standard)] group-hover/back:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/back:translate-x-0", className)} />`.
  4. Export `BackButton({ size = "default", className, type = "button", ref, children, ...props }: BackButtonProps)` render `<button type={type} ref={ref} className={backButtonVariants({ size, className })} {...props}><BackButtonIcon />{children}</button>`.
- **Success criteria:** Toàn bộ test trong `back-button.test.tsx` pass và typecheck của `@teacher-os/ui` xanh.
- **Verify:** `pnpm --filter @teacher-os/ui test -- src/components/back-button.test.tsx && pnpm --filter @teacher-os/ui check-types` exits 0.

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
