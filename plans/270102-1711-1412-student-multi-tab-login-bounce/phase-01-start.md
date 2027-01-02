---
title: "Phase 1: Session check survives other tabs"
status: completed
---

# Phase 1: Session check survives other tabs

## Goal

Tabs opened together all reach their page without visiting `/login`.

## Files

- Modify: `packages/auth/src/session-cache.ts`, `packages/auth/src/session-cache.test.ts`
- Modify: `apps/student/src/lib/auth-client.ts`, `apps/student/src/lib/query-client.ts`, `apps/student/src/lib/auth-client-storage.test.ts`
- Modify: `apps/student/src/components/class/student-shared-material-view.tsx` (2 listeners), `apps/student/src/components/class/student-material-preview.tsx` (1 listener) and one of their tests
- Modify: `apps/e2e/specs/student-auth-resilience.spec.ts`

## Tasks

### Task 1.1 — Failing tests
- Goal: the two-tab races are reproduced in `auth-client-storage.test.ts`.
- Steps: hold `get-session`, dispatch a `storage` event, run `_auth.beforeLoad`.
- Success criteria: same-student cases fail on the old code; sign-out passes before and after.
- Verify: `cd apps/student && npx vitest run src/lib/auth-client-storage.test.ts` exits non-zero with redirects to `/login`. A pass is a failure of this task.

### Task 1.2 — Session cache
- Goal: `peekSession()` and `forgetSession()` exist.
- Steps: split the data-reset lines out of `resetInternalCacheState()`; `forgetSession()` bumps `externalClearEpoch` and runs only those lines, without touching `cacheEpoch`, `latestRequestSeq`, the controller or the in-flight promise.
- Success criteria: a running check completes and is cached; no fallback to the forgotten session.
- Verify: `cd packages/auth && npx vitest run src/session-cache.test.ts` exits 0.

### Task 1.3 — Student listeners
- Goal: every listener of `ACTIVE_STUDENT_USER_KEY` ignores a same-student write.
- Steps: apply the Design section of `plan.md`.
- Success criteria: all tests of Task 1.1 pass.
- Verify: `cd apps/student && npx vitest run` exits 0.

### Task 1.4 — Two-tab browser test
- Goal: a real browser shows two tabs loading together with no `/login` visit.
- Steps: in `student-auth-resilience.spec.ts`, remove the key, hold tab A's `get-session`, open tab B until its page is visible, release tab A.
- Success criteria: tab A never navigates to `/login` (the single request is asserted by the unit test, because a slow runner may retry).
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-auth-resilience` exits 0.

### Task 1.5 — Gates
- Verify: `pnpm exec biome check .` and `pnpm check-types` exit 0.

## Rollback

Revert the commit. There is no data or schema change.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
