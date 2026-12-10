---
title: "Phase 2: Workflow, Docs, Local Gates & Dual-Stage Ship"
status: in_progress
---

# Phase 2: Workflow, Docs, Local Gates & Dual-Stage Ship

## Files
- `.github/workflows/provision-admin.yml`
- `scripts/ci-workflow.test.mjs`
- `docs/production-release-runbook.md`
- `AGENTS.md`
- `CHANGELOG.md`

## Steps
- [x] Add `.github/workflows/provision-admin.yml` (`workflow_dispatch` only, `contents: read`, shared deploy concurrency, secret-only `ADMIN_BOOTSTRAP_PASSWORD`, `--public-logs`).
- [x] Add security contract test for `provision-admin.yml` in `scripts/ci-workflow.test.mjs`.
- [x] Update `docs/production-release-runbook.md`, `AGENTS.md`, and `CHANGELOG.md` (no secrets/PII in `CHANGELOG.md`).
- [x] Run local quality gates (`@teacher-os/auth` tests & typecheck, server admin/auth tests, `test:ci-workflow`, `test:topology-drift`, `biome check`, `check-types`, `build`) and fresh-context `code-reviewer` subagent.
- [ ] Ship Beta PR → `develop`, verify `CI` & `Deploy Staging`, rehearse `provision-admin.yml` (`stage=staging`, `mode=audit`).
- [ ] Update `vars.ADMIN_EMAILS` on `production` (`th.vinh102@gmail.com,admin@msmy.io.vn`), create clean branch off `origin/main` with cherry-picked commit(s), open Stable PR → `main`, wait for `CI` + 6-shard `E2E`, merge & watch `Deploy Production`.
- [ ] Run `provision-admin.yml` (`stage=prod`, `mode=audit`), execute `apply` if credential already exists or hand back cleanly for `ADMIN_BOOTSTRAP_PASSWORD`, and post POT comment on the tracking GitHub issue.
