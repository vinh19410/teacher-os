---
title: "Phase 1: Admin Provisioning Core, CLI & TDD Tests"
status: completed
---

# Phase 1: Admin Provisioning Core, CLI & TDD Tests

## Files
- `packages/auth/src/provision-admin.ts`
- `packages/auth/scripts/provision-admin.ts`
- `packages/auth/src/provision-admin.test.ts`

## Requirements
- [x] Implement constants & helpers: `MIN_ADMIN_PASSWORD_LENGTH`, `DEFAULT_ADMIN_DISPLAY_NAME`, `parseAllowlistEmails`, `normalizeAdminEmail`, `maskEmailForPublicLogs`, `scrubSecrets`.
- [x] Implement `resolveAuthD1Database`, `createD1AdminProvisionRunner`, `createLibsqlAdminProvisionRunner`.
- [x] Implement `auditAdminAccounts`, `buildProvisionAdminPlan`, `applyProvisionAdminPlan`, `verifyProvisionedAdmin`, `formatAdminAuditReport`, `formatProvisionAdminPlan`.
- [x] Implement CLI `parseProvisionAdminArgs` and `runProvisionAdminCli` (rejecting `--password`, writing `0o600` redacted preimage JSON when `--backup-dir` is set, verifying after `apply`).
- [x] Write comprehensive tests in `packages/auth/src/provision-admin.test.ts` covering parser, audit, dry-run, fail-closed checks, real `createAuth` round-trip, CLI redaction, and mocked D1 resolution.
