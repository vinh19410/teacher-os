---
title: "Phase 2: Verify and ship beta"
status: todo
---

# Phase 2: Verify and ship beta

## Goal
Stress-test all 3 fixes under repeat runs, pass all local quality gates, complete independent code review + merge-risk assessment, ship a beta PR into `develop`, merge after CI green, verify post-merge `develop` CI, and post the mandatory POT comment on issue #1364.

## Files to Create / Modify
- Modify: `CHANGELOG.md` (add `## 2026-12-29` `### Fixed` entry for #1364)
- Create: `plans/journals/261229-1364-timing-dependent-tests.md`

## Tasks & Steps

### Task 2.1 — Stress test Vitest (20 process runs) and targeted E2E (10x each, `--retries=0`)
- Goal: Prove none of the 3 tests flake under repeat execution without loosening assertions.
- Target files and symbols: `apps/web/src/components/leads/placement-submission-panel.test.tsx`, `apps/web/src/routes/_auth/templates/index.test.tsx`, `apps/web/src/routes/_auth/assignments/tests/import.test.tsx`, `apps/web/src/components/ui/modal.test.tsx`, `apps/e2e/specs/ai-exam-import-ac-003.spec.ts`, `apps/e2e/specs/message-templates.spec.ts`.
- Steps:
  1. Run the 4 Vitest files 20 times in separate processes.
  2. Run the 2 targeted E2E specs with `--repeat-each=10 --retries=0 --workers=2` and port override `8100/8101/8105` (never run full E2E suite locally).
- Success criteria: 20/20 Vitest runs exit 0 with 0 `ReferenceError`; 20/20 E2E runs pass on first attempt (0 failed, 0 flaky).
- Verify: Both commands exit 0 with zero failures/flakiness.

### Task 2.2 — Local quality gates, code review, merge risk, and beta PR ship
- Goal: Pass repo gates, address review findings, ship beta PR to `develop`, merge on green CI, watch post-merge CI, and post POT on #1364.
- Target files and symbols: `CHANGELOG.md`, `plans/journals/261229-1364-timing-dependent-tests.md`, `plans/261229-0129-1364-timing-dependent-tests/plan.md`.
- Steps:
  1. Run `pnpm exec biome check . && pnpm check-types && pnpm test`.
  2. Run fresh `code-reviewer` review (`--pending`) and separate fresh merge-risk assessment; fix any Critical/Important findings and re-verify.
  3. Run Kongming checkpoints (post-implementation, post-review/merge-risk, and post-PR-CI-green).
  4. Update `CHANGELOG.md`, write journal, finalize plan (`ak plan update ... --status completed`), commit, push, create beta PR targeting `develop`.
  5. Review/reply PR, wait for PR checks green, apply `ready to ship beta` label, merge into `develop`, watch `develop` CI/deploy, close plan index, and post mandatory Vietnamese POT comment on #1364.
- Success criteria: All checks green, PR merged, `develop` CI green, POT posted and verified on #1364.
- Verify: `gh pr view` shows `MERGED`, `gh run list --branch develop` shows green CI for merge commit, `gh issue view 1364 --comments` shows POT comment.

## Todo
- [x] Task 2.1 complete and verified
- [x] Task 2.2 complete and verified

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
