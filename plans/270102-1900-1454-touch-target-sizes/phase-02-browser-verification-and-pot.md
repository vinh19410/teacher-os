# Phase 2: Browser Verification & POT

## Goal
Verify every updated control in a real Chromium browser (bounding boxes, spacing, Tab order, focus rings, 320px reflow, light & dark themes) and capture clean POT screenshots under `plans/reports/1454-*.png`.

## Tasks

### Task 2.1 — Boot isolated local stack and run Playwright verification script
- **Goal:** Measure real `getBoundingClientRect()` on every control listed in `#1454` plus both student close buttons, verify Tab/focus behavior and `320px` reflow (`scrollWidth <= clientWidth`), and capture `1440×900`, `768×1024`, and `375×812` screenshots in light and dark themes.
- **Target files and symbols:** Scratch script outside repo (`<Artifact Directory Path>/scratch/verify-1454.mjs`); outputs `plans/reports/1454-*.png`.
- **Steps:**
  1. Boot isolated e2e API + built/dev apps on override ports (`8100/8101/8103/8104` or free ports) with seed data only.
  2. Run Playwright script to measure: modal close (`32×32`), syllabus `Sửa`/`↑`/`↓`/`Xóa` (`≥ 32×32`, gap `↓`↔`Xóa` `≥ 16px`), assignments title (`≥ 24px` tall, desktop row height unchanged), debts checkboxes (`32×32` `<label>`, clicking label toggles without navigating), login `Quên mật khẩu?` (`≥ 24px` tall, no overlap with password input), quiz highlighter dots (`28×28` button, `20×20` inner dot), admin `Xem đoạn đọc` (`≥ 24px` tall), student `StudentPreviewDialog` close (`32×32`), student `VocabCourseSwitcherDialog` close (`32×32`), and `320px` horizontal overflow `= 0`.
  3. Capture light + dark screenshots at `1440×900`, `768×1024`, and `375×812` covering affected views; inspect every PNG via `read_file`.
  4. Stop all background servers owned by this verification step.
- **Success criteria:** Every measured button meets target dimensions, zero horizontal overflow at 320px, zero broken/overlapping visuals, crisp focus rings in both themes.
- **Verify:** Script prints JSON/table with `PASS` for every assertion and exits `0`; every saved PNG inspected visually.

### Task 2.2 — Run targeted `design:compare`
- **Goal:** Satisfy `REVIEW.md` gate for UI PRs without committing unrelated baseline screenshot churn.
- **Target files and symbols:** `scripts/design-compare/capture.mjs` (read-only invocation).
- **Steps:**
  1. Run `pnpm design:compare --screens t-syllabus-detail,t-assignments,t-tuition,login-teacher,s-quiz-reading` (adjust to supported screen IDs if needed).
  2. Inspect `git status` and revert any baseline files outside `plans/reports/1454-*.png` if unintended churn occurs (record reason in PR body).
- **Success criteria:** `design:compare` exits `0` cleanly.
- **Verify:** Command exit code `0` and `git status` clean of unintended changes.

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
