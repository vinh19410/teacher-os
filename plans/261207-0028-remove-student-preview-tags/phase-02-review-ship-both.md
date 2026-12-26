---
phase: 2
title: "Review, Docs, Dual-Stage Ship & POT"
status: in_progress
---

# Phase 2: Review, Docs, Dual-Stage Ship & POT

## Steps

1. Run fresh-context `code-reviewer` subagent on `git diff`, address any Critical/Important findings, and re-verify gates.
2. Update `CHANGELOG.md` under `## 2026-12-07` → `### Changed` with Vietnamese summary citing `#<ISSUE_NUM>`.
3. Mark `plan.md` `status: completed` and commit all changes on `vinh19410/remove-question-preview-tags`.
4. **Stage 1 (Beta → `develop`):**
   - Push branch and open Beta PR targeting `develop` (`Relates to #<ISSUE_NUM>`).
   - Review/fix/reply (`/ak-review-pr`), wait for PR checks green, label `ready to ship beta` (remove `in progress`), squash-merge to `develop`.
   - Watch `develop` CI + `deploy-staging.yml` until terminal green.
5. **Stage 2 (Stable → `main` via clean cherry-pick):**
   - Branch `release/<ISSUE_NUM>-remove-student-preview-tags-main` from `origin/main`.
   - Cherry-pick only this issue's commit, resolve `CHANGELOG.md` top section cleanly preserving `origin/main`'s `## 2026-12-06`, re-run `pnpm --filter web test`, `pnpm check-types`, `pnpm exec biome check .`.
   - Push and open Stable PR targeting `main` (`Closes #<ISSUE_NUM>`).
   - Review/fix/reply (`/ak-review-pr`), wait for `quality.yml` + `e2e.yml` checks green, label `ready to ship stable` (remove `ready to ship beta`), squash-merge to `main`.
   - Watch `main` CI + `deploy.yml` until terminal green.
6. **POT Comment:**
   - Post mandatory POT comment on `#<ISSUE_NUM>` with commit-SHA screenshot links, acceptance criteria proof, gate outputs, and Beta + Stable PR/CI links.
