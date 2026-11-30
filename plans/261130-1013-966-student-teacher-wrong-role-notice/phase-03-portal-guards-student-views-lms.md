---
phase: 3
title: "Phase 3: Portal Guards, Student Views & LMS Redirects"
status: completed
priority: P1
effort: "1h"
dependencies: [1, 2]
---

# Phase 3: Portal Guards, Student Views & LMS Redirects

## Goal
Pass explicit denied areas from all portal `_auth` guards and `redirectToLoginForWrongRole`, surface `<WrongRoleNotice />` on `/onboarding` and un-shelled `<StudentErrorView />` routes, and mark foreign `returnUrl` redirects across `apps/lms`.

## Files to Create / Modify
- Modify: `apps/web/src/routes/_auth/route.tsx`, `apps/web/src/routes/_auth/route.test.ts`
- Modify: `apps/admin/src/routes/_auth/route.tsx`, `apps/admin/src/routes/_auth/route.test.ts`
- Modify: `apps/student/src/routes/_auth/route.tsx`, `apps/student/test/auth-route-guard.test.ts`
- Modify: `apps/student/src/lib/query-client.ts`, `apps/student/test/wrong-role-redirect.test.ts`
- Modify: `apps/student/src/components/overview/student-error-view.tsx`
- Modify: `apps/student/src/routes/_auth/onboarding.tsx`
- Modify: `apps/student/src/routes/_auth/index.tsx`
- Modify: `apps/student/src/components/layout/student-page-gate.tsx`
- Modify: `apps/student/src/routes/_auth/classes/$classId.tsx`
- Modify: `apps/student/src/routes/_auth/classes/$classId_.sessions.$date.tsx`
- Modify: `apps/student/test/wrong-role-loader-fallback.test.tsx`
- Create: `apps/lms/src/lib/post-auth-redirect.ts`
- Modify: `apps/lms/src/routes/index.tsx`, `apps/lms/src/routes/index.test.tsx`
- Modify: `apps/lms/src/routes/login.tsx`, `apps/lms/src/routes/login.test.tsx`
- Modify: `apps/lms/src/components/auth/sign-in-form.tsx`, `apps/lms/src/components/auth/sign-up-form.tsx`

## Tasks & Steps

### Task 3.1 — Pass `deniedArea` from portal guards and `redirectToLoginForWrongRole`
- Goal: Every cross-portal redirect from `/teacher`, `/admin`, `/student`, and `redirectToLoginForWrongRole` records its denied area.
- Target files and symbols:
  - `apps/web/src/routes/_auth/route.tsx` (lines 89 & 154) & `route.test.ts`
  - `apps/admin/src/routes/_auth/route.tsx` (line 112) & `route.test.ts`
  - `apps/student/src/routes/_auth/route.tsx` (line 47) & `apps/student/test/auth-route-guard.test.ts`
  - `apps/student/src/lib/query-client.ts` (`redirectToLoginForWrongRole`) & `apps/student/test/wrong-role-redirect.test.ts`
- Steps:
  1. Update tests first (expect `"teacher"`, `"admin"`, `"student"` in `noticeStore` / `sessionStorage`, and verify `redirectToLoginForWrongRole` sets `"student"` when redirecting from `/student/...` while leaving `null` on `/` and `/login`). Run tests to verify red phase.
  2. Update `apps/web/src/routes/_auth/route.tsx` to call `markWrongRoleNotice("teacher")`; `apps/admin/src/routes/_auth/route.tsx` to call `markWrongRoleNotice("admin")`; `apps/student/src/routes/_auth/route.tsx` (`if (role) markWrongRoleNotice("student")`); and `apps/student/src/lib/query-client.ts` (`redirectToLoginForWrongRole` calls `markWrongRoleNotice("student")` after `redirectingForWrongRole = true`).
- Success criteria: All portal guard and redirect tests pass with role-specific values.
- Verify: `pnpm --filter web test -- src/routes/_auth/route.test.ts && pnpm --filter admin test -- src/routes/_auth/route.test.ts src/components/layout/admin-shell.test.tsx && pnpm --filter student test -- test/auth-route-guard.test.ts test/wrong-role-redirect.test.ts` exits 0.

### Task 3.2 — Render `<WrongRoleNotice />` on `/onboarding` and un-shelled `<StudentErrorView />`
- Goal: Un-onboarded students and unverified/error students redirected to `/student` still see `<WrongRoleNotice />` once, without double-rendering inside `<StudentShell>`.
- Target files and symbols:
  - `apps/student/src/components/overview/student-error-view.tsx` (`StudentErrorView`)
  - `apps/student/src/routes/_auth/onboarding.tsx` (`StudentOnboardingPage`)
  - `apps/student/src/routes/_auth/index.tsx` (line 111)
  - `apps/student/src/components/layout/student-page-gate.tsx` (line 46)
  - `apps/student/src/routes/_auth/classes/$classId.tsx` (line 72)
  - `apps/student/src/routes/_auth/classes/$classId_.sessions.$date.tsx` (line 47)
  - `apps/student/test/wrong-role-loader-fallback.test.tsx`
- Steps:
  1. Add failing tests in `apps/student/test/wrong-role-loader-fallback.test.tsx` verifying:
     - `StudentOverviewPage` on `"teacher"` notice shows `"khu vực giáo viên"` after `isLoading: true -> false`.
     - `StudentOverviewPage` on `EMAIL_UNVERIFIED` (un-shelled) renders `[data-testid="wrong-role-notice"]` with `"khu vực giáo viên"` and clears `sessionStorage`.
     - `StudentOverviewPage` on `NOT_LINKED` (shelled) renders exactly 1 `[data-testid="wrong-role-notice"]`.
     - `StudentOnboardingPage` renders `[data-testid="wrong-role-notice"]` above `OnboardingWizard` when `"teacher"` is stored, preserves it while `meQuery.isLoading` is `true`, and preserves it when redirecting via `<Navigate to="/" />`.
  2. Update `StudentErrorView`: add `showWrongRoleNotice?: boolean` (default `false`), change outer container to `flex min-h-[70svh] flex-col items-center justify-center p-4`, render `{showWrongRoleNotice ? <WrongRoleNotice storageKey={WRONG_ROLE_NOTICE_STORAGE_KEY} className="w-full max-w-[480px]" /> : null}` above the card.
  3. Pass `showWrongRoleNotice` ONLY at the 5 un-shelled call sites (`index.tsx:111`, `onboarding.tsx:27`, `student-page-gate.tsx:46`, `classes/$classId.tsx:72`, `classes/$classId_.sessions.$date.tsx:47`). Do NOT pass it on `NOT_LINKED` or `overviewQuery.error`.
  4. Update `StudentOnboardingPage` (export it, change outer div to `flex min-h-screen flex-col items-center justify-center bg-background p-4 sm:p-6`, wrap `<WrongRoleNotice storageKey={WRONG_ROLE_NOTICE_STORAGE_KEY} />` + `<OnboardingWizard ... />` in `<div className="w-full max-w-[560px]">`).
- Success criteria: All tests in `wrong-role-loader-fallback.test.tsx` pass.
- Verify: `pnpm --filter student test -- test/wrong-role-loader-fallback.test.tsx` exits 0.

### Task 3.3 — Mark wrong-role notice on foreign `returnUrl` in `apps/lms`
- Goal: Signing in (or hitting `/` or `/login` while already signed in) with a valid foreign-portal `returnUrl` records `deniedArea` before redirecting.
- Target files and symbols:
  - Create: `apps/lms/src/lib/post-auth-redirect.ts` (`redirectAfterAuth`)
  - Modify: `apps/lms/src/routes/index.tsx`, `apps/lms/src/routes/login.tsx`, `apps/lms/src/components/auth/sign-in-form.tsx`, `apps/lms/src/components/auth/sign-up-form.tsx`
  - Modify: `apps/lms/src/routes/index.test.tsx`, `apps/lms/src/routes/login.test.tsx`
- Steps:
  1. Add failing tests in `apps/lms/src/routes/index.test.tsx` and `apps/lms/src/routes/login.test.tsx` asserting `WRONG_ROLE_NOTICE_STORAGE_KEY` is set on foreign `returnUrl` (auto-redirect and `SignInForm` submit) and stays `null` on same-role, external, and traversal `returnUrl`.
  2. Create `apps/lms/src/lib/post-auth-redirect.ts` exporting `redirectAfterAuth(role, returnUrl, mode)` calling `resolvePostAuthRedirectWithNotice`, `markWrongRoleNotice(deniedArea)`, and `redirectReplace`/`redirectAssign` from `@/lib/navigation` (keeping `navigation.ts` untouched so existing mocks remain valid).
  3. Wire `redirectAfterAuth` in all 4 call sites (`index.tsx`, `login.tsx`, `sign-in-form.tsx`, `sign-up-form.tsx`).
- Success criteria: `pnpm --filter lms test` passes completely.
- Verify: `pnpm --filter lms test` exits 0.

## Todo
- [x] Update portal `_auth` guards and `redirectToLoginForWrongRole` + unit tests
- [x] Update `StudentErrorView`, `/onboarding`, and 5 un-shelled call sites + unit tests
- [x] Add `redirectAfterAuth` in `apps/lms` and wire 4 call sites + unit tests
- [x] Confirm `git grep WRONG_ROLE_NOTICE_STORAGE_KEY` has no stale `"1"` guard assertions

## Success Criteria
All targeted unit test commands for `web`, `admin`, `student`, and `lms` exit 0.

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
