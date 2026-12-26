---
phase: 1
title: "Phase 1: De-flake LMS Auth Unit Tests"
status: completed
priority: P1
effort: 30m
dependencies: []
---

# Phase 1: De-flake LMS Auth Unit Tests

## Goal
Eliminate async/render race conditions in `apps/lms/src/routes/login.test.tsx` and `apps/lms/src/routes/verify-email.test.tsx` by waiting on observable post-await DOM/toast outcomes instead of pre-await mock invocations.

## Files to Create / Modify
- Modify: `apps/lms/src/routes/login.test.tsx`
- Modify: `apps/lms/src/routes/verify-email.test.tsx`

## Tests Before
1. Baseline reproduction already verified: `pnpm --filter lms exec vitest run src/routes/login.test.tsx src/routes/verify-email.test.tsx` (17 tests pass locally; CI job `142885333985` failed at `apps/lms/src/routes/login.test.tsx:228`).
2. Audit confirmed `apps/lms/src/routes/login.test.tsx:257-260` (`EMAIL_ALREADY_VERIFIED`) already awaits post-await `navMock.redirectReplace("/")`, whereas lines `222-228`, `327-331`, `358-362` and `apps/lms/src/routes/verify-email.test.tsx:115-121` synchronize only on pre-await mock calls.

## Tasks & Steps

### Task 1.1 — Fix resend-verification and missing-session-cookie tests in `login.test.tsx`
- **Goal:** Ensure all async auth tests in `apps/lms/src/routes/login.test.tsx` wait for post-await DOM/toast side effects before asserting or completing.
- **Target files and symbols:**
  - `apps/lms/src/routes/login.test.tsx` (imports; tests at lines `194-229`, `311-332`, and `334-363`).
  - Reference components: `BlockedAccountCard.handleResendVerification` (`apps/lms/src/components/auth/blocked-account-card.tsx:47-77`), `SignInForm` (`apps/lms/src/components/auth/sign-in-form.tsx:44-58`), `SignUpForm` (`apps/lms/src/components/auth/sign-up-form.tsx:49-65`).
- **Steps:**
  1. In `apps/lms/src/routes/login.test.tsx`, import `toast` from `"sonner"` in sorted order (between `import type { ReactNode } from "react";` and `import { afterEach, ... } from "vitest";`).
  2. In `"shows resend verification button in blocked state for TEACHER_EMAIL_UNVERIFIED"` (`apps/lms/src/routes/login.test.tsx:222-228`), replace `await waitFor(() => { expect(authMock.sendVerificationEmail)... }); expect(screen.getByText(...)).toBeDefined();` with:
     - `expect(await screen.findByText(/Đã gửi lại email xác thực/i)).toBeDefined();`
     - `expect(authMock.sendVerificationEmail).toHaveBeenCalledWith({ email: "teacher@example.com", callbackURL: `${window.location.origin}/verify-email?verified=ok` });`
  3. In `"surfaces a session error and does not redirect when sign-in returns role without a live session cookie"` (`apps/lms/src/routes/login.test.tsx:327-329`), add inside the existing `waitFor` block alongside `expect(authMock.getSession).toHaveBeenCalledTimes(1)`:
     - `expect(toast.error).toHaveBeenCalledWith("Không thể khởi tạo phiên đăng nhập. Vui lòng thử lại.");`
     - `expect((screen.getByRole("button", { name: /Tiếp tục với Google/i }) as HTMLButtonElement).disabled).toBe(false);`
     - `expect((screen.getByRole("button", { name: "Đăng nhập" }) as HTMLButtonElement).disabled).toBe(false);`
     <!-- Updated: Red-Team Review - assert post-finally DOM state so waitFor does not resolve before onSubmittingChange(false) & isSubmitting=false commit -->
  4. In `"surfaces a session error and does not redirect when sign-up returns role without a live session cookie"` (`apps/lms/src/routes/login.test.tsx:358-360`), add inside the existing `waitFor` block alongside `expect(authMock.getSession).toHaveBeenCalledTimes(1)`:
     - `expect(toast.error).toHaveBeenCalledWith("Tài khoản đã tạo nhưng chưa thể bắt đầu phiên đăng nhập. Vui lòng đăng nhập lại.");`
     - `expect((screen.getByRole("button", { name: /Tiếp tục với Google/i }) as HTMLButtonElement).disabled).toBe(false);`
     - `expect((screen.getByRole("button", { name: "Tạo tài khoản học viên" }) as HTMLButtonElement).disabled).toBe(false);`
     <!-- Updated: Red-Team Review - assert post-finally DOM state so waitFor does not resolve before onSubmittingChange(false) & isSubmitting=false commit -->
- **Success criteria:** Every assertion waits for the post-await UI/toast commit before continuing; no negative assertion or test cleanup races with `onSubmittingChange?.(false)` or `setResendStatus("sent")`.
- **Verify:** `pnpm --filter lms exec vitest run src/routes/login.test.tsx` exits `0` with `15 passed`.

### Task 1.2 — Fix identical resend-verification race in `verify-email.test.tsx`
- **Goal:** Eliminate the same pre-await `sendVerificationEmail` vs `setResendStatus("sent")` race in `apps/lms/src/routes/verify-email.test.tsx`.
- **Target files and symbols:**
  - `apps/lms/src/routes/verify-email.test.tsx` (imports at lines `3-9`; test `"allows resending verification email when link fails for signed-in unverified user"` at lines `95-122`).
  - Reference component: `VerifyEmailView.handleResend` (`apps/lms/src/components/auth/verify-email-view.tsx:44-71`).
- **Steps:**
  1. In `apps/lms/src/routes/verify-email.test.tsx:115-121`, replace `await waitFor(() => { expect(authMock.sendVerificationEmail)... }); expect(screen.getByText(/Đã gửi lại — kiểm tra hộp thư/i)).toBeDefined();` with:
     - `expect(await screen.findByText(/Đã gửi lại — kiểm tra hộp thư/i)).toBeDefined();`
     - `expect(authMock.sendVerificationEmail).toHaveBeenCalledWith({ email: "unverified@example.com", callbackURL: `${window.location.origin}/verify-email?verified=ok` });`
  2. Remove the now-unused `waitFor` import from `@testing-library/react` at line `8`.
- **Success criteria:** `verify-email.test.tsx` awaits the rendered `role="status"` text and passes Biome unused-import checks.
- **Verify:** `pnpm --filter lms exec vitest run src/routes/verify-email.test.tsx` exits `0` with `2 passed`.

### Task 1.3 — Run 50-iteration stability gate and full `lms` suite
- **Goal:** Prove `login.test.tsx` and `verify-email.test.tsx` pass 50 consecutive executions without flakes or warnings.
- **Target files and symbols:** `apps/lms/src/routes/login.test.tsx`, `apps/lms/src/routes/verify-email.test.tsx`.
- **Steps:**
  1. Confirm `node -v` prints `v24.*`.
  2. Run the 50-iteration loop via `ak host gate --`.
  3. Run `ak host gate -- pnpm --filter lms test` once across all `apps/lms` tests.
- **Success criteria:** 50/50 iterations pass and full `apps/lms` tests pass with zero warnings.
- **Verify:**
  - `ak host gate -- bash -c 'set -o pipefail; for i in $(seq 1 50); do out=$(pnpm --filter lms exec vitest run src/routes/login.test.tsx src/routes/verify-email.test.tsx 2>&1) || { echo "$out"; echo "FAIL on iteration $i"; exit 1; }; if printf "%s" "$out" | grep -q "not wrapped in act"; then echo "$out"; echo "ACT WARNING on iteration $i"; exit 1; fi; done; echo "50/50 PASSED (0 act warnings)"'` exits `0` and prints `50/50 PASSED (0 act warnings)`.
  - `ak host gate -- pnpm --filter lms test` exits `0`.
  <!-- Updated: Red-Team Review - capture stderr and fail on any React act(...) warning across all 50 iterations -->

## Refactor
No production code changes in Phase 1; only test synchronization improvements in `apps/lms`.

## Tests After
- 50/50 consecutive runs of `src/routes/login.test.tsx` + `src/routes/verify-email.test.tsx`.
- Full `apps/lms` unit test run (`pnpm --filter lms test`).

## Regression Gate
- `ak host gate -- pnpm --filter lms test` exits `0`.
- `ak host gate -- pnpm exec biome check apps/lms/src/routes/login.test.tsx apps/lms/src/routes/verify-email.test.tsx` exits `0`.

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
