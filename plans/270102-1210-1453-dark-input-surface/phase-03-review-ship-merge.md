---
phase: 3
title: "Phase 3: Review, Ship & Merge"
status: todo
priority: P1
effort: "1h"
dependencies: [2]
---

# Phase 3: Review, Ship & Merge

## Goal

Complete fresh-context local code review, ship a beta PR into `develop`, converge PR review and CI with Kongming post-CI advisory gate, squash-merge into `develop`, verify post-merge CI + staging deploy green, post the final POT comment on issue #1453 using the merge SHA, and close the plan.

## Files to Create / Modify

- Modify: `plans/270102-1210-1453-dark-input-surface/plan.md` (`status: completed`, checkboxes)
- Modify: `plans/270102-1210-1453-dark-input-surface/phase-*.md` (check completed todos)

## Tasks & Steps

### Task 3.1 — Local code review and Kongming checkpoint
- **Goal**: Catch any defect, missed callsite, or visual/contract regression before shipping.
- **Target files and symbols**: Full pending git diff.
- **Steps**:
  1. Spawn a fresh-context `code-reviewer` subagent with the spec, diff, and changed file list.
  2. Fix any Critical/Important findings and rerun affected checks.
  3. Run Kongming advisory checkpoint covering implementation, verification, and local review results.
- **Success criteria**: 0 Critical / 0 unresolved Important findings; Kongming gives GO.
- **Verify**: Reviewer report confirms 0 Critical / 0 unresolved Important findings.

### Task 3.2 — Ship beta PR to `develop`
- **Goal**: Commit scoped changes cleanly, push branch, open PR to `develop`, and link plan↔PR.
- **Target files and symbols**: Git branch `fix/1453-dark-input-surface`, GitHub PR.
- **Steps**:
  1. Run Merge Risk scorer (`code-reviewer` fresh read-only).
  2. Run Kongming pre-commit/pre-PR checkpoint.
  3. Mark plan `status: completed` and check all todo checkboxes across the 3 phase files; run `ak plan update teacher-os/270102-1210 --status completed`.
  4. Merge latest `origin/develop` cleanly (no force-push).
  5. Commit with `fix(ui): decouple dark input surface token from input border (#1453)` and push `git push -u origin fix/1453-dark-input-surface`.
  6. Capture `<head-sha>` and open PR into `develop` with Vietnamese body per PR #1477 precedent (`Closes #1453`, measured Chromium contrast table, 11 POT screenshots linked by `<head-sha>`, subagent delegation, merge risk card, checklist, and out-of-scope follow-ups for `AGENTS.md:72` repo-visibility drift and `boot.ts:54`/`serve-lms.mjs:201` loopback binding). Redact any local `/Users/...` path, token, or secret before posting (`repo is PUBLIC`). Verify `git status` excludes temp scripts and `.mail-log.jsonl`.
  7. Run `ak plan update teacher-os/270102-1210 --linked-pr <pr-number>`.
- **Success criteria**: PR opened cleanly against `develop` with no unrelated files.
- **Verify**: `gh pr view <pr-number> --json state,baseRefName,headRefOid` shows `OPEN`, base `develop`.

### Task 3.3 — Review PR, converge CI, Kongming post-CI gate, label & merge
- **Goal**: Converge PR review/fix/reply and CI, apply `ready to ship beta`, squash-merge into `develop`, and verify staging deploy green.
- **Target files and symbols**: GitHub PR and issue #1453.
- **Steps**:
  1. Watch PR checks (`gh pr checks <pr-number> --watch`) until terminal and green.
  2. Run fresh-context PR review; fix/push/re-review if actionable findings appear; post review via `gh pr review` (or `gh pr comment` fallback for self-PR).
  3. Run mandatory Kongming post-CI-green gate and post its assessment + next steps on BOTH the PR and issue #1453.
  4. Add label `ready to ship beta` to PR and issue #1453; remove `in progress` from issue #1453.
  5. Squash-merge via `gh pr merge <pr-number> --squash --delete-branch`.
  6. Capture `<merge-sha>` on `develop` and watch post-merge CI + `deploy-staging.yml` for `<merge-sha>` until green.
- **Success criteria**: PR merged, `develop` CI + staging deploy green.
- **Verify**: `gh run list --branch develop --commit <merge-sha> --json status,conclusion` shows all runs `completed` / `success`.

### Task 3.4 — Post POT comment with merge SHA & close plan
- **Goal**: Leave permanent, non-breaking Proof of Test on issue #1453 and close the plan index.
- **Target files and symbols**: GitHub issue #1453, plan index `teacher-os/270102-1210`.
- **Steps**:
  1. Post Vietnamese POT comment on issue #1453 (`gh issue comment 1453 --body-file ...`) referencing PR URL, `<merge-sha>`, all 4 ACs, measured contrast table, redacted gate outputs (no secrets, tokens, or local `/Users/...` paths), and all 11 images via `<merge-sha>` permalinks.
  2. Verify comment rendering/links via `gh issue view 1453 --comments`.
  3. Run `ak plan close teacher-os/270102-1210` (do NOT delete plan files).
- **Success criteria**: Issue #1453 contains complete POT with valid merge-SHA image URLs; plan index is closed.
- **Verify**: `gh issue view 1453 --comments` confirms exact `<merge-sha>` and all 11 image URLs; `ak plan close` exits 0.

## Todo

- [x] Task 3.1: Local code review and Kongming checkpoint
- [ ] Task 3.2: Ship beta PR to `develop`
- [ ] Task 3.3: Review PR, converge CI, Kongming post-CI gate, label & merge
- [ ] Task 3.4: Post POT comment with merge SHA & close plan

## Success Criteria

- PR merged cleanly, CI and staging deploy green, permanent POT posted on #1453, plan closed.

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
