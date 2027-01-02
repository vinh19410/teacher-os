---
title: "Phase 2: tests-e2e-and-ship"
status: pending
---

# Phase 2: tests-e2e-and-ship

## Overview

Add comprehensive unit, integration, client UI, and targeted E2E coverage verifying parity across `/overview`, `/classes/:classId`, `/schedule`, `ClassCard`, and `ClassDetailView`, capture POT screenshots via `student-class-detail.spec.ts`, review, ship PR to `develop`, post POT on issue #1447, merge, and verify `develop` CI + staging deploy.

## Requirements

- [x] All 8 server parity scenarios tested in `apps/server/src/student.test.ts`.
- [x] `student-class.test.ts`, `student-schedule.test.ts`, `class-detail-view.test.tsx`, and `class-card.test.tsx` updated/expanded.
- [x] `apps/e2e/specs/student-class-detail.spec.ts` asserts `card` contains `Buổi 1/4`.
- [x] Local checks (`pnpm check`, `pnpm check-types`, targeted Vitest suites, targeted E2E spec with `CAPTURE_POT=1 POT_PREFIX=1447`) pass.
- [x] Unrelated `student-nav-*.png` overwrites restored before commit.
- [x] POT comment with pinned SHA screenshot permalinks posted on issue #1447, PR merged to `develop`, CI green.

## Tasks & Steps

### Task 2.1 — Add unit, integration, client, and E2E tests
- **Goal:** Cover every edge case required by #1447 and lock parity between card and detail.
- **Target files:** `apps/server/src/routes/student-class.test.ts`, `apps/server/src/student.test.ts`, `apps/server/src/routes/student-schedule.test.ts`, `apps/student/src/components/class/class-detail-view.test.tsx`, `apps/student/src/components/overview/class-card.test.tsx`, `apps/e2e/specs/student-class-detail.spec.ts`.
- **Steps:**
  1. Update `student-class.test.ts` for the required 4th arg on `toStudentClass` and assert `progress` overrides raw `row.sessionsTotal`.
  2. Add parity suite in `student.test.ts` covering: 0 held (`0/N` ignoring stale `99`), 0 rows fallback (active/invited/manual `0/0`), mixed (`completed` present/late/unexcused + `absent` excused/null + `cancelled` + `upcoming`), `holiday` + makeup, `excused_shift` + makeup, `paused` class across all 3 endpoints, legacy undated class (`date: null`), and multi-student isolation.
  3. In `student-schedule.test.ts`, assert `class-1` returns `sessionsDone: 0, sessionsTotal: 2` (ignoring stale `sessionsDone: 2` and Quân's absence).
  4. In `class-detail-view.test.tsx`, add combined status test (`holiday` + `excused_shift` + `cancelled` + `absent` + `completed` + `upcoming`) and empty-lessons fallback (`0/8`).
  5. In `class-card.test.tsx`, assert `Buổi 0/5` (`0%` bar) and `Buổi 2/5` (`40%` bar).
  6. In `student-class-detail.spec.ts`, assert `await expect(card).toContainText("Buổi 1/4");` next to the `card` check.
- **Success criteria:** All test files compile and pass.
- **Verify:** `pnpm check && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server exec vitest run src/routes/student-class.test.ts src/student.test.ts src/routes/student-schedule.test.ts src/routes/student-session-detail.test.ts && pnpm --filter student exec vitest run src/components/class/class-detail-view.test.tsx src/components/overview/class-card.test.tsx test/class-detail.test.tsx` exits 0.

### Task 2.2 — Run targeted E2E and capture POT screenshots
- **Goal:** Verify real browser rendering and capture POT images for #1447 without running full E2E.
- **Target files:** `plans/reports/1447-*.png` (generated).
- **Steps:**
  1. Run `CAPTURE_POT=1 POT_PREFIX=1447 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-class-detail.spec.ts`.
  2. Immediately check `git status --short` and restore `plans/261019-0648-student-portal-nav-menu/screenshots/` if touched.
  3. Inspect `plans/reports/1447-*.png` visually with `read_file`.
- **Success criteria:** Spec passes, card displays `Buổi 1/4`, detail ring displays `1/4`, no secrets/PII, no unrelated screenshot modifications.
- **Verify:** E2E command exits 0 and `git diff -- plans/261019-0648-student-portal-nav-menu/screenshots/` is empty.

### Task 2.3 — Review, ship beta PR, post POT, merge, and watch CI
- **Goal:** Complete code review, Kongming advisory checkpoints, PR to `develop`, POT comment on #1447, merge, and green `develop` CI.
- **Target files:** `plans/journals/270102-1447-student-class-card-session-progress.md`, `CHANGELOG.md` (if `[Unreleased]` present), plan directory.
- **Steps:**
  1. Run fresh-context `code-reviewer` on `git diff origin/develop`; resolve Critical/Important items.
  2. Run `kongming` pre-ship checkpoint; write journal entry; finalize plan status (`ak plan check`, `ak plan update --status completed`).
  3. Merge `origin/develop` if updated, commit owned files, push branch, open PR to `develop`, link PR in plan index.
  4. Watch PR checks, review PR diff, run Kongming post-PR-green checkpoint, post assessment on PR + issue #1447.
  5. Apply `ready to ship beta` label to PR & issue (remove `in progress`/`ready to cook`), post POT comment with commit-SHA permalinks to #1447.
  6. Squash-merge PR into `develop`, watch `ci.yml` and `deploy-staging.yml` to green, then `ak plan close`.
- **Success criteria:** PR merged, `develop` CI + staging deploy green, POT comment verified on #1447.
- **Verify:** `gh pr view <pr> --json state,mergedAt` shows merged and `gh run list --branch develop --commit <merge-sha>` shows all runs `success`.

## Todo

- [x] Task 2.1 — Add unit, integration, client, and E2E tests and run local gates
- [x] Task 2.2 — Run targeted E2E with `CAPTURE_POT=1 POT_PREFIX=1447` and verify screenshots
- [x] Task 2.3 — Code review, Kongming checkpoints, ship PR, post POT, merge, and watch CI

## Success Criteria

- All local checks, targeted E2E, PR checks, and post-merge `develop` workflows pass green; issue #1447 has a verified POT comment with pinned SHA screenshot links.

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
