# Phase 01: Tests & Implementation

## Tasks

### Task 1.1 — TDD Red Phase: write failing regression tests across all 5 test files
- **Goal:** Add targeted assertions that fail before editing production code.
- **Target files and symbols:**
  - `apps/web/src/components/ui/card.test.tsx` (`StatCard`)
  - `apps/web/src/routes/_auth/tuition/$invoiceId.test.tsx` (`Invoice detail route (#345)`)
  - `apps/student/src/components/overview/tuition-list.test.tsx` (`TuitionList`)
  - `apps/student/src/routes/_auth/tuition/$invoiceId.test.tsx` (`StudentTuitionDetailView`)
  - `packages/ui/src/components/payments/payment-qr-panel.test.tsx` (`PaymentQrPanel`)
- **Steps:**
  1. Add `StatCard` `numClassName` test in `card.test.tsx`.
  2. Add `128.450.000đ` responsive tile test asserting `invoice-stat-tiles` (`grid-cols-1`, `sm:grid-cols-3`) and `max-sm:whitespace-nowrap` in web `$invoiceId.test.tsx`.
  3. Add `128.450.000đ` responsive tile + row wrapping test asserting `student-tuition-stats`, `min-w-max`, `grow`, `basis-[calc(50%-0.5rem)]`, `whitespace-nowrap`, absence of `break-words` in `tuition-list.test.tsx`.
  4. Add `128.450.000đ` / `14.900.000đ` responsive tile + `<h1>` span separation test in student `$invoiceId.test.tsx`.
  5. Add QR responsive sizing (`aspect-square`, `w-64`, `max-w-full`), amount `whitespace-nowrap`, and copy button `shrink-0 whitespace-nowrap` test in `payment-qr-panel.test.tsx`.
- **Success criteria:** Every newly added test fails with an assertion error before implementation edits.
- **Verify:** Running targeted vitest commands exits non-zero with assertion failures on the new tests (passing is a failure of the red phase).

### Task 1.2 — Update shared `StatCard` and `PaymentQrPanel`
- **Goal:** Support opt-in `numClassName` on `StatCard` and prevent 320px overflow inside `PaymentQrPanel`.
- **Target files and symbols:**
  - `packages/ui/src/components/web-kit/card.tsx` (`StatCardProps`, `StatCard`)
  - `packages/ui/src/components/payments/payment-qr-panel.tsx` (`PaymentQrPanel`)
- **Steps:**
  1. Add optional `numClassName?: string` to `StatCardProps` and merge into `cn(...)` on the value `div`.
  2. In `PaymentQrPanel`, add `nowrap?: boolean` on the `amount` row, replace `size-64` with `aspect-square w-64 max-w-full`, add `flex-wrap` to `<dl>` rows and `<dd>`, keep `whitespace-nowrap` on amount and `min-w-0 break-words` on other values, add `shrink-0 whitespace-nowrap` to copy buttons.
- **Success criteria:** Zero visual change at `>= 375px` for normal strings; safe shrinking/wrapping at `320px`.
- **Verify:** `pnpm --filter @teacher-os/ui test -- src/components/payments/payment-qr-panel.test.tsx` exits 0 and prints `passed`.

### Task 1.3 — Update teacher invoice detail, student tuition list, and student invoice detail
- **Goal:** Prevent mid-number wrapping and horizontal overflow at `320px` and `375px` while keeping `>= 640px` unchanged.
- **Target files and symbols:**
  - `apps/web/src/routes/_auth/tuition/$invoiceId.tsx` (`InvoiceDetailContent`)
  - `apps/student/src/components/overview/tuition-list.tsx` (`MiniStat`, `TuitionList`)
  - `apps/student/src/routes/_auth/tuition/$invoiceId.tsx` (`StudentTuitionDetailView`)
- **Steps:**
  1. Teacher `$invoiceId.tsx`: `min-w-0` on left column, `grid grid-cols-1 gap-4 sm:grid-cols-3` + `data-testid="invoice-stat-tiles"`, `numClassName="max-sm:whitespace-nowrap"` on all 3 `StatCard`s, `whitespace-nowrap font-mono tabular-nums` on transaction amount cell.
  2. Student `tuition-list.tsx`: `<section>` `p-4 sm:p-6`, stat wrapper `flex flex-wrap gap-3 sm:grid sm:grid-cols-2 sm:gap-4` + `data-testid="student-tuition-stats"`, `MiniStat` card `min-w-max grow basis-[calc(50%-0.5rem)] rounded-xl border bg-card p-3 text-card-foreground shadow-sm sm:min-w-0 sm:basis-auto sm:p-4`, value `whitespace-nowrap font-medium font-mono text-base tabular-nums leading-none sm:text-lg` (remove `break-words`), wrap-safe invoice rows keeping `"Đã nhận ... / ..."` in a single `<span>`.
  3. Student `$invoiceId.tsx`: wrapper `px-0 py-2 sm:p-6`, `<h1>` with space outside `<span className="whitespace-nowrap tabular-nums">· ...đ</span>`, stat wrapper and both tiles matching `TuitionList`.
- **Success criteria:** All unit tests pass, Biome and TypeScript checks pass.
- **Verify:** `pnpm --filter @teacher-os/ui test && pnpm --filter web test && pnpm --filter student test && pnpm exec biome check . && pnpm check-types` exits 0.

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
