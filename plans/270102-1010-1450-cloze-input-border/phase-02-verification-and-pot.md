---
title: "Phase 2: Verification & POT"
status: todo
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Verification & POT

## Goal

Verify lint, types, 4 workspace unit suites, 2 targeted E2E specs, `design:compare --screens s-quiz-listening`, real-browser computed WCAG contrast, 320px reflow, Tab focus ring, and capture POT screenshots for issue #1450.

## Files to Create / Modify

- Create (artifacts): `plans/reports/1450-*.png`
- Modify (if clean): `plans/261020-1446-378-redesign-design-v2/screenshots/s-quiz-listening/*.png`

## Tasks & Steps

### Task 2.1 — Run lint, typecheck, and 4 workspace unit suites
- **Goal**: Confirm zero regressions across shared UI and all consuming portals.
- **Target files and symbols**: Repository-wide checks (`@teacher-os/ui`, `web`, `student`, `admin`).
- **Steps**:
  1. Using Node 24 (`v24.22.2`), run `pnpm check && pnpm check-types`.
  2. Run `pnpm --filter @teacher-os/ui test`, `pnpm --filter web test`, `pnpm --filter student test`, `pnpm --filter admin test`.
- **Success criteria**: Every check and test suite exits 0 (including `apps/student/test/quiz-paper.test.tsx` and `apps/web/src/components/assignments/cloze-stem.test.tsx`).
- **Verify**: All 6 commands exit 0 with zero failed tests.

### Task 2.2 — Run 2 targeted E2E specs on isolated ports
- **Goal**: Verify student quiz take/review and listening map pin flows end-to-end without running the full E2E suite.
- **Target files and symbols**: `apps/e2e/specs/student-quiz-take-review.spec.ts`, `apps/e2e/specs/assignment-prompt-map-listening.spec.ts`.
- **Steps**:
  1. Run with isolated ports `8100–8105`:
     `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-take-review.spec.ts specs/assignment-prompt-map-listening.spec.ts`.
- **Success criteria**: Both specs pass without infrastructure errors.
- **Verify**: Command exits 0 and reports both spec files passed.

### Task 2.3 — Run `design:compare` for `s-quiz-listening`
- **Goal**: Refresh visual comparison screenshots strictly for `s-quiz-listening`.
- **Target files and symbols**: `plans/261020-1446-378-redesign-design-v2/screenshots/s-quiz-listening/*.png`.
- **Steps**:
  1. Run `pnpm design:compare --screens s-quiz-listening --force`.
  2. If `fetch-design.sh` fails due to external repo access, fall back to `--side app --force` and document the reason.
  3. Inspect `git status` to ensure no screen outside `s-quiz-listening` was touched.
- **Success criteria**: Command exits 0 and only `s-quiz-listening` screenshots change (if any).
- **Verify**: `design:compare` exits 0 and `git status` shows no unrelated screenshot files.

### Task 2.4 — Real-browser computed contrast, a11y checks & POT screenshots
- **Goal**: Prove actual compiled CSS contrast >= 3:1, unchanged verdict colors/styles, equal empty blank widths, 320px reflow, Tab focus ring, and inspect screenshots across viewports and themes.
- **Target files and symbols**: Temporary scratch script outside repo; output images in `plans/reports/1450-*.png`.
- **Steps**:
  1. Run a temporary Playwright script (stored in session scratch dir) against the isolated e2e stack seeding:
     - Listening Sentence completion (3 blanks: `Booking reference: ______`, `Số điện thoại liên hệ: ______`, `Ghi chú bổ sung: ______` with answers of lengths 6, 10, 7).
     - Listening Map labelling with a dual-tone SVG map (light left half `#f8fafc`, dark right half `#1e3a5f`) and 3 pins spanning both tones.
  2. Assert in compiled DOM via `getComputedStyle`:
     - Take mode `ClozeStemText` and `PinOverlay` `borderBottomColor` contrast vs container/input background >= 3.0 in both light and dark.
     - Review mode `correct` matches `--verdict-correct`, `wrong` matches `--verdict-wrong`, `skipped` matches `--border` and `borderBottomStyle === "dashed"`.
     - Empty interactive cloze blank widths differ by ≤ 0.5px.
     - `320×568` has `scrollWidth <= clientWidth`.
     - Tab focus shows non-`none` `boxShadow` (`--focus-ring`).
     - Light/dark toggle persists after reload.
  3. Save POT screenshots to `plans/reports/`:
     - `1450-cloze-take-{1440,768,375}-{light,dark}.png`
     - `1450-cloze-review-1440-{light,dark}.png`
     - `1450-pin-overlay-1440-{light,dark}.png`
     - `1450-pin-overlay-review-1440-{light,dark}.png`
  4. Visually inspect the generated images via `read_file`.
- **Success criteria**: All DOM assertions pass and every screenshot renders cleanly with clear input borders and unchanged verdicts.
- **Verify**: Scratch verification script exits 0 and prints PASS with measured contrast ratios >= 3.0; all 12 PNG files exist in `plans/reports/`.

## Todo

- [x] Task 2.1: Run lint, typecheck, and 4 workspace unit suites
- [x] Task 2.2: Run 2 targeted E2E specs on isolated ports
- [x] Task 2.3: Run `design:compare --screens s-quiz-listening --force`
- [x] Task 2.4: Run real-browser computed contrast/a11y checks and inspect 12 POT screenshots

## Success Criteria

- Every mechanical check passes on Node 24 with real compiled CSS evidence.
- Visual review confirms legible borders on both light/dark themes and light/dark map regions.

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
