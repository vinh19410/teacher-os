# Phase 03: Review, Ship & Merge

## Tasks

### Task 3.1 — Local code review, merge-risk scoring, and pre-ship `kongming` checkpoint
- **Goal:** Obtain fresh-context review, merge-risk score, and advisory go/no-go before committing and opening the PR.
- **Target files and symbols:** `git diff origin/develop`.
- **Steps:**
  1. Spawn fresh-context `code-reviewer` subagent on `git diff origin/develop` against #1451 ACs; fix any Critical/Important findings and re-run affected gates.
  2. Spawn second fresh read-only `code-reviewer` subagent for merge-risk scoring.
  3. Spawn `kongming` with test, Chromium, E2E, `design:compare`, review, and merge-risk evidence for go/no-go.
- **Success criteria:** Zero unresolved Critical/Important findings; `kongming` go.
- **Verify:** Re-run checks exit 0 if any edits were made.

### Task 3.2 — Commit, push, and open beta PR to `develop`
- **Goal:** Commit strictly #1451-owned files, push branch, and open Vietnamese PR targeting `develop` with SHA-pinned screenshot permalinks.
- **Target files and symbols:** 5 source files, 5 test files, plan folder, 21 PNGs in `plans/reports/1451-*.png`.
- **Steps:**
  1. Fetch and merge `origin/develop` if advanced; re-run affected checks if merged.
  2. Update `plan.md` frontmatter `status: completed` (and `ak plan update --status completed` if tracked).
  3. Commit with `fix(web,student,ui): prevent mobile tuition amount line breaks (#1451)` (no AI references) and push to `origin/fix/1451-tuition-amount-mobile-wrap`.
  4. Open PR targeting `develop` linking `#1451` and record `--linked-pr`.
- **Success criteria:** PR URL created and working tree clean.
- **Verify:** `gh pr view <PR> --json url,baseRefName,headRefName` shows `baseRefName: "develop"`.

### Task 3.3 — Review PR, post `kongming` gate, label, merge, watch `develop` CI/Deploy, and post POT
- **Goal:** Converge PR checks, post PR review + `kongming` comments + POT comment on #1451, merge to `develop`, verify `develop` CI & `Deploy Staging` green, close plan index, and remove clean worktree.
- **Target files and symbols:** GitHub PR & Issue #1451.
- **Steps:**
  1. `gh pr checks <PR> --watch` until all terminal green.
  2. Post PR review via `gh pr review <PR> --comment --body-file ...`.
  3. Spawn `kongming` for mandatory post-PR review gate; post assessment + concrete next steps on PR and issue #1451 (redacting secrets and honoring repo attribution policy).
  4. Add `ready to ship beta` to PR and issue #1451; remove `in progress` from issue #1451.
  5. Squash-merge PR (`gh pr merge <PR> --squash --delete-branch`), capture `MERGE_SHA`, confirm all 21 PNGs exist in `MERGE_SHA`, and close plan index if matched.
  6. Watch all `develop` CI & `Deploy Staging` runs for `MERGE_SHA` until terminal `success`.
  7. Post mandatory POT comment on issue #1451 with `MERGE_SHA`-pinned image URLs and verify via `gh issue view 1451 --comments`.
  8. Remove clean worktree and emit final Vietnamese `Vibe Result` report.
- **Success criteria:** PR merged, `develop` CI + `Deploy Staging` green, POT comment verified on #1451.
- **Verify:** `gh pr view <PR> --json state,mergeCommit` is `MERGED` and all runs for `MERGE_SHA` report `success`.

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
