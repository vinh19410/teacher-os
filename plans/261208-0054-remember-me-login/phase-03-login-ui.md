---
phase: 3
title: "Phase 3: Login UI Across All 4 Portals + Unit & Targeted E2E Tests"
status: completed
priority: P1
dependencies: [2]
---

# Phase 3: Login UI Across All 4 Portals + Unit & Targeted E2E Tests

## Goal

Add the Remember Me / Ghi nhớ đăng nhập checkbox (default `true`) synced across Email/Password and Google OAuth on all 4 portals (`apps/lms`, `apps/web`, `apps/student`, `apps/admin`), preserving `grid gap-4` spacing, focus accessibility, and existing tests, and verify with unit tests and targeted single E2E specs.

## Files to Create / Modify

- Modify: `apps/lms/src/routes/login.tsx`
- Modify: `apps/lms/src/components/auth/google-oauth-button.tsx`
- Modify: `apps/lms/src/components/auth/sign-in-form.tsx`
- Modify: `apps/lms/src/routes/login.test.tsx`
- Modify: `apps/web/src/routes/login.tsx`
- Modify: `apps/web/src/components/google-oauth-button.tsx`
- Modify: `apps/web/src/components/sign-in-form.tsx`
- Modify: `apps/web/src/components/sign-in-form.test.tsx`
- Modify: `apps/web/src/components/login-return-url.test.tsx`
- Modify: `apps/student/src/routes/login.tsx`
- Modify: `apps/student/src/components/auth/google-oauth-button.tsx`
- Modify: `apps/student/src/components/auth/sign-in-form.tsx`
- Modify: `apps/student/test/login.test.tsx`
- Modify: `apps/student/test/login-route.test.tsx`
- Modify: `apps/admin/src/routes/login.tsx`
- Modify: `apps/admin/src/components/auth/google-oauth-button.tsx`
- Modify: `apps/admin/src/components/auth/sign-in-form.tsx`
- Modify: `apps/admin/src/components/auth/auth-forms.test.tsx`
- Modify: `apps/e2e/specs/signin-validation.spec.ts`

## Tasks & Steps

### Task 3.1 — Wire lifted `rememberMe` state (default `true`) and checkbox across `lms`, `web`, `student`, `admin`
- **Goal:** Every portal's `/login` route owns `rememberMe` state (`useState(true)`) and passes it to both `GoogleOAuthButton` (`additionalData: { rememberMe }`) and `SignInForm` (`rememberMe`, `onRememberMeChange`, `authClient.signIn.email({ ..., rememberMe })`).
- **Target files and symbols:** `routes/login.tsx`, `google-oauth-button.tsx`, `sign-in-form.tsx` in `apps/lms`, `apps/web`, `apps/student`, `apps/admin`.
- **Steps:**
  1. In each `google-oauth-button.tsx`, accept optional `rememberMe?: boolean` (`rememberMe = true`), and include `additionalData: { rememberMe }` in `authClient.signIn.social({ ... })`.
  2. In each `sign-in-form.tsx`, accept optional `rememberMe?: boolean` and `onRememberMeChange?: (next: boolean) => void` with internal state fallback `useState(true)` so standalone renders default to `true`. Render native `<input type="checkbox">` inside `<label>` right before `<SubmitButton />` (using `id="signin-remember-me"` / `"Ghi nhớ đăng nhập"` on `lms`/`student`/`admin`, and `id="si-remember-me"` / `"Remember me"` on `web`), with `focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50`, `accent-primary`, `min-h-6` label touch row, and `disabled={isSubmitting || signedIn}`. Pass `rememberMe: isRememberMe` to `authClient.signIn.email`.
  3. In each `/login` route (`apps/lms`, `apps/web`, `apps/student`, `apps/admin`), add `const [rememberMe, setRememberMe] = useState(true);` and pass `rememberMe={rememberMe}` to `<GoogleOAuthButton>` and `rememberMe={rememberMe} onRememberMeChange={setRememberMe}` to `<SignInForm>`.
- **Success criteria:** All 4 portals render the checkbox checked by default inside `#panel-signin` (`grid gap-4`) and forward `rememberMe` on both Email/Password and Google OAuth sign-in.
- **Verify:** `pnpm exec turbo run test --concurrency=2 --filter=@teacher-os/auth --filter=lms --filter=web --filter=student --filter=admin` exits 0 after Task 3.2 updates the strict test assertions.

### Task 3.2 — Update unit tests and targeted E2E specs for `rememberMe` checkbox & session lifetime
- **Goal:** Cover default checked state, toggling `false`, Google OAuth `additionalData`, and real E2E cookie `Max-Age=34560000` vs `Max-Age=2592000` + sign-out cleanup.
- **Target files and symbols:** `apps/lms/src/routes/login.test.tsx`, `apps/web/src/components/sign-in-form.test.tsx`, `apps/web/src/components/login-return-url.test.tsx`, `apps/student/test/login.test.tsx`, `apps/student/test/login-route.test.tsx`, `apps/admin/src/components/auth/auth-forms.test.tsx`, `apps/e2e/specs/signin-validation.spec.ts`.
- **Steps:**
  1. Update existing exact payload assertions in `apps/lms/src/routes/login.test.tsx` and `apps/e2e/specs/signin-validation.spec.ts` to include `rememberMe: true` / `additionalData: { rememberMe: true }`.
  2. Add unit tests across `lms`, `web`, `student`, `admin` asserting the checkbox renders checked by default and unchecking passes `rememberMe: false` to both `signIn.email` and `signIn.social`.
  3. In `apps/e2e/specs/signin-validation.spec.ts` (or a small dedicated case inside it), verify real API/DB behavior on `/login`: checked emits `Max-Age=34560000`, unchecked emits `Max-Age=2592000`, and signing out clears the session.
  4. Run unit tests and ONLY the targeted E2E specs (`signin-validation.spec.ts`, `auth-form-spacing.spec.ts`, `login.smoke.spec.ts`) with ports `8100-8105`.
- **Success criteria:** Unit test suite and targeted E2E specs pass completely.
- **Verify:** `pnpm exec turbo run test --concurrency=2 --filter=@teacher-os/auth --filter=lms --filter=web --filter=student --filter=admin` and `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/signin-validation.spec.ts specs/auth-form-spacing.spec.ts specs/login.smoke.spec.ts` both exit 0.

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
