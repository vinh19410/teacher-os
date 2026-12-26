---
title: "Phase 2: Server Webhook & Reconcile Fallback + Past-Account Isolation"
status: todo
---

# Phase 2: Server Webhook & Reconcile Fallback + Past-Account Isolation

## Goal

Match inbound transfers missing `TKP<va>` (`subAccount`/`va` empty) when their payment code belongs to an invoice of the org linked to that source account (both webhook and `/reconcile`), prevent `past_bank_account_xids` from claiming actively linked accounts, and return the real DB `matchStatus` from `ingestTransaction`.

## Target Files & Symbols

- `apps/server/src/routes/sepay-webhooks.test.ts`
- `apps/server/src/sepay-reconcile.test.ts`
- `apps/server/src/lib/payments/ingest-transaction.ts` (`resolveScannedPaymentCode`, `resolveOrgIdByAccount`, `ingestTransaction`)
- `apps/server/src/routes/bank-link.ts` (`findOwnInvoiceCodes`, `bankLinkRoutes` `/reconcile`)

## Tasks & Steps

### Task 2.1 — TDD Red Phase: Add failing webhook and reconcile integration tests
- **Goal**: Capture every missing-TKP fallback, tenant-isolation, `invoice_paid`, glued-content, and past-account conflict case as failing tests first.
- **Target files**:
  - `apps/server/src/routes/sepay-webhooks.test.ts`
  - `apps/server/src/sepay-reconcile.test.ts`
- **Steps**:
  1. In `apps/server/src/routes/sepay-webhooks.test.ts`, update step 4 of the TKP VA test to verify: missing-TKP transfers (`subAccount: ""`) with an unpaid `orgC` invoice (`MSMY...` or `TOS...`) or glued `SEVQRTKPMMYMSMY...`/`TKPMMYTOS...` match and settle `orgC` invoices; already-paid `inv-C1` (`id: 2004`) records `unmatchedReason: "invoice_paid"` without over-crediting; `subAccount: "OTHER"`, no-code, unknown-code, and `orgA` foreign-code transfers remain skipped (0 new ledger rows).
  2. In `apps/server/src/routes/sepay-webhooks.test.ts`, add tests for: (a) two VA orgs sharing the same source account (`orgC` + `orgD`) routing no-TKP transfers strictly to the invoice owner org; (b) `past_bank_account_xids` ignoring accounts actively `status = 'linked'` by another org or the same org.
  3. In `apps/server/src/sepay-reconcile.test.ts`, extend the VA reconcile test to cover missing-TKP unpaid own invoice (`matched`), glued memos (`matched`), missing-TKP already-paid own invoice (`unmatched: 1` with `invoice_paid`), and strict skipping of no-code / unknown-code / foreign-code / other-VA; add a test confirming `/reconcile` skips `pastBankAccountXids` actively linked by another org.
- **Success criteria**: New assertions fail before implementation edits.
- **Verify**: `pnpm --filter server test src/routes/sepay-webhooks.test.ts src/sepay-reconcile.test.ts` exits non-zero with assertion failures.

### Task 2.2 — Implement `resolveScannedPaymentCode`, `resolveOrgIdByAccount` Pass 2b & Pass 3 exclusion, and real `matchStatus` return
- **Goal**: Resolve VA-org transfers missing `TKP<va>` safely by exact `invoice.payment_code` ownership, exclude actively linked accounts from `past_bank_account_xids`, and return actual DB `matchStatus`.
- **Target files**:
  - `apps/server/src/lib/payments/ingest-transaction.ts` (`resolveScannedPaymentCode`, `resolveOrgIdByAccount`, `ingestTransaction`)
- **Steps**:
  1. Export `resolveScannedPaymentCode(paymentCode, content)` using `extractPaymentCode` on the trimmed `paymentCode` field first, then `content`; remove unused `PAYMENT_CODE_RE` import.
  2. Update `resolveOrgIdByAccount` to accept `paymentCode: string | null`, compute `activeLinkedAccounts` from all `linkedRows`, add Pass 2b when `subLower === "" && accLower !== "" && input.paymentCode` to look up `SELECT org_id FROM invoice WHERE payment_code = ${input.paymentCode} LIMIT 1` and return `ownerOrgId` only if `vaOrgIds.has(ownerOrgId)`, and filter Pass 3 `candidates` against `!activeLinkedAccounts.has(acc)`.
  3. In `ingestTransaction`, pass `paymentCode: scannedCode` to `resolveOrgIdByAccount`, change `.returning({ id: paymentTransaction.id })` on the insert to `.returning({ id: paymentTransaction.id, matchStatus: paymentTransaction.matchStatus })`, and return `insertedRow.matchStatus === "matched" ? "matched" : "unmatched"`.
- **Success criteria**: Typechecks cleanly and webhook tests pass.
- **Verify**: `pnpm --filter server test src/routes/sepay-webhooks.test.ts src/lib/payments/ingest-transaction.test.ts` exits 0.

### Task 2.3 — Implement `/reconcile` own-invoice fallback (chunked for D1) & past-account active-link exclusion
- **Goal**: Allow `POST /api/bank-link/reconcile` to ingest missing-TKP transfers matching the org's own invoices and skip past accounts currently linked by another org.
- **Target files**:
  - `apps/server/src/routes/bank-link.ts` (`INVOICE_CODE_QUERY_CHUNK`, `findOwnInvoiceCodes`, `bankLinkRoutes` `/reconcile`)
- **Steps**:
  1. Import `invoice` from `@teacher-os/db/schema/invoice`, `inArray` from `drizzle-orm`, `resolveScannedPaymentCode` from `../lib/payments/ingest-transaction`, and `type SepayTransaction` from `../lib/sepay/sepay-client`.
  2. Add `findOwnInvoiceCodes(db, orgId, codes)` querying `invoice.paymentCode` in chunks of `50` (`INVOICE_CODE_QUERY_CHUNK = 50`) for D1 bind-parameter safety.
  3. In `/reconcile`, when `rawPastAccounts.length > 0`, query active `linked` accounts of other orgs (`ne(orgBankLink.orgId, ctx.orgId)`) and exclude them from `pastAccounts`.
  4. Per transaction page, when `currentAcc !== "" && currentVaCode !== ""`, collect `acc === currentAcc && va === "" && !matchesTkpVa(...)` transactions with non-null `resolveScannedPaymentCode(tx.code, tx.transactionContent)`, resolve `ownInvoiceCodes` via `findOwnInvoiceCodes`, accept `matchesCurrentByVa || matchesCurrentByOwnInvoiceCode || matchesPast`, and pass `{ saveNoCode: !matchesCurrentByOwnInvoiceCode }` to `ingestTransaction`.
- **Success criteria**: All payment server tests and ledger invariant tests pass.
- **Verify**: `pnpm --filter server test src/routes/sepay-webhooks.test.ts src/sepay-reconcile.test.ts src/lib/payments/ingest-transaction.test.ts src/bank-link.test.ts && pnpm --filter server test:ledger` exits 0.

## Todo

- [x] Task 2.1: Add failing webhook and reconcile tests
- [x] Task 2.2: Update `ingest-transaction.ts`
- [x] Task 2.3: Update `bank-link.ts` `/reconcile` and verify all payment + ledger tests pass

## Success Criteria

- All payment unit/integration tests and `test:ledger` pass with zero regressions.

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
