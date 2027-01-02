---
phase: 2
title: "Phase 2: Verification & POT"
status: todo
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Verification & POT

## Goal

Verify lint, typecheck, 5 workspace unit suites, 3 targeted E2E specs, `design:compare`, real-browser Chromium computed contrast/a11y checks on the 3 reported screens plus `Tabs`/`BackButton`/`Button outline`, and visually inspect all 11 POT screenshots under `plans/reports/1453-*.png`.

## Files to Create / Modify

- Create (artifacts): `plans/reports/1453-*.png` (11 PNG files)
- Modify (only if clean and in-scope): `plans/261020-1446-378-redesign-design-v2/screenshots/...`

## Tasks & Steps

### Task 2.1 — Run lint, typecheck, and 5 workspace unit suites
- **Goal**: Confirm zero regressions across shared UI and all 4 consuming apps.
- **Target files and symbols**: Repository-wide checks (`@teacher-os/ui`, `web`, `student`, `admin`, `lms`).
- **Steps**:
  1. With Node 24 (`v24.22.2`) on `PATH`, run `pnpm check && pnpm check-types`.
  2. Run `pnpm --filter @teacher-os/ui test`, `pnpm --filter web test -- --maxWorkers=2`, `pnpm --filter student test`, `pnpm --filter admin test`, `pnpm --filter lms test`.
- **Success criteria**: All 7 commands exit 0 with zero failed tests.
- **Verify**: Every command exits 0 and prints passing counts with 0 failures.

### Task 2.2 — Run 3 targeted E2E specs on isolated ports
- **Goal**: Verify debt ledger filters, placement tabs dark contrast, and admin self-study illustrations end-to-end without running the full E2E suite.
- **Target files and symbols**: `apps/e2e/specs/debt-ledger-filters.spec.ts`, `apps/e2e/specs/student-placement-test.spec.ts`, `apps/e2e/specs/admin-self-study-illustrations.spec.ts`.
- **Steps**:
  1. Run with Node 24 and ports `8100–8105`:
     `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/debt-ledger-filters.spec.ts specs/student-placement-test.spec.ts specs/admin-self-study-illustrations.spec.ts`.
- **Success criteria**: All 3 specs pass without infrastructure errors.
- **Verify**: Command exits 0 and reports all 3 spec files passed.

### Task 2.3 — Run `design:compare` for affected screens
- **Goal**: Capture comparison checks for `t-assignments`, `t-grading`, `t-tuition`, `login-teacher`.
- **Target files and symbols**: `scripts/design-compare/capture.mjs`.
- **Steps**:
  1. With Node 24, run `pnpm design:compare --screens t-assignments,t-grading,t-tuition,login-teacher --force`.
  2. If `fetch-design.sh` fails due to external repo access, fall back to `--side app --force` and record why.
  3. Inspect `git status` and revert any unrelated/stale comparison baseline diff if it points to wrong screens (precedent PR #1477).
- **Success criteria**: `design:compare` exits 0 and `git status` stays clean of unrelated files.
- **Verify**: Command exits 0; only clean in-scope files remain modified.

### Task 2.4 — Real-browser Chromium computed contrast checks & 11 POT screenshots
- **Goal**: Measure compiled CSS contrast via 1×1 `<canvas>` oklch/alpha decoder in real Chromium and capture visual proof across 3 viewports × 2 themes plus grading, admin packs, and tabs/controls.
- **Target files and symbols**: Temporary scratch script in `<Artifact Directory Path>/scratch/verify-1453.mjs` (never committed); output images in `plans/reports/1453-*.png`.
- **Steps**:
  1. Start isolated unified E2E stack bound explicitly to loopback: API `http://localhost:8100` (`E2E_HOSTNAME=127.0.0.1`) and unified LMS `http://localhost:8101` (`HOST=127.0.0.1`) serving `/teacher/debts`, `/teacher/grading/<attemptId>`, and `/platform/library/packs` (no port `8104` exists in the unified stack). Use fresh seeded DB only (never dev server `8000/8001/8004`) because this repo is `PUBLIC`.
  2. Measure and assert in compiled DOM:
     - `/teacher/debts` (dark & light): search input placeholder `>= 4.5:1`, border `>= 3.0:1`; unselected `ChipFilter` count badge rest AND hover `>= 4.5:1`, border `>= 3.0:1`.
     - `/teacher/grading/<attemptId>` (dark & light): comment `Textarea` placeholder `>= 4.5:1`, border `>= 3.0:1`; `BackButton` and outline `Button` border `>= 3.0:1` and visually brighter fill than parent.
     - `/platform/library/packs` (dark & light): search input & chip counts rest AND hover (`card + muted/30`) `>= 4.5:1`, borders `>= 3.0:1`.
     - Verify CSS cascade order in dark mode for controls combining `dark:bg-input-surface` with `hover:bg-accent` / `hover:bg-muted` / `hover:bg-background`.
     - Active `Tabs` (dark): text `>= 4.5:1`, border `>= 3.0:1`, background luminance strictly greater than `--muted` track.
     - `320×568` reflow (`scrollWidth <= clientWidth`) on `/teacher/debts` and `/platform/library/packs`.
     - Keyboard `Tab` focus ring (`boxShadow !== "none"`) and light/dark toggle persistence after reload.
  3. Capture 11 screenshots (no browser address bar/chrome, seeded data only):
     - `plans/reports/1453-debts-1440-{dark,light}.png`
     - `plans/reports/1453-debts-768-{dark,light}.png`
     - `plans/reports/1453-debts-375-{dark,light}.png`
     - `plans/reports/1453-grading-1440-{dark,light}.png`
     - `plans/reports/1453-admin-packs-1440-{dark,light}.png`
     - `plans/reports/1453-tabs-controls-1440-dark.png`
  4. Visually inspect all 11 PNG files via `read_file` for legibility AND zero PII/secrets/cookies/local paths (repo is `PUBLIC`).
  5. Stop all owned background server processes cleanly and remove temp build/log clutter (disk has ~7.7Gi free).
- **Success criteria**: Every DOM assertion passes and all 11 screenshots show crisp legible text, clear borders, and distinguishable outline buttons, back buttons, and active tabs.
- **Verify**: Scratch script exits 0 printing PASS with measured ratios (`>= 4.5:1` / `>= 3.0:1`); all 11 PNG files exist in `plans/reports/` and are inspected.

## Todo

- [x] Task 2.1: Run lint, typecheck, and 5 workspace unit suites
- [x] Task 2.2: Run 3 targeted E2E specs on isolated ports
- [x] Task 2.3: Run `design:compare` for affected screens
- [x] Task 2.4: Real-browser Chromium computed contrast checks & 11 POT screenshots

## Success Criteria

- Mechanical gates pass on Node 24 with real compiled CSS evidence.
- Visual review confirms dark mode legibility and unchanged light mode.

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
