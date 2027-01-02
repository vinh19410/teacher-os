# Phase 03: Review, Ship & Merge

## Tasks

### Task 3.1 — Local code review, merge-risk scoring, and `kongming` pre-ship checkpoint
- **Goal:** Obtain fresh-context review, merge-risk score, and advisory go/no-go before committing/shipping.
- **Target files and symbols:** `git diff origin/develop`.
- **Steps:**
  1. Run fresh `code-reviewer` subagent on pending diff; fix any Critical/Important findings and re-run affected gates.
  2. Run second fresh read-only `code-reviewer` subagent for merge-risk scoring.
  3. Spawn `kongming` with test, E2E, Chromium, review, and risk evidence for go/no-go.
- **Success criteria:** Zero unresolved Critical/Important findings; `kongming` go.
- **Verify:** All re-run checks exit 0 (if any edits occurred).

### Task 3.2 — Commit, push, and open beta PR to `develop`
- **Goal:** Publish strictly scoped changes and open a Vietnamese PR targeting `develop` with SHA-pinned screenshot permalinks.
- **Target files and symbols:** Only #1449 owned files + plan + `plans/reports/1449-*.png`.
- **Steps:**
  1. Fetch/merge `origin/develop` if advanced; re-run gates if merged.
  2. Mark plan completed (`ak plan update --status completed`).
  3. Commit with conventional commit message (no AI references) and push to `origin/fix/1449-mobile-quiz-header-title`.
  4. Open PR targeting `develop`, link issue #1449, record `--linked-pr`.
- **Success criteria:** PR URL created and `git status` clean.
- **Verify:** `gh pr view <PR> --json url,baseRefName,headRefName` shows base `develop`.

### Task 3.3 — Watch CI, review PR, mandatory post-PR `kongming` gate, POT comment, merge, and watch `develop` CI/deploy
- **Goal:** Converge PR checks, post review + `kongming` comments + POT comment, apply `ready to ship beta`, squash-merge to `develop`, watch post-merge CI/deploy green, close plan index, and clean worktree.
- **Target files and symbols:** GitHub PR & Issue #1449.
- **Steps:**
  1. `gh pr checks <PR> --watch` until green.
  2. Post PR review (`gh pr review <PR> --comment --body-file ...`).
  3. Spawn `kongming` for mandatory post-PR review gate and post assessment on PR + issue #1449.
  4. Apply `ready to ship beta` to PR + issue #1449 (remove `in progress`).
  5. Post POT comment on issue #1449 with SHA-pinned links for all 12 screenshots and verify via `gh issue view 1449 --comments`.
  6. `gh pr merge <PR> --squash --delete-branch`, close plan index, and watch `develop` workflow runs for merge SHA to green.
  7. Remove clean feature worktree and emit Vietnamese completion report.
- **Success criteria:** PR merged, `develop` CI/deploy green, POT verified on #1449.
- **Verify:** `gh pr view <PR> --json state,mergeCommit` is `MERGED` and `gh run list --branch develop --commit <MERGE_SHA>` reports `success` on all runs.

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
