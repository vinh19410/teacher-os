---
phase: 2
title: "Phase 2: Auth Core (packages/auth) & Server Integration Tests"
status: completed
priority: P1
dependencies: [1]
---

# Phase 2: Auth Core (`packages/auth`) & Server Integration Tests

## Goal

Implement dual session policy (`rememberMe: true` = 400-day sliding every 24h; `rememberMe: false`/omitted = 30-day sliding every 24h) across Email/Password and Google OAuth in `@teacher-os/auth` with full concurrency, `cookiePrefix`, `linkSocial`, and revocation safety, verified TDD-first against real `better-auth` + `libsql` + Hono `apps/server`.

## Files to Create / Modify

- Modify: `packages/auth/src/role.ts`
- Modify: `packages/auth/src/index.ts`
- Modify: `packages/auth/src/auth-session-lifetime.test.ts`
- Modify: `apps/server/src/auth-roundtrip.test.ts`
- Modify: `apps/server/src/cookie-prefix.test.ts`

## Tasks & Steps

### Task 2.1 — Add failing TDD tests for `rememberMe` lifetime, OAuth, sliding refresh, revocation, and cookie prefix (Red Phase)
- **Goal:** Specify every contract for `rememberMe: true` vs `false` vs omitted before editing `packages/auth/src/`.
- **Target files and symbols:** `packages/auth/src/auth-session-lifetime.test.ts`, `apps/server/src/auth-roundtrip.test.ts`, `apps/server/src/cookie-prefix.test.ts`.
- **Steps:**
  1. In `packages/auth/src/auth-session-lifetime.test.ts`, add tests importing `REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS` from `./index`:
     - Constant equals `400 * 24 * 60 * 60` (`34_560_000`).
     - Email sign-in with `rememberMe: true` (both unified LMS origin and standalone teacher origin): 1 `session_token` cookie with `Max-Age=34560000`, no `dont_remember`, DB `rememberMe === true` and `expiresAt ≈ now + 400d`.
     - Email sign-in with `rememberMe: false` and with omitted `rememberMe`: 1 `session_token` cookie with `Max-Age=2592000`, no `dont_remember`, DB `rememberMe === false` and `expiresAt ≈ now + 30d`.
     - Google OAuth (`/sign-in/social` -> `/callback/google`) with `additionalData: { rememberMe: true }` vs `false` vs string `"true"`: 302 clears `state` cookie + emits single `session_token` with `Max-Age=34560000` (when boolean `true`) or `2592000` (otherwise).
     - Sliding refresh on `rememberMe: true`: `< 24h` emits 0 `Set-Cookie` and 0 DB updates; `> 24h` (2d back) AND Day 375 (25d remaining) both extend DB + JSON `session.expiresAt` to `~400d` and emit 1 `Set-Cookie` (`Max-Age=34560000`).
     - `?disableRefresh=true` and `auth.api.getSession({ query: { disableRefresh: true } })` do not mutate DB `expiresAt` or emit `Set-Cookie`.
     - `sign-out` and `reset-password` immediately revoke `rememberMe: true` sessions.
     - Concurrent `Promise.all` sign-ins (`true` and `false`) do not leak across requests.
     - Role mismatch on standalone origin still rejects `rememberMe: true` with 403 `ROLE_MISMATCH` and 0 sessions created.
  2. In `apps/server/src/auth-roundtrip.test.ts`, add test verifying `rememberMe: true` -> `/api/kernel` past 24h does not mutate DB -> `/api/auth/get-session` slides to ~400d and emits `Max-Age=34560000`.
  3. In `apps/server/src/cookie-prefix.test.ts`, add test verifying `cookiePrefix: "teacheros-staging"` + `https://` + `rememberMe: true` emits exactly 1 `__Secure-teacheros-staging.session_token=...` header with `Max-Age=34560000`.
  4. Run `pnpm --filter @teacher-os/auth test` to confirm Red state.
- **Success criteria:** Tests fail specifically because `REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS` and remember-me logic are not yet implemented.
- **Verify:** `pnpm --filter @teacher-os/auth exec vitest run src/auth-session-lifetime.test.ts` exits non-zero (Red state).

### Task 2.2 — Implement `rememberMe` state, hooks, and cookie replacement in `@teacher-os/auth` (Green Phase)
- **Goal:** Implement the complete, concurrency-safe dual session lifecycle in `packages/auth/src/role.ts` and `packages/auth/src/index.ts`.
- **Target files and symbols:** `packages/auth/src/role.ts` (`OAUTH_REMEMBER_ME_STATE_KEY`), `packages/auth/src/index.ts` (`REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS`, `createAuth`).
- **Steps:**
  1. Export `export const OAUTH_REMEMBER_ME_STATE_KEY = "rememberMe";` from `packages/auth/src/role.ts`.
  2. In `packages/auth/src/index.ts`, export `export const REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 400;`.
  3. Inside `createAuth`:
     - Add `const emailSignInRememberMe = new WeakMap<object, boolean>();` + `getRememberMeRequestKey(ctx)` null-safe helper + `readOAuthRememberMe()` + `isRefreshDisabled(val)` + `replaceSessionTokenCookie(ctx, token, maxAgeSeconds)` helper (resolving `ctx.context.authCookies.sessionToken`, preserving non-session cookies via `getSetCookie()`, stripping `expires` before `ctx.setSignedCookie`).
     - Configure `session.additionalFields.rememberMe = { type: "boolean", required: false, defaultValue: false, input: false }`.
     - Update `hooks.before`:
       - On `/sign-in/email`: capture `body.rememberMe === true` in `emailSignInRememberMe`, rewrite `body.rememberMe = true` in returned context so Better-Auth never issues `dont_remember`.
       - On `/sign-in/social`: stamp `[OAUTH_REMEMBER_ME_STATE_KEY]: extra[OAUTH_REMEMBER_ME_STATE_KEY] === true` alongside `[OAUTH_APP_STATE_KEY]`.
     - Add `hooks.after`:
       - On `/sign-in/email`: delete WeakMap key in all cases; if `newSession?.session?.rememberMe === true`, call `replaceSessionTokenCookie`.
       - On `/callback/:id`: if `newSession?.session?.rememberMe === true`, call `replaceSessionTokenCookie` (safe no-op for `linkSocial`).
       - On `/get-session`: skip if `isRefreshDisabled(ctx.query?.disableRefresh)`; guard `returned` has `session.token` string, `session.rememberMe === true`, finite `expiresAtMs > now`; if `expiresAtMs - 400d + 24h <= now`, call `ctx.context.internalAdapter.updateSession(token, { expiresAt: nextExpiresAt })`, abort if `!updated`, else update `returned.session.expiresAt = nextExpiresAt` and call `replaceSessionTokenCookie`.
     - Fix `databaseHooks.session.create.before`: invert `if (!(await isUnifiedContext(ctx))) { /* role check */ }` so unified origins ALSO reach the `rememberMe` logic below! Read & delete `emailSignInRememberMe` on `/sign-in/email`, or `readOAuthRememberMe()` on `/callback/:id`, returning `{ data: { ...session, rememberMe: true, expiresAt: new Date(Date.now() + REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS * 1000) } }` when true else `{ data: { ...session, rememberMe: false } }`.
- **Success criteria:** All `@teacher-os/auth` and server integration tests pass with zero type errors.
- **Verify:** `pnpm --filter @teacher-os/auth exec tsc --noEmit && pnpm --filter @teacher-os/auth test && pnpm --filter server exec vitest run src/auth-roundtrip.test.ts src/auth-role-roundtrip.test.ts src/cookie-prefix.test.ts src/session-assume-verified.test.ts` exits 0.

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
