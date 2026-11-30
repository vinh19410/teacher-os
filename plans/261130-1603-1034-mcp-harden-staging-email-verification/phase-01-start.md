---
phase: 1
title: "Phase 1: Staging Email Verification Parity & No-Store Headers"
status: todo
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Staging Email Verification Parity & No-Store Headers

## Goal

Synchronize `AUTH_ASSUME_EMAIL_VERIFIED` verification behavior on `/mcp` Bearer PAT auth with `getSessionUser`, and ensure every response returned by `handler.fetch` on `/mcp` includes `Cache-Control: no-store`.

## Files to Create / Modify

- Modify: `apps/server/src/routes/mcp.test.ts`
- Modify: `apps/server/src/app.ts`
- Modify: `apps/server/src/index.ts`
- Modify: `apps/server/src/lib/mcp/token-service.ts`
- Modify: `apps/server/src/routes/mcp.ts`

## Requirements

- [x] `AppDeps` and `mcpRoutes` accept optional `assumeEmailVerified?: boolean` (default `false`, fail-closed).
- [x] `apps/server/src/index.ts` computes `assumeEmailVerified = env.AUTH_ASSUME_EMAIL_VERIFIED === "true"` once and passes it to both `getSessionUser` and `buildApp`.
- [x] `verifyMcpBearerToken` checks `deps.assumeEmailVerified === true || row.emailVerified === true` while preserving `TEACHER_EMAILS`, role `"teacher"`, and `canPublishGrade(member.role)` checks.
- [x] `handler.fetch` response is wrapped via `new Headers(response.headers)` + `new Response(NULL_BODY_STATUSES.has(response.status) ? null : response.body, ...)` with `NULL_BODY_STATUSES = new Set([204, 205, 304])`, preserving `no-transform` if set on SSE and preserving middleware headers like `secureHeaders`.

## Tasks & Steps

### Task 1.1 — Add failing tests for `assumeEmailVerified` parity and `/mcp` `Cache-Control: no-store` (Red)
- Goal: prove current `/mcp` fails on unverified allowlisted teacher when `assumeEmailVerified: true` and lacks `Cache-Control: no-store` on `handler.fetch` responses.
- Target files and symbols: `apps/server/src/routes/mcp.test.ts`.
- Steps:
  1. Add an isolated test block in `apps/server/src/routes/mcp.test.ts` seeding an unverified allowlisted teacher (`emailVerified: false`, `role: "teacher"`, membership `"teacher"`), an unverified non-allowlisted teacher, and an unverified TA (`membership.role: "ta"`).
  2. Assert `assumeEmailVerified` omitted/`false` returns `403 forbidden_teacher` with `cache-control: no-store`.
  3. Assert `assumeEmailVerified: true` allows the unverified allowlisted teacher (`200`) while still returning `403` for non-allowlisted teacher, TA (`forbidden_membership`), and student (`forbidden_role`).
  4. Add assertions verifying `cache-control` contains `no-store` across `POST /mcp` (`200` initialize), `POST /mcp` notification (`202`), `GET /mcp` (`405`, preserving `allow`), `DELETE /mcp` (`405`), and error responses (`401`/`403`/`413`), and that `secureHeaders` headers remain intact.
- Success criteria: new tests fail on `assumeEmailVerified` and `handler.fetch` `cache-control` assertions before implementation.
- Verify: `pnpm --filter server test src/routes/mcp.test.ts` exits non-zero with assertion failure on the newly added tests; existing tests stay green.

### Task 1.2 — Implement `assumeEmailVerified` wiring and `no-store` response wrapper (Green)
- Goal: pass both new test suites while keeping production fail-closed and streaming safe.
- Target files and symbols:
  - `apps/server/src/app.ts` (`AppDeps.assumeEmailVerified`)
  - `apps/server/src/index.ts` (`assumeEmailVerified`, `getSessionUser`, `buildApp`)
  - `apps/server/src/lib/mcp/token-service.ts` (`verifyMcpBearerToken`)
  - `apps/server/src/routes/mcp.ts` (`mcpRoutes`, `NULL_BODY_STATUSES`)
- Steps:
  1. Add `assumeEmailVerified?: boolean` with Vietnamese JSDoc to `AppDeps` in `apps/server/src/app.ts`.
  2. In `apps/server/src/index.ts`, compute `const assumeEmailVerified = env.AUTH_ASSUME_EMAIL_VERIFIED === "true";` before `buildApp` and pass it to both `getSessionUser(getAuth(), headers, assumeEmailVerified)` and `buildApp({ ..., assumeEmailVerified })`.
  3. In `apps/server/src/lib/mcp/token-service.ts`, add `assumeEmailVerified?: boolean` to `verifyMcpBearerToken` `deps` and evaluate `const isEmailVerified = deps.assumeEmailVerified === true || row.emailVerified === true;` when `teacherEmails.length > 0`.
  4. In `apps/server/src/routes/mcp.ts`, add `NULL_BODY_STATUSES = new Set([204, 205, 304])`, accept and forward `assumeEmailVerified`, await `handler.fetch(...)`, clone `new Headers(response.headers)`, set `"cache-control"` to `hasNoTransform ? "no-store, no-transform" : "no-store"`, and return `new Response(NULL_BODY_STATUSES.has(response.status) ? null : response.body, { status: response.status, statusText: response.statusText, headers })`.
- Success criteria: all `/mcp` auth parity and `Cache-Control: no-store` assertions pass.
- Verify: `pnpm --filter server test src/routes/mcp.test.ts src/routes/mcp-tokens.test.ts` exits 0 and reports all tests passed.

## Verification

- `pnpm --filter server test src/routes/mcp.test.ts src/routes/mcp-tokens.test.ts`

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
