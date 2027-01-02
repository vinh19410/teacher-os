# Phase 3: Review, Ship Beta & Merge

## Goal
Run fresh local code review, get `kongming` advisory approval, ship a beta PR to `develop`, run PR review + CI convergence + post-PR `kongming` comment, squash-merge to `develop`, watch `develop` CI/deploy green, and post verified POT comment on `#1454`.

## Tasks

### Task 3.1 — Local code review & pre-ship advisory gate
- **Goal:** Catch bugs/regressions in the diff before pushing.
- **Target files and symbols:** `git diff origin/develop...HEAD` (excluding binary PNGs).
- **Steps:**
  1. Spawn a fresh `code-reviewer` subagent with no prior conversation context to review the diff.
  2. Fix any Critical or Important findings and re-run affected tests, `pnpm check`, and `pnpm check-types`.
  3. Spawn `kongming` for Checkpoint 3 (pre-ship review & merge risk).
- **Success criteria:** 0 Critical / 0 unresolved Important findings; `kongming` GO.
- **Verify:** Local gates exit `0` after any review fixes.

### Task 3.2 — Commit, push, create beta PR, and converge PR checks
- **Goal:** Open a clean PR targeting `develop`, pass CI, complete PR review, post `kongming` post-CI-green gate on PR + `#1454`, and label both `ready to ship beta`.
- **Target files and symbols:** Owned files only (`git status` verified).
- **Steps:**
  1. Update plan frontmatter `status: completed` and stage only `#1454` files.
  2. Commit with `fix(ui,web,student,admin): expand touch target sizes for small buttons (#1454)` and push (`git push -u origin fix/1454-touch-target-sizes`).
  3. Open PR targeting `develop` with Vietnamese body (`Refs #1454`, bounding-box table, gates, screenshots).
  4. Wait for PR checks (`gh pr checks <pr> --watch`) and run fresh PR review/fix/reply cycle if findings arise.
  5. After PR checks are terminal green, spawn `kongming` for the mandatory post-PR-CI-green review gate and post its Vietnamese assessment on BOTH the PR and `#1454`.
  6. Add `ready to ship beta` to PR and `#1454` (remove `in progress` from `#1454`).
- **Success criteria:** PR checks all green, review `Approve`, `kongming` comments posted on PR and `#1454`.
- **Verify:** `gh pr checks <pr>` exits `0` with all checks passing; labels confirmed via `gh pr view`/`gh issue view`.

### Task 3.3 — Squash-merge to `develop`, watch CI/deploy, and post POT comment
- **Goal:** Merge cleanly into `develop`, verify `develop` CI + staging deploy green, and post final POT comment on `#1454` with `MERGE_SHA` image permalinks.
- **Target files and symbols:** GitHub PR, issue `#1454`, `develop` workflow runs.
- **Steps:**
  1. Run `gh pr merge <pr> --squash --delete-branch` and capture `MERGE_SHA`.
  2. Watch `develop` CI + `deploy-staging.yml` runs for `MERGE_SHA` until terminal green.
  3. Post Vietnamese POT comment on `#1454` with AC checklist, measured bounding-box table, gates, run URLs, `MERGE_SHA`, and `https://github.com/vinh19410/teacher-os/blob/<MERGE_SHA>/plans/reports/1454-*.png?raw=true` image links.
  4. Verify via `gh issue view 1454 --comments` that every link matches `MERGE_SHA` and files exist in `MERGE_SHA`.
- **Success criteria:** PR merged, `develop` CI/deploy green, POT verified on `#1454`.
- **Verify:** `gh run list --branch develop --commit <MERGE_SHA>` all `completed`/`success`; POT comment verified.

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
