---
phase: 2
title: "Phase 2: Verify, Review & Ship Beta"
status: todo
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Verify, Review & Ship Beta

## Goal

Run all local quality gates, independent code review, merge-risk scoring, Kongming advisory checkpoints, ship beta PR to `develop`, converge CI, merge, and post the mandatory POT comment on issue #1127.

## Files to Create / Modify

- Modify: `CHANGELOG.md` (add `### Fixed` bullet under `## 2026-12-28` ending with `(#1127)`)
- Create: `plans/journals/261228-1127-attendance-d1-param-limit.md`

## Tasks & Steps

### Task 2.1 — Local Quality Gates & Code Review
- **Goal:** Confirm zero lint/type/test regressions and zero Critical/Important review findings.
- **Target files and symbols:** `apps/server/src/lib/attendance-service.ts`, `apps/server/src/lib/attendance-service-d1.test.ts`.
- **Steps:**
  1. Run `pnpm exec biome check . && pnpm check-types`.
  2. Run `pnpm --filter server test`.
  3. Spawn fresh read-only `code-reviewer` subagent for 2-pass review on `git diff` and fix any Critical/Important findings.
  4. Run Kongming advisory checkpoints after implementation and local review.
- **Success criteria:** Biome clean, type-check clean, server tests green, 0 unresolved Critical/Important review findings.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter server test` exits 0.

### Task 2.2 — Ship Beta PR, Review/Merge, CI Convergence & POT
- **Goal:** Ship a clean beta PR to `develop`, merge after green checks and Kongming post-PR gate, converge `develop` CI, and post POT on issue #1127.
- **Target files and symbols:** `CHANGELOG.md`, `plans/journals/261228-1127-attendance-d1-param-limit.md`, plan files.
- **Steps:**
  1. Update `CHANGELOG.md` under `## 2026-12-28` → `### Fixed` (Vietnamese, no secrets/PII, ending with `(#1127)`). Do NOT bump `package.json`.
  2. Write concise technical journal at `plans/journals/261228-1127-attendance-d1-param-limit.md`.
  3. Finalize plan (`ak plan check`, `ak plan update --status completed`), commit owned files, push, and create beta PR targeting `develop` with Vietnamese PR body validated by `/Users/vinhtran/Documents/project/personal/teacher-os/.claude/hooks/lib/pr-body-contract.cjs`.
  4. Review PR, wait for green PR checks, run mandatory post-PR Kongming gate (comment on PR and issue #1127), apply `ready to ship beta` label, merge PR (`--squash`), close plan index (`ak plan close`), and watch `develop` CI to green.
  5. Post mandatory POT comment on issue #1127 and verify with `gh issue view 1127 --comments`.
- **Success criteria:** PR merged to `develop`, `develop` CI green, POT comment verified on #1127.
- **Verify:** `gh pr view <PR> --json state,mergeCommit` shows `MERGED` and `gh run list --branch develop --commit <merge-sha>` shows `completed/success`.

## Todo

- [x] Task 2.1: Run Biome, type-check, server test suite, and local code review
- [x] Task 2.2: Ship beta PR, converge CI, merge to `develop`, and post POT on issue #1127

## Verification

- `pnpm exec biome check . && pnpm check-types` exits 0.
- `gh pr view <PR> --json body -q .body | node /Users/vinhtran/Documents/project/personal/teacher-os/.claude/hooks/lib/pr-body-contract.cjs` exits 0.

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
