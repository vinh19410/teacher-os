---
title: "Fix admin@msmy.io.vn production login and add safe admin provisioning"
description: "Fix ADMIN_EMAILS production drift and add audited CLI + workflow_dispatch provisioning for non-Google admin accounts without weakening #908."
status: in_progress
priority: P1
tags: [auth, admin, infra, security, better-auth]
created: 2026-12-09
---

# Fix `admin@msmy.io.vn` Production Login & Add Safe Admin Account Provisioning

## Root Cause
1. **Production `ADMIN_EMAILS` drift:** GitHub Environment `production` has `ADMIN_EMAILS=th.vinh102@gmail.com` (missing `admin@msmy.io.vn`), whereas `staging` has `ADMIN_EMAILS=th.vinh102@gmail.com,admin@msmy.io.vn`.
2. **Missing operator bootstrap path for non-Google admin accounts post-`#908`:** `packages/auth/src/index.ts` blocks `POST /api/auth/sign-up/email` with `403 ROLE_SIGNUP_FORBIDDEN` for allowlisted `ADMIN_EMAILS`/`TEACHER_EMAILS` on unified LMS. Because `admin@msmy.io.vn` uses Email/Password and has no email inbox (cannot use Google OAuth or "Forgot password"), an operator audit/dry-run/apply path is required to inspect and provision credential admin rows on Cloudflare D1 without reopening `/sign-up/email`.

## Locked Scope & Non-Goals

### In Scope
- Keep `#908` H1 security invariant in `packages/auth/src/index.ts` and `apps/server/src/lib/require-admin.ts` intact.
- Add `packages/auth/src/provision-admin.ts`, `packages/auth/scripts/provision-admin.ts`, and `packages/auth/src/provision-admin.test.ts`.
- Add manual `workflow_dispatch` workflow `.github/workflows/provision-admin.yml` + contract tests in `scripts/ci-workflow.test.mjs`.
- Update `docs/production-release-runbook.md`, `AGENTS.md`, and `CHANGELOG.md`.
- Dual-stage ship (`--ship --both`): Beta PR (`develop` + `Deploy Staging` + staging audit rehearsal), update `vars.ADMIN_EMAILS` on `production`, clean Stable PR (`main` + `Deploy Production`), then post-deploy production audit/apply and POT.

### Explicit Non-Goals
- Do NOT modify `packages/auth/src/index.ts`, `apps/server/src/lib/require-admin.ts`, `apps/admin`, or D1 schema migrations.
- Do NOT accept passwords via CLI flags or workflow inputs (`ADMIN_BOOTSTRAP_PASSWORD` environment secret only).
- Do NOT run full E2E locally (per `AGENTS.md`; 6-shard E2E runs on GitHub Actions for `main`).

## Acceptance Criteria
- [x] `packages/auth/src/provision-admin.ts` + `packages/auth/scripts/provision-admin.ts` implement `audit` / `dry-run` / `apply`, fail-closed `ADMIN_EMAILS` + stage/prod confirmation, preimage backup, scrypt hashing + self-verification, session revocation, post-write verification, and `--public-logs` masking + secret scrubbing.
- [x] `packages/auth/src/provision-admin.test.ts` passes all unit, CLI redaction, D1 resolution, and real `createAuth` sign-in/session round-trip tests.
- [x] `.github/workflows/provision-admin.yml` enforces `workflow_dispatch`-only, `contents: read`, shared deploy concurrency, `ADMIN_BOOTSTRAP_PASSWORD` secret-only handling, and passes `scripts/ci-workflow.test.mjs`.
- [x] `docs/production-release-runbook.md`, `AGENTS.md`, and `CHANGELOG.md` updated cleanly without leaking secrets or PII; all local quality gates and fresh-context code review pass.
- [ ] Shipped via `--both` (`develop` → `main`), `vars.ADMIN_EMAILS` updated on `production`, and production `audit` (and `apply` if existing credential exists, or clean handoff if `ADMIN_BOOTSTRAP_PASSWORD` secret is needed) + POT comment posted.

## Phases

| Phase | Title | Status | File |
|---|---|---|---|
| 1 | Admin Provisioning Core, CLI & TDD Tests | completed | [phase-01-provision-admin-core-cli.md](./phase-01-provision-admin-core-cli.md) |
| 2 | Workflow, Docs, Local Gates & Dual-Stage Ship | in_progress | [phase-02-workflow-docs-and-dual-ship.md](./phase-02-workflow-docs-and-dual-ship.md) |

## Red Team & Security Checklist
- **RT-1 No password leakage:** Password read exclusively from `env.ADMIN_BOOTSTRAP_PASSWORD`; `--password` CLI flag rejected; no workflow password input; `scrubSecrets` strips token, accountId, databaseId, raw/trimmed password, and hash from stdout/stderr/errors.
- **RT-2 Allowlist & stage fail-closed:** `buildProvisionAdminPlan` rejects empty `ADMIN_EMAILS` or emails outside `ADMIN_EMAILS`; `resolveAuthD1Database` enforces staging/prod regex + auth schema table/column probe; prod `apply` requires both `--allow-prod` and `--confirm-prod prod`.
- **RT-3 No Worker bundle bloat:** `provision-admin.ts` is NOT imported from `packages/auth/src/index.ts`.
- **RT-4 Session invalidation & single-use plan:** Promoting role or setting/updating credential password always executes `DELETE FROM session WHERE user_id = ?`; `plan.consumed` prevents replay.
- **RT-5 Corrupt data protection:** Duplicate case-insensitive `user` rows or duplicate `credential` rows fail closed before any write.
