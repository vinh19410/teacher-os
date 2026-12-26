---
title: "Remember Me / Ghi nhớ đăng nhập cho Email/Password và Google OAuth"
description: "Thêm tùy chọn Ghi nhớ đăng nhập (bật mặc định) cho cả Email/Password và Google OAuth trên toàn bộ 4 cổng đăng nhập: giữ 30 ngày khi bỏ chọn và duy trì 400 ngày gia hạn trượt 24h (không hết hạn tới khi đăng xuất hoặc đổi mật khẩu) khi chọn."
status: completed
priority: P1
tags: [auth, ui, db, server, better-auth]
created: 2026-12-08
---

# Remember Me / Ghi nhớ đăng nhập

## Locked Scope & Non-Goals

### In Scope
- **Dual session lifetime policy (`packages/db`, `packages/auth`, `apps/server`):**
  - `rememberMe: true` (checked by default on login UI): **400-day** DB `expires_at` (`34_560_000s`, RFC 6265bis browser max) + cookie `Max-Age=34560000`, sliding-refreshed every **24 hours** (`86_400s`) via `GET /api/auth/get-session` until explicit `signOut` or `resetPassword`.
  - `rememberMe: false` (unchecked) or omitted (`sign-up/email`, `verify-email` auto-sign-in, legacy API callers, existing D1 rows): **30-day** DB `expires_at` (`2_592_000s`) + cookie `Max-Age=2592000`, sliding-refreshed every 24h (never triggers Better-Auth's built-in 1-day `dont_remember` session cookie).
  - Non-auth `/api/*` callers via `getSessionUser` preserve `query: { disableRefresh: true }`.
- **UI across all 4 login apps (`apps/lms`, `apps/web`, `apps/student`, `apps/admin`):**
  - Native accessible checkbox (`checked` by default) lifted to `/login` route state and forwarded to both `SignInForm` (`rememberMe`) and `GoogleOAuthButton` (`additionalData: { rememberMe }`).
  - Vietnamese label `"Ghi nhớ đăng nhập"` on `lms`, `student`, `admin`; English `"Remember me"` on `web` (matching `apps/web/src/components/sign-in-form.tsx`).
- **Docs, Changelog, Visual Verification & Dual-Stage `--both` Ship (`develop` → `main`):**
  - Update `docs/auth-signin/*`, `CHANGELOG.md`, capture 3-viewport + light/dark POT screenshots, ship Beta PR to `develop`, then clean release branch to `main` (bundling #1212/`a63e6eeb` prerequisite + byte-identical `0127_session_remember_me.sql` with `main`-compatible Drizzle journal/snapshot).

### Explicit Non-Goals
- Do NOT enable `session.cookieCache` (preserve instant revocation on `signOut`, password reset, and role/allowlist checks).
- Do NOT change 1h expiry of `emailVerification.expiresIn` or `resetPasswordTokenExpiresIn`, or `revokeSessionsOnPasswordReset: true`.
- Do NOT add Remember Me checkbox to `SignUpForm`.
- Do NOT alter `linkSocial` behavior (`apps/web/src/components/profile/google-link-card.tsx`).
- Do NOT run full E2E locally (per `AGENTS.md`; run only targeted specs locally, full 6-shard E2E runs on GitHub Actions for `main`).

## Acceptance Criteria

- [x] `packages/db`: `session` table has `remember_me` (`integer DEFAULT false NOT NULL`) via migration `0127_session_remember_me.sql` (with `_journal.json` `when > 1796660935839`), verified by `session-remember-me-migration.test.ts` and `readiness.test.ts`.
- [x] `packages/auth`: Email/Password AND Google OAuth sign-in support `rememberMe: true` (400d cookie `Max-Age=34560000` + DB `expiresAt`) and `rememberMe: false` (30d cookie `Max-Age=2592000` + DB `expiresAt`), with zero `dont_remember` cookies, safe `isUnifiedContext` ordering, WeakMap per-request isolation, `cookiePrefix` safety, 24h sliding refresh on `GET /api/auth/get-session` (including Day 375 recovery & concurrent `signOut` guard), and instant revocation on `signOut` / `resetPassword`.
- [x] `apps/lms`, `apps/web`, `apps/student`, `apps/admin`: Checkbox defaults to `true` on `/login`, toggles both Email/Password and Google OAuth payloads, preserves `grid gap-4` spacing, keyboard focus ring, and 320px/375px/768px/1440px light+dark usability.
- [x] Tests, docs (`docs/auth-signin/*`), `CHANGELOG.md`, local gates (`biome check`, `check-types`, unit tests, targeted E2E specs, `pnpm build`, `test:ci-workflow`, `test:topology-drift`), and local code review pass.
- [ ] Shipped via `--both`: Beta PR merged to `develop` & `deploy-staging.yml` green, then clean Stable release PR (including #1212 foundation + byte-identical `0127_session_remember_me.sql`) merged to `main` & `deploy.yml` green, plus POT comment posted on the GitHub issue.

## Phases

| Phase | Title | Status | File |
|---|---|---|---|
| 1 | DB Schema & Migration `0127_session_remember_me` | completed | [phase-01-db-migration.md](./phase-01-db-migration.md) |
| 2 | Auth Core (`packages/auth`) & Server Integration Tests | completed | [phase-02-auth-core.md](./phase-02-auth-core.md) |
| 3 | Login UI Across All 4 Portals + Unit & Targeted E2E Tests | completed | [phase-03-login-ui.md](./phase-03-login-ui.md) |
| 4 | Docs, Visual POT, Local Gates & Dual-Stage Ship | completed | [phase-04-docs-e2e-and-dual-ship.md](./phase-04-docs-e2e-and-dual-ship.md) |

## Validation Log

### Session — 2026-12-08
- Verified `better-auth@1.7.16` behavior empirically against in-memory `@libsql/client` + migrations:
  - Confirmed Better-Auth's built-in `rememberMe: false` sets 1d DB `expiresAt` + session-only cookie + `dont_remember` cookie, so intercepting `/sign-in/email` (`hooks.before`) to keep `rememberMe: true` while tracking requested `wantRemember` via per-request `WeakMap` preserves the 30d default cleanly.
  - Confirmed `hooks.after` on `/sign-in/email`, `/callback/:id` (Google OAuth 302), and `/get-session` cleanly replaces only the `sessionToken` cookie via `ctx.context.authCookies.sessionToken` + `ctx.setSignedCookie` and updates DB via `ctx.context.internalAdapter.updateSession`.
- Verified `origin/develop` (`18a73ed1`) vs `origin/main` (`64a2b0c7`): both end at `0126_quiz_attempt_grade_scale.sql`, while `origin/main` has `_journal.json` `when: 1796660935839` (higher than `develop`'s `1796658531745`) and lacks PR #1213 (`a63e6eeb`).
- Checked target files across `packages/db`, `packages/auth`, `apps/server`, `apps/lms`, `apps/web`, `apps/student`, `apps/admin`, `apps/e2e`, and `docs/auth-signin`.

## Red Team Review

### Session — 2026-12-08 (incorporating `kongming` advisory supervision)
- **RT-1 Unified Origin Bypass (`packages/auth/src/index.ts:581-583`):** `databaseHooks.session.create.before` had `if (await isUnifiedContext(ctx)) { return; }`, which would skip `rememberMe` on 100% of real staging/prod logins (`unifiedOrigins === corsOrigins`). Fixed by inverting to `if (!(await isUnifiedContext(ctx))) { /* role check */ }` and applying `rememberMe` logic uniformly afterward.
- **RT-2 Worker Isolate Concurrency Leak:** `ctx.context` is a singleton per Better-Auth instance across concurrent requests. Fixed by using a per-request `WeakMap<object, boolean>` keyed on `ctx.request ?? ctx.headers` with null-guard and consume-once `.delete()` in `databaseHooks.session.create.before` and `hooks.after`.
- **RT-3 Cookie Prefix & Multi-Cookie Corruption:** Staging uses `cookiePrefix: "teacheros-staging"` (`__Secure-teacheros-staging.session_token`), and `/callback/:id` emits multiple `Set-Cookie` headers (including state cookie deletion). Fixed by resolving `ctx.context.authCookies.sessionToken.name`, filtering `responseHeaders.getSetCookie()` to replace ONLY that cookie name, and stripping `expires` before calling `ctx.setSignedCookie`.
- **RT-4 Concurrent `signOut`/`resetPassword` & Expired Session Resurrection:** `hooks.after` on `/get-session` guards `expiresAtMs > now`, honors both `disableRefresh === true` and `"true"`, checks the return value of `internalAdapter.updateSession` (aborting cookie emission if `!updated`), and safely ignores `linkSocial` (`newSession` absent or `rememberMe !== true`).
- **RT-5 `origin/main` Missing #1213 & Drizzle Journal Timestamp Inversion:** On `main` release branch, bundle #1213 (`30d/24h` + `query: { disableRefresh: true }` in `apps/server/src/session.ts`) alongside byte-identical `0127_session_remember_me.sql`, and generate `main`'s `_journal.json` (`idx: 123`, `when > 1796660935839`) + `0127_snapshot.json` directly from `main`'s schema.
- **RT-6 Existing Strict Test Payloads:** `apps/e2e/specs/signin-validation.spec.ts:83` and `apps/lms/src/routes/login.test.tsx` assert exact sign-in request payloads and must be updated alongside the new checkbox tests.
