# Phase 2 — Web Global staleTime 60s, Invalidations & HttpError

## Goal
Đổi global `staleTime` của `apps/web` từ `Infinity` → `60_000`, pin `Infinity` ở `kernelQueryOptions` và `0` ở `invoicePaymentQueryOptions`, vá bug màn trắng `/placement-test` sau >60s, bỏ `staleTime: 0` cho 3 query phụ kèm invalidation đầy đủ, và chuẩn hoá `HttpError` ở 5 repo còn lại.

## Target files and symbols
- `apps/web/src/lib/repos/kernel.ts`: `kernelQueryOptions`, `isVocabProgressAffectingAction`
- `apps/web/src/lib/query-client.ts` & `query-client.test.ts`: `createKernelQueryClient`
- `apps/web/src/routes/_auth/placement-test/index.tsx` & `index.test.tsx`
- `apps/web/src/lib/repos/vocab-progress.ts`, `payments.ts`, `student-placement.ts`, `bank-link.ts`, `invitations.ts`, `mcp-tokens.ts`, `exam-imports.ts`
- `apps/web/src/components/leads/placement-submission-panel.tsx`
- `apps/web/src/lib/data-provider.tsx` & `data-provider.test.tsx`
- `apps/web/src/components/modals/invoice-payment-modal.tsx`

## Verify
`pnpm --filter web exec vitest run src/lib/query-client.test.ts src/lib/data-provider.test.tsx src/lib/repos/bank-link.test.ts src/lib/repos/invitations.test.ts src/lib/repos/mcp-tokens.test.ts src/lib/repos/exam-imports.test.ts src/lib/repos/payments.test.ts src/routes/_auth/placement-test/index.test.tsx src/components/debts/billing-timeline-drawer.test.tsx src/components/vocab/vocab-progress-tab.test.tsx` exits 0.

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
