---
title: "Extend session lifetime to 30d and prevent API calls from swallowing cookie refresh"
description: "Fix premature user session loss by configuring explicit 30-day session lifetime (24h sliding window) in Better-Auth and disabling silent DB session refresh inside getSessionUser so /api/auth/get-session remains the single refresher that updates browser Set-Cookie headers."
status: completed
priority: P1
issue: 1212
tags: [auth, server, bugfix, better-auth]
created: 2026-12-07
kanzo: teacher-os#11
---

# Fix Premature Session Loss: 30d Session Lifetime & Sliding Cookie Refresh Sync

## Proven Root Causes

1. **Short 7-day default session lifetime (`packages/auth/src/index.ts`):**
   - `createAuth()` omitted the `session` configuration block in `betterAuth(...)`.
   - `better-auth@1.7.16` defaults to `session.expiresIn = 604800` (7 days) and `session.updateAge = 86400` (1 day). Users returning after 7 days are automatically logged out.
2. **Silent cookie-expiry desync (`apps/server/src/session.ts`):**
   - `getSessionUser()` called `auth.api.getSession({ headers })` without `query: { disableRefresh: true }` and without forwarding `Set-Cookie` headers to `/api/*` responses.
   - Once >= 24h elapsed (`updateAge`), any `/api/*` request calling `getSessionUser()` (e.g., speculative `GET /api/kernel` or API calls on warm tabs) triggered Better-Auth's sliding refresh (`needsRefresh === true`): D1 `session.expiresAt` was extended, but the updated `Set-Cookie` was discarded.
   - Subsequent `GET /api/auth/get-session` saw the already-updated DB `expiresAt` (`shouldBeUpdated === false`) and emitted zero `Set-Cookie` headers. Even daily active users lost their browser cookie at Day 7 from initial login.

## Scope & Non-Goals

### In Scope
- `packages/auth/src/index.ts`: export `SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 30` (30 days) and `SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24` (1 day) and pass `session: { expiresIn: SESSION_EXPIRES_IN_SECONDS, updateAge: SESSION_UPDATE_AGE_SECONDS }` to `betterAuth(...)`.
- `apps/server/src/session.ts`: pass `query: { disableRefresh: true }` in `getSessionUser()` so non-auth `/api/*` routes read sessions without mutating DB `expiresAt` or swallowing `Set-Cookie`; `GET /api/auth/get-session` remains the single authoritative sliding refresher.
- Tests:
  - `packages/auth/src/auth-session-lifetime.test.ts`: 30d cookie `Max-Age=2592000` + DB `expiresAt`, no refresh within 24h, sliding DB + `Set-Cookie` refresh after 24h, seamless upgrade of legacy 7d sessions on first `GET /api/auth/get-session`, expired session cleanup, and unchanged 1h password reset token.
  - `apps/server/src/session-assume-verified.test.ts`: verify `query: { disableRefresh: true }` is passed to `auth.api.getSession`.
  - `apps/server/src/auth-roundtrip.test.ts`: integration test proving `/api/kernel` past `updateAge` does not mutate DB or starve `/api/auth/get-session` of `Set-Cookie`, and expired sessions still return `401`.
- Docs & Changelog:
  - Update 7-day references to 30 days in `docs/auth-signin/srs/auth-signin-spec.md`, `docs/auth-signin/srs/auth-signin-erd.md`, `docs/auth-signin/srs/auth-signin-states.md`, and `docs/auth-signin/usecases/uc-signin-email-password.md`.
  - Add `### Fixed` entry in `CHANGELOG.md` under `## 2026-12-07`.

### Non-Goals
- Do NOT enable `session.cookieCache` (preserve instant revocation on `signOut` / password reset / role / `emailVerified` changes).
- Do NOT alter `emailVerification.expiresIn` (1h), `emailAndPassword.resetPasswordTokenExpiresIn` (1h), `revokeSessionsOnPasswordReset: true`, `session.freshAge`, or `advanced.defaultCookieAttributes`.
- Do NOT alter `packages/auth/src/session-cache.ts` (`15s` / `90s` / `[250, 600]`).
- Do NOT bump `package.json` version (beta PR to `develop`).
- Do NOT run full E2E locally (per `AGENTS.md`).

## Acceptance Criteria

- [x] `createAuth` sets `session.expiresIn = 2592000` (30 days) and `session.updateAge = 86400` (1 day); sign-up/sign-in emit `Max-Age=2592000` and DB `expiresAt` ~30 days ahead.
- [x] `GET /api/auth/get-session` does not refresh within 24h, slides both DB `expiresAt` and `Set-Cookie` (`Max-Age=2592000`) after 24h, seamlessly upgrades legacy 7d sessions, and cleans up expired sessions.
- [x] `getSessionUser` passes `query: { disableRefresh: true }`; `/api/*` calls past `updateAge` do not mutate DB `expiresAt` and leave `/api/auth/get-session` able to emit `Set-Cookie`, while expired sessions return `401`.
- [x] `emailVerification.expiresIn` and `resetPasswordTokenExpiresIn` remain 1h (`3600s`).
- [x] `docs/auth-signin/*` and `CHANGELOG.md` updated accurately.
- [x] Local gates pass: `pnpm exec biome check .`, `pnpm check-types`, `packages/auth` `tsc --noEmit`, workspace tests, and `pnpm build`.

## Verification Commands

```bash
pnpm exec biome check .
pnpm check-types
pnpm --filter @teacher-os/auth exec tsc --noEmit
pnpm --filter @teacher-os/auth test
pnpm --filter server exec vitest run src/session-assume-verified.test.ts src/auth-roundtrip.test.ts src/auth-role-roundtrip.test.ts src/cookie-prefix.test.ts
pnpm exec turbo run test --concurrency=2 --filter=@teacher-os/auth --filter=lms --filter=web --filter=student --filter=admin
pnpm build
pnpm test:ci-workflow && pnpm test:topology-drift
```

## Validation Log

### Session — 2026-12-07
- Verified installed `better-auth@1.7.16` in `packages/auth`: `getSession` supports `query.disableRefresh`, `session.mjs` updates DB + calls `setSessionCookie` only when `!disableRefresh`, and `createSession` uses `options.session?.expiresIn || 604800`.
- Empirically reproduced both root causes using `createAuth` + `getSessionUser` against in-memory `@libsql/client` + real migrations: confirmed `getSessionUser` silently extended DB `expiresAt` from Day 5 -> Day 7 and caused subsequent `GET /api/auth/get-session` to return 0 `Set-Cookie` headers; confirmed `query: { disableRefresh: true }` prevented DB mutation and restored `Set-Cookie` emission on `/api/auth/get-session`.
- Verified all cited target files exist in workspace (`packages/auth/src/index.ts`, `apps/server/src/session.ts`, `apps/server/src/session-assume-verified.test.ts`, `apps/server/src/auth-roundtrip.test.ts`, `docs/auth-signin/*`, `CHANGELOG.md`).

## Red Team Review

### Session — 2026-12-07
- **Legacy 7d session upgrade:** Better-Auth refresh check computes `session.expiresAt - expiresIn(30d) + updateAge(1d) <= now`. For any existing 7d session (`expiresAt <= now + 7d`), `expiresAt - 30d + 1d <= now - 22d <= now` is always `true`. First `GET /api/auth/get-session` after deploy automatically extends both D1 `expiresAt` and cookie `Max-Age` to 30 days.
- **Expired session safety under `disableRefresh: true`:** `better-auth` `session.mjs:155` checks `session.session.expiresAt < new Date()` BEFORE checking `disableRefresh`, so expired sessions still fail closed and return `null` (`401` on `/api/*`).
- **Speculative `/api/kernel` race:** `apps/web/src/routes/_auth/route.tsx` fires `/api/kernel` in parallel with `/api/auth/get-session`. With `disableRefresh: true` in `getSessionUser`, `/api/kernel` cannot steal the refresh window from `/api/auth/get-session`.
- **Write amplification:** Within 24h (`updateAge`), `GET /api/auth/get-session` does not write to D1 or emit `Set-Cookie`.
- **Instant revocation:** `session.cookieCache` remains off; `signOut`, password reset, and role/emailVerified checks remain immediate.
- **1h token boundaries:** `resetPasswordTokenExpiresIn` and `emailVerification.expiresIn` remain explicitly `60 * 60`.
