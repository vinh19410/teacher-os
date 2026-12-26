---
phase: 4
title: "Phase 4: E2E, Visual POT & Verification Gates"
status: completed
priority: P1
effort: "1h"
dependencies: [3]
---

# Phase 4: E2E, Visual POT & Verification Gates

## Goal
Verify end-to-end behavior across `/teacher`, `/teacher/`, `/student/onboarding`, and `/login?returnUrl=%2Fteacher%2Fdashboard`, run `pnpm design:compare`, capture 3-viewport Light/Dark POT screenshots, and pass all repo quality gates.

## Files to Create / Modify
- Modify: `apps/e2e/specs/lms-unified-domain.spec.ts`
- Create (on verification): `plans/reports/966-wrong-role-notice-*.png`

## Tasks & Steps

### Task 4.1 — Add E2E tests for #966 in `apps/e2e/specs/lms-unified-domain.spec.ts`
- Goal: Prove student redirects from `/teacher` and `/teacher/` show the `"khu vực giáo viên"` banner, dismiss cleanly, do not reappear on reload or normal `/` `/login` navigation, work on `/student/onboarding`, and work after logging in via `/login?returnUrl=%2Fteacher%2Fdashboard`.
- Target files and symbols:
  - `apps/e2e/specs/lms-unified-domain.spec.ts`
- Steps:
  1. In `Cross-role prefix auto-redirect (preserve session, no signOut)`, add Test A (onboarded student visiting `/teacher` and `/teacher/`, asserting URL `/student`, `[data-testid="wrong-role-notice"]` text `"Tài khoản của bạn không có quyền truy cập khu vực giáo viên"`, dismiss via `"Đã hiểu"`, reload stays hidden, normal `/` & `/login` stay hidden, zero `sign-out` requests).
  2. Add Test B (un-onboarded student visiting `/teacher` lands on `/student/onboarding` with `[data-testid="wrong-role-notice"]` visible containing `"khu vực giáo viên"`).
  3. Add Test C (logged-out user opens `/teacher/dashboard` -> `/login?returnUrl=%2Fteacher%2Fdashboard` -> signs in as student -> lands on `/student` with `[data-testid="wrong-role-notice"]` visible containing `"khu vực giáo viên"`).
- Success criteria: Both `account-role-separation.spec.ts` and `lms-unified-domain.spec.ts` pass on isolated ports `8100`/`8101`/`8105`.
- Verify: `ss -ltnp` confirms ports `8100`/`8101`/`8105` free, then `E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/account-role-separation.spec.ts specs/lms-unified-domain.spec.ts` exits 0.

### Task 4.2 — Run `pnpm design:compare`, capture POT screenshots, & verify 320px/keyboard a11y
- Goal: Satisfy `REVIEW.md` and `AGENTS.md` UI verification gates and collect permanent POT evidence.
- Target files and symbols:
  - `plans/reports/966-wrong-role-notice-1440-light.png`
  - `plans/reports/966-wrong-role-notice-1440-dark.png`
  - `plans/reports/966-wrong-role-notice-768-light.png`
  - `plans/reports/966-wrong-role-notice-375-light.png`
  - `plans/reports/966-wrong-role-notice-375-dark.png`
- Steps:
  1. Run `pnpm design:compare` and confirm exit 0.
  2. Using a scratch Playwright script in the conversation scratch directory (with E2E API + LMS build on ports `8100`/`8101`, stopped cleanly afterward), capture the 5 PNGs above showing the live `WrongRoleNotice` banner after student visits `/teacher`, assert `scrollWidth <= 320` at 320px viewport, and assert keyboard Tab + Enter dismisses `"Đã hiểu"`.
  3. Inspect all 5 screenshots with `read_file` to verify contrast, layout, and zero clipping/overlap, and verify ports `8100`/`8101` are released.
- Success criteria: `pnpm design:compare` exits 0, all 5 screenshots are clean, 320px reflow and keyboard dismissal pass, and zero background servers remain.
- Verify: `ls -lh plans/reports/966-wrong-role-notice-*.png` shows 5 non-empty PNG files and `ss -ltnp | grep -E "8100|8101"` returns empty.

### Task 4.3 — Whole-worktree quality & test gates
- Goal: Confirm zero lint, type, or unit test regressions across all affected packages and apps.
- Target files and symbols: Whole workspace.
- Steps:
  1. Run `pnpm exec biome check .` (if formatting fails, run `pnpm check:fix` then re-run `pnpm exec biome check .`).
  2. Run `pnpm check-types`.
  3. Run unit tests for `@teacher-os/auth`, `@teacher-os/ui`, `lms`, `student`, `admin`, and `web`.
- Success criteria: Every command exits 0 with zero failures or skipped assertions.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/auth test && pnpm --filter @teacher-os/ui test && pnpm --filter lms test && pnpm --filter student test && pnpm --filter admin test && pnpm --filter web test` exits 0.

## Todo
- [x] Add targeted E2E tests in `apps/e2e/specs/lms-unified-domain.spec.ts` and run `account-role-separation.spec.ts` + `lms-unified-domain.spec.ts`
- [x] Run `pnpm design:compare`
- [x] Capture and inspect 3-viewport Light/Dark POT screenshots + 320px/keyboard checks
- [x] Pass `biome check`, `check-types`, and all workspace unit tests

## Success Criteria
All E2E specs, `design:compare`, POT screenshot checks, `biome check`, `check-types`, and workspace unit tests pass with exit code 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
