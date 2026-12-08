---
phase: 4
title: "Phase 4: Docs, Visual POT, Local Gates & Dual-Stage Ship (--both)"
status: completed
priority: P1
dependencies: [3]
---

# Phase 4: Docs, Visual POT, Local Gates & Dual-Stage Ship (`--both`)

## Goal

Synchronize `docs/auth-signin/*` and `CHANGELOG.md`, capture 3-viewport + light/dark POT screenshots, pass all local gates and `code-reviewer` + `kongming` reviews, ship Beta PR to `develop` until `deploy-staging.yml` is green, then ship clean Stable PR to `main` (bundling #1212 prerequisite + byte-identical `0127_session_remember_me.sql`) until `deploy.yml` is green and post POT on the GitHub issue.

## Files to Create / Modify

- Modify: `docs/auth-signin/srs/auth-signin-spec.md`
- Modify: `docs/auth-signin/srs/auth-signin-erd.md`
- Modify: `docs/auth-signin/srs/auth-signin-states.md`
- Modify: `docs/auth-signin/usecases/uc-signin-email-password.md`
- Modify: `docs/auth-signin/usecases/uc-signin-google-oauth.md`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/<issue>-remember-me-*.png`

## Tasks & Steps

### Task 4.1 — Update documentation, `CHANGELOG.md`, and capture POT screenshots
- **Goal:** Keep SRS/usecases/changelog accurate and collect clean 3-viewport light/dark UI evidence.
- **Target files and symbols:** `docs/auth-signin/srs/*`, `docs/auth-signin/usecases/uc-signin-*.md`, `CHANGELOG.md`, `plans/reports/<issue>-remember-me-*.png`.
- **Steps:**
  1. Update `docs/auth-signin/srs/auth-signin-spec.md`, `auth-signin-erd.md` (fix stale 7d line 28 + add `ghi_nho_dang_nhap`), `auth-signin-states.md`, `uc-signin-email-password.md`, and `uc-signin-google-oauth.md`.
  2. Add `### Added` entry in `CHANGELOG.md` under `## 2026-12-08` referencing `(#<issue>)`.
  3. Capture `/login` screenshots at `1440x900`, `768x1024`, `375x812` (light + dark, plus keyboard focus ring) into `plans/reports/<issue>-remember-me-<viewport>-<theme>.png` with zero secrets/PII, and stop all local servers afterward.
- **Success criteria:** Docs match implemented behavior and POT screenshots exist cleanly in `plans/reports/`.
- **Verify:** `ls -1 plans/reports/<issue>-remember-me-*.png` lists the expected viewport/theme files and `lsof -i :8100-8105` / `ss -ltnp` shows no leftover test processes.

### Task 4.2 — Full local gates, local `code-reviewer`, and `kongming` checkpoints
- **Goal:** Prove all lint, typecheck, test, build, and workflow checks pass before any PR is opened.
- **Target files and symbols:** Full workspace.
- **Steps:**
  1. Run `pnpm exec biome check .` (fix via `pnpm check` if needed), `pnpm check-types`, `pnpm --filter @teacher-os/auth exec tsc --noEmit`, workspace vitest suites, `pnpm build`, `pnpm test:ci-workflow`, and `pnpm test:topology-drift`.
  2. Spawn `kongming` post-implementation checkpoint.
  3. Spawn fresh-context `code-reviewer` (`--pending`) and resolve all Critical/Important findings, re-running gates if code changed, then spawn `kongming` post-review checkpoint.
- **Success criteria:** Zero biome/type/test/build errors and zero unresolved Critical/Important review findings.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/auth exec tsc --noEmit && pnpm test:ci-workflow && pnpm test:topology-drift` exits 0.

### Task 4.3 — Stage 1: Beta PR to `develop`, Review/Merge, and `deploy-staging.yml` Convergence
- **Goal:** Ship and converge the Beta PR into `develop` with green staging deployment before starting Stable.
- **Target files and symbols:** Branch `vinh19410/feat-remember-me-login` -> `develop`.
- **Steps:**
  1. Set `status: completed` in `plan.md`, commit all changes with conventional commit (no AI references), sync `origin/develop` if needed (no force-push), push, and open Beta PR (`gh pr create --base develop`).
  2. Run `/ak-review-pr <beta-pr> --fix --reply --advice`, wait for `ci.yml` checks green, run mandatory `kongming` post-PR review gate (post comment on Beta PR and source issue), apply `ready to ship beta`, merge Beta PR, and watch `ci.yml` + `deploy-staging.yml` on `develop` until terminal green.
- **Success criteria:** Beta PR merged and `deploy-staging.yml` completed with conclusion `success`.
- **Verify:** `gh run list --branch develop --limit 5` shows `success` for the merge commit.

### Task 4.4 — Stage 2: Clean Stable Release PR to `main`, CI/E2E Convergence, and Issue POT
- **Goal:** Ship a clean release branch off `origin/main` containing PR #1213 prerequisite + Remember Me + byte-identical `0127_session_remember_me.sql`, converge `ci.yml`/`e2e.yml`/`deploy.yml` to green, and post mandatory POT on the GitHub issue.
- **Target files and symbols:** Branch `release/<issue>-remember-me-main` -> `main`.
- **Steps:**
  1. Create `release/<issue>-remember-me-main` off `origin/main`, bring in PR #1213 (`a63e6eeb`) session lifetime + `disableRefresh` prerequisite and our Remember Me feature files cleanly (scoped `CHANGELOG.md` without unrelated `develop` entries).
  2. Generate Drizzle migration metadata from `main`'s schema so `0127_session_remember_me.sql` is byte-identical to `origin/develop` while `meta/_journal.json` (`idx: 123`, `when > 1796660935839`) and `meta/0127_snapshot.json` match `main`'s schema.
  3. Run full local gates + targeted E2E specs, push, open Stable PR (`gh pr create --base main`, `Closes #<issue>`).
  4. Run `/ak-review-pr <stable-pr> --fix --reply --advice`, wait for `ci.yml` + 6-shard `e2e.yml` green, run mandatory `kongming` post-PR review gate (post on Stable PR and source issue), update labels (`ready to ship stable`, remove `ready to ship beta`), merge Stable PR, and watch `deploy.yml` until terminal green.
  5. Close plan index (`ak plan close`), post POT comment (`gh issue comment <issue> --body-file ...`) with SHA-pinned screenshot permalinks, and verify links via `gh issue view`.
- **Success criteria:** `deploy.yml` on `main` is `success` and POT comment with verified SHA links is posted on the issue.
- **Verify:** `gh run list --branch main --limit 5` shows `success` for the merge commit and `gh issue view <issue> --json comments` contains the complete POT.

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
