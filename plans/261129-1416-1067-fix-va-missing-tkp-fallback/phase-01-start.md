---
title: "Phase 1: Glued Memo Extraction & TKP VA Matching"
status: todo
---

# Phase 1: Glued Memo Extraction & TKP VA Matching

## Goal

Extract `MSMY` and legacy `TOS` payment codes when banks glue `SEVQR` and/or `TKP<va>` prefixes, and update `matchesTkpVa` to accept glued `SEVQR` with a full-code lookahead boundary.

## Target Files & Symbols

- `packages/api/src/lib/payment-code.test.ts` (`describe("extractPaymentCode")`)
- `packages/api/src/lib/vietqr.test.ts` (`describe("TKP VA helpers")`)
- `packages/api/src/lib/payment-code.ts` (`GLUED_PREFIX_CODE_RE`, `extractPaymentCode`)
- `packages/api/src/lib/vietqr.ts` (`matchesTkpVa`)

## Tasks & Steps

### Task 1.1 — TDD Red Phase: Add failing unit tests for glued prefixes and VA lookahead boundaries
- **Goal**: Prove existing `extractPaymentCode` and `matchesTkpVa` fail on `SEVQRTKPMMYMSMY…`, `TKPMMYTOS…`, `SEVQRTKPMMYTOS…`, `SEVQRMSMY…`, `SEVQRTOS…`, and short-VA collision boundary `TKPMMTOSHIBA123`.
- **Target files**:
  - `packages/api/src/lib/payment-code.test.ts` (`describe("extractPaymentCode")`)
  - `packages/api/src/lib/vietqr.test.ts` (`describe("TKP VA helpers")`)
- **Steps**:
  1. In `packages/api/src/lib/payment-code.test.ts`, add positive cases (`SEVQRTKPMMYMSMY7K2M9QXA`, `TKPMMYTOS7K2M9QXA`, `SEVQRTKPMMYTOS7K2M9QXA`, `SEVQRMSMY7K2M9QXA`, `SEVQRTOS7K2M9QXA`, `MBVCB.12345.SEVQRTKPMMYMSMY7K2M9QXA.CT`, `TKP1MSMY7K2M9QXA`) and negative boundary cases (`XSEVQRTKPMMYMSMY7K2M9QXA`, `SEVQRTKPMMYMSMY7K2M9QXA1`, `TKPMMYTOSHIBA123`).
  2. In `packages/api/src/lib/vietqr.test.ts`, add positive cases (`SEVQRTKPMMYMSMY7K2M9QXA`, `SEVQRTKPMMY MSMY7K2M9QXA`, `TKPMMYTOS7K2M9QXA`, `SEVQRTKPMMYTOS7K2M9QXA`, `IBFT SEVQRTKPMMYMSMY7K2M9QXA`) and negative boundary cases (`XSEVQRTKPMMYMSMY7K2M9QXA`, `TKPMMTOSHIBA123` with `vaCode: "MM"`, `TKPMMMSMY7K2M9QXA1` with `vaCode: "MM"`, `MSMY7K2M9QXA` with `vaCode: "MMY"`).
- **Success criteria**: New unit test cases exist in both test files and fail before implementation edits.
- **Verify**: `pnpm --filter @teacher-os/api test src/lib/payment-code.test.ts src/lib/vietqr.test.ts` exits non-zero with assertion failures.

### Task 1.2 — Implement `GLUED_PREFIX_CODE_RE` and `matchesTkpVa` lookahead hardening
- **Goal**: Pass all glued-memo extraction and TKP VA matching tests without breaking existing boundaries.
- **Target files**:
  - `packages/api/src/lib/payment-code.ts` (`GLUED_PREFIX_CODE_RE`, `extractPaymentCode`)
  - `packages/api/src/lib/vietqr.ts` (`matchesTkpVa`)
- **Steps**:
  1. In `packages/api/src/lib/payment-code.ts`, replace `GLUED_TKP_MSMY_RE` with `GLUED_PREFIX_CODE_RE = /(?:^|[^A-Z0-9])(?:SEVQR(?:TKP[A-Z0-9]{1,20})?|TKP[A-Z0-9]{1,20})((?:MSMY|TOS)[0-9A-HJKMNP-TV-Z]{8})(?=$|[^A-Z0-9])/i;` and use it inside `extractPaymentCode`.
  2. In `packages/api/src/lib/vietqr.ts`, update `contentRe` inside `matchesTkpVa` to ``new RegExp(`(?:^|[^A-Z0-9])(?:SEVQR)?${escaped}(?=$|[^A-Z0-9]|(?:MSMY|TOS)[0-9A-HJKMNP-TV-Z]{8}(?=$|[^A-Z0-9]))`, "i")``.
- **Success criteria**: Both test files pass with 0 failures.
- **Verify**: `pnpm --filter @teacher-os/api test src/lib/payment-code.test.ts src/lib/vietqr.test.ts` exits 0 and prints `Test Files  2 passed (2)`.

## Todo

- [x] Task 1.1: Add failing unit tests for glued prefixes and VA lookahead
- [x] Task 1.2: Update `extractPaymentCode` and `matchesTkpVa` and verify tests pass

## Success Criteria

- `pnpm --filter @teacher-os/api test src/lib/payment-code.test.ts src/lib/vietqr.test.ts` passes all tests.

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
