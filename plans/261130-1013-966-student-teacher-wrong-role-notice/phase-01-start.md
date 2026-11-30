---
phase: 1
title: "Phase 1: Auth Contract & Redirect Helper"
status: completed
priority: P1
effort: "30m"
dependencies: []
---

# Phase 1: Auth Contract & Redirect Helper

## Goal
Extend `markWrongRoleNotice` to record the denied portal area (`"teacher" | "student" | "admin"`, defaulting to `"1"`) and add `resolvePostAuthRedirectWithNotice` in `packages/auth` to detect valid foreign-portal `returnUrl` values while rejecting path traversal and open-redirect payloads.

## Files to Create / Modify
- Modify: `packages/auth/src/wrong-role-notice.ts` (`WRONG_ROLE_NOTICE_STORAGE_KEY`, `markWrongRoleNotice`)
- Modify: `packages/auth/src/wrong-role-notice.test.ts`
- Modify: `packages/auth/src/role.ts` (`parseSafeRelativeReturnUrl`, `resolvePostAuthRedirectWithNotice`, `resolvePostAuthRedirect`)
- Modify: `packages/auth/src/role.test.ts`

## Tasks & Steps

### Task 1.1 — Red-phase TDD tests for `markWrongRoleNotice` and `resolvePostAuthRedirectWithNotice`
- Goal: Write failing unit tests proving both the new area-aware storage contract and traversal-safe foreign `returnUrl` detection.
- Target files and symbols:
  - `packages/auth/src/wrong-role-notice.test.ts`
  - `packages/auth/src/role.test.ts`
- Steps:
  1. In `packages/auth/src/wrong-role-notice.test.ts`, keep the bare `markWrongRoleNotice()` test asserting `"1"` and add assertions for `markWrongRoleNotice("teacher")`, `markWrongRoleNotice("student")`, and `markWrongRoleNotice("admin")`.
  2. In `packages/auth/src/role.test.ts`, import `resolvePostAuthRedirectWithNotice` and add a `describe("resolvePostAuthRedirectWithNotice", ...)` suite covering:
     - Foreign portal paths (`("student", "/teacher")`, `("student", "/teacher/")`, `("student", "/teacher/dashboard?tab=1")`, `("student", "%2Fteacher%2Fclasses")`, `("student", "/admin/library")`, `("teacher", "/student/schedule")`, `("admin", "/teacher/leads")`) returning `{ target: roleHome, deniedArea }`.
     - Same-role paths (`("student", "/student/schedule?x=1")`) returning `{ target: "/student/schedule?x=1", deniedArea: null }`.
     - Traversal and backslash payloads (`"/student/../teacher/classes"`, `"/student/%2e%2e/admin/library"`, `"/teacher\\foo"`, `"/student/..%2f..%2fteacher"`) returning `deniedArea: null`.
     - Query with `..` on a clean foreign pathname (`("student", "/teacher/classes?note=a..b")`) returning `{ target: "/student", deniedArea: "teacher" }`.
     - External, non-portal, and empty values (`"https://evil.example/teacher"`, `"//evil.example/teacher"`, `"/teacher2/classes"`, `"/"`, `"/login"`, `"/pay/tok-1"`, `null`, `undefined`, `""`) returning `deniedArea: null`.
- Success criteria: New tests exist and fail against unmodified production files.
- Verify: `pnpm --filter @teacher-os/auth test` exits non-zero because `resolvePostAuthRedirectWithNotice` is not exported and `markWrongRoleNotice("teacher")` writes `"1"`.

### Task 1.2 — Implement `markWrongRoleNotice(deniedArea?)` and `resolvePostAuthRedirectWithNotice`
- Goal: Satisfy all Phase 1 unit tests cleanly while keeping `resolvePostAuthRedirect` backwards-compatible.
- Target files and symbols:
  - `packages/auth/src/wrong-role-notice.ts` (`markWrongRoleNotice`)
  - `packages/auth/src/role.ts` (`parseSafeRelativeReturnUrl`, `resolvePostAuthRedirectWithNotice`, `resolvePostAuthRedirect`)
- Steps:
  1. In `packages/auth/src/wrong-role-notice.ts`, import `type { AppRole } from "./role"` and change signature to `export function markWrongRoleNotice(deniedArea?: AppRole): void` writing `deniedArea ?? "1"` to `sessionStorage` inside `try/catch`.
  2. In `packages/auth/src/role.ts`, extract `parseSafeRelativeReturnUrl(returnUrl)` performing control-char check, up to 2 `decodeURIComponent` rounds, prefix/scheme checks, and **before** `new URL()` inspecting `rawPathname` (slice before `?` or `#`) for `"\\"` or `".."` segments (`hasPathTraversal`).
  3. Export `resolvePostAuthRedirectWithNotice(role, returnUrl): { target: string; deniedArea: AppRole | null }`: return `deniedArea: null` when `isPathForRole(parsed.pathname, resolvedRole)` or `hasPathTraversal` or no other role matches `isPathForRole`; otherwise return `{ target: fallback, deniedArea: foreignArea }`.
  4. Update `resolvePostAuthRedirect` to return `resolvePostAuthRedirectWithNotice(role, returnUrl).target`.
- Success criteria: All existing and new tests in `packages/auth` pass without regressions.
- Verify: `pnpm --filter @teacher-os/auth test` exits 0 and prints all tests passed.

## Todo
- [x] Add failing TDD tests in `packages/auth/src/wrong-role-notice.test.ts` and `packages/auth/src/role.test.ts`
- [x] Implement `markWrongRoleNotice(deniedArea?)` in `packages/auth/src/wrong-role-notice.ts`
- [x] Implement `resolvePostAuthRedirectWithNotice` in `packages/auth/src/role.ts`
- [x] Verify `pnpm --filter @teacher-os/auth test` passes

## Success Criteria
`pnpm --filter @teacher-os/auth test` exits 0 with all existing and new tests passing.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
