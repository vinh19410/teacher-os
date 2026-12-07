---
phase: 3
title: "QA, E2E, Visual Audit, Docs & Dual-Stage Ship"
status: completed
---

# Phase 3: QA, E2E, Visual Audit, Docs & Dual-Stage Ship

## Context

Verify the complete flow end-to-end with Playwright, capture 3-viewport Light & Dark POT screenshots cleanly, sync docs (`DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md`), pass all local gates and fresh-context code review, and ship through Stage 1 Beta (`develop`) and Stage 2 Stable (`main`, clean cherry-pick) with a mandatory POT comment on the GitHub issue.

## Files Modified

- `apps/e2e/specs/vocab-deck-groups.spec.ts`
- `DESIGN.md`
- `docs/codebase-summary.md`
- `CHANGELOG.md`
- `plans/reports/<ISSUE_NUM>-bulk-remove-vocab-{desktop,tablet,mobile}-{light,dark}.png`
- `plans/261207-0216-bulk-remove-vocab-decks-from-class/*`

## Steps

1. Add E2E test in `apps/e2e/specs/vocab-deck-groups.spec.ts` verifying class-tab bulk delete (`vocab-folder-select-ungrouped` → `"Xoá khỏi lớp"` → modal preview + 3-viewport (`1440×900`, `768×1024`, `375×812`) Light & Dark overflow check and 6 POT PNG captures when `CAPTURE_POT_DIR` is set → confirm → reload persistence + bank deck & `vocab_review_log` preserved).
2. Capture the 6 POT screenshots cleanly by running ONLY the new test with `CAPTURE_POT_DIR=../../plans/reports -g "..."`, then run the full `specs/vocab-deck-groups.spec.ts` without `CAPTURE_POT_DIR` (using port override `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105`). Inspect all 6 POT screenshots via `read_file`.
3. Update `DESIGN.md`, `docs/codebase-summary.md`, `CHANGELOG.md`, and mark plan status `completed`.
4. Run full local gates: `pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm test`, `pnpm design:compare`.
5. Run fresh-context `code-reviewer` subagent on `git diff origin/develop`; resolve any Critical/Important findings and re-run affected gates.
6. **Stage 1 (Beta → `develop`):** Commit, push `vinh19410/feat-remove-vocab-set`, open Beta PR (`Relates to #<ISSUE_NUM>`), run `/ak-review-pr --fix --reply`, wait for green checks, label `ready to ship beta`, squash-merge to `develop`, watch `develop` CI + `deploy-staging.yml` to terminal green.
7. **Stage 2 (Stable → `main` via clean cherry-pick):** Branch `release/<ISSUE_NUM>-bulk-remove-vocab-decks-main` from `origin/main`, `git cherry-pick <BETA_MERGE_SHA>` (resolve `CHANGELOG.md` / docs cleanly preserving `origin/main` lines), re-verify gates, open Stable PR (`Closes #<ISSUE_NUM>`), run `/ak-review-pr --fix --reply`, wait for `quality.yml` + `e2e.yml` green, label `ready to ship stable`, squash-merge to `main`, watch `main` CI + `deploy.yml` to terminal green.
8. Post mandatory POT comment on `#<ISSUE_NUM>` with `<MAIN_MERGE_SHA>` image links, acceptance criteria proof, gate outputs, and PR/CI links.

## Validation & Rollback

- Validation: Targeted E2E, 6 POT screenshots, `biome check .`, `check-types`, `pnpm test`, `design:compare`, Beta CI/Staging, Stable CI/Prod all green.
- Rollback: Revert PR via GitHub (`gh pr merge` revert) if post-merge regression is detected.
