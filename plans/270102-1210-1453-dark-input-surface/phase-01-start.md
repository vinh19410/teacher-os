---
phase: 1
title: "Phase 1: TDD Tokens & Components"
status: todo
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: TDD Tokens & Components

## Goal

Add `--input-surface` and `--input-surface-hover` semantic tokens in `packages/ui/src/styles/globals.css`, migrate all 39 source files and 4 existing unit tests off `dark:bg-input/*`, add `packages/ui/src/lib/input-surface-tokens.test.tsx`, and update `DESIGN.md` using TDD Red → Green.

## Files to Create / Modify

- Create: `packages/ui/src/lib/input-surface-tokens.test.tsx`
- Modify (tests):
  - `apps/web/src/components/ui/chip-filter.test.tsx`
  - `apps/web/src/components/ui/chip-multi.test.tsx`
  - `apps/student/test/class-primitives.test.tsx`
  - `apps/student/test/placement-test.test.tsx`
- Modify (tokens & docs):
  - `packages/ui/src/styles/globals.css`
  - `DESIGN.md`
- Modify (39 source files):
  - `packages/ui/src/components/input.tsx`
  - `packages/ui/src/components/textarea.tsx`
  - `packages/ui/src/components/web-kit/field.tsx`
  - `packages/ui/src/components/web-kit/chip-filter.tsx`
  - `packages/ui/src/components/web-kit/button.tsx`
  - `packages/ui/src/components/button.tsx`
  - `packages/ui/src/components/back-button.tsx`
  - `packages/ui/src/components/bubble.tsx`
  - `packages/ui/src/components/checkbox.tsx`
  - `packages/ui/src/components/date-picker-input.tsx`
  - `packages/ui/src/components/feedback/auto-trigger-rule-dialog.tsx`
  - `packages/ui/src/components/feedback/feedback-form-fields.tsx`
  - `packages/ui/src/components/input-group.tsx`
  - `apps/web/src/components/assignments/edit-assignment-deadline-modal.tsx`
  - `apps/web/src/components/auth/auth-tabs.tsx`
  - `apps/web/src/components/classes/assign-class-prompt-modal.tsx`
  - `apps/web/src/components/command-search/command-search.tsx`
  - `apps/web/src/components/google-oauth-button.tsx`
  - `apps/web/src/components/grading/communication-score-input.tsx`
  - `apps/web/src/components/grading/submission-view.tsx`
  - `apps/web/src/components/leads/placement-grading-fields.tsx`
  - `apps/web/src/components/modals/confirm-opening-modal.tsx`
  - `apps/web/src/components/tuition/revenue-chart.tsx`
  - `apps/web/src/components/ui/chip-multi.tsx`
  - `apps/web/src/components/ui/tabs.tsx`
  - `apps/web/src/routes/_auth/assignments/index.tsx`
  - `apps/student/src/components/auth/auth-field.tsx`
  - `apps/student/src/components/auth/auth-tabs.tsx`
  - `apps/student/src/components/auth/google-oauth-button.tsx`
  - `apps/student/src/components/feedback/student-feedback-modal.tsx`
  - `apps/student/src/components/practice/practice-filters.tsx`
  - `apps/student/src/components/ui/tabs.tsx`
  - `apps/lms/src/components/auth/auth-field.tsx`
  - `apps/lms/src/components/auth/auth-tabs.tsx`
  - `apps/lms/src/components/auth/blocked-account-card.tsx`
  - `apps/lms/src/components/auth/google-oauth-button.tsx`
  - `apps/admin/src/components/auth/auth-field.tsx`
  - `apps/admin/src/components/auth/google-oauth-button.tsx`
  - `apps/admin/src/routes/_auth/library/tests/index.tsx`

## Tasks & Steps

### Task 1.1 — Add failing token contrast test and update 4 existing unit tests (TDD Red)
- **Goal**: Prove current CSS tokens and components fail assertions for `--input-surface`, `--input-surface-hover`, and `dark:bg-input-surface`.
- **Target files and symbols**:
  - `packages/ui/src/lib/input-surface-tokens.test.tsx` (new, following `evidence-highlights.test.ts`)
  - `apps/web/src/components/ui/chip-filter.test.tsx` (lines 47, 54, 55)
  - `apps/web/src/components/ui/chip-multi.test.tsx` (lines 62, 69, 70)
  - `apps/student/test/class-primitives.test.tsx` (line 338)
  - `apps/student/test/placement-test.test.tsx` (line 1757)
- **Steps**:
  1. Create `packages/ui/src/lib/input-surface-tokens.test.tsx` (`.tsx` so JSX compiles under `tsc --noEmit` and Vitest) checking:
     - `:root` keeps `--input: oklch(0.556 0 0)` and defines `--input-surface: transparent`, `--input-surface-hover: var(--accent)`.
     - `.dark` keeps `--input: oklch(0.708 0 0)` and defines `--input-surface` / `--input-surface-hover` as valid `oklch(L C h / P%)` (extend `parseOklch` to parse optional `/ P%` alpha).
     - `@theme inline` maps `--color-input-surface` and `--color-input-surface-hover`.
     - **Gamma-encoded sRGB** alpha-composited contrast in dark mode (`encodeSrgb(linear)` → `top * a + bot * (1 - a)` → `srgbToLinear` → WCAG relative luminance; do NOT blend in linear sRGB): `mutedFg` vs surface on `--background`, `--card`, `card+muted/30`, `card+muted/50`, `--muted`, and vs hover on `--background`, `--card`, `card+muted/30`, `card+muted/50` all `>= 4.5`; `fg` vs surface on `--muted` `>= 4.5`; border `--input` vs `--background`, `--card`, `--muted`, and surfaces all `>= 3.0`; relative luminance strictly increases from parent → resting → hover.
     - `cn` (twMerge) overrides `dark:bg-input-surface` with `dark:bg-transparent` and `dark:hover:bg-input-surface-hover` with `dark:hover:bg-input-surface`.
     - Rendered class strings of `Input`, `Textarea`, `web-kit/field` (`Input`, `Select`, `Textarea`), `ChipFilter`, `BackButton`, `Button` (`variant="outline"`), `web-kit/Button` (`variant="outline"`), and `InputGroup` include `dark:bg-input-surface` and exclude legacy `dark:bg-input/30`, `dark:hover:bg-input/50`, and `dark:disabled:bg-input/80`.
     - Rendered `InputGroupInput` and `InputGroupTextarea` include `dark:bg-transparent` and exclude `dark:bg-input-surface`.
     - Rendered `Bubble` (`variant="outline"`) includes `dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-input-surface-hover`, and `buttonVariants({ variant: "outline", className: "dark:hover:bg-input-surface" })` excludes `dark:hover:bg-input-surface-hover`.
  2. Update assertions in `chip-filter.test.tsx`, `chip-multi.test.tsx`, `class-primitives.test.tsx`, and `placement-test.test.tsx` to expect `dark:bg-input-surface` (and `dark:hover:bg-input-surface-hover` where applicable) plus negative assertions against legacy `dark:bg-input/30`.
  3. Run the 5 test files under Node 24.
- **Success criteria**: All 5 test files fail due to missing `--input-surface` tokens and `dark:bg-input-surface` classes.
- **Verify**: Test command exits non-zero with assertion failures; passing before editing production code is a failure.

### Task 1.2 — Define tokens, migrate 39 source files, update DESIGN.md (TDD Green)
- **Goal**: Implement `--input-surface` (`oklch(1 0 0 / 7%)`) and `--input-surface-hover` (`oklch(1 0 0 / 11%)`) and remove all `bg-input/*` utility usages across `packages/` and `apps/`.
- **Target files and symbols**:
  - `packages/ui/src/styles/globals.css` (`:root`, `.dark`, `@theme inline`)
  - All 39 source files listed above
  - `DESIGN.md` (Tokens section, line 79, line 88)
- **Steps**:
  1. Edit `packages/ui/src/styles/globals.css` to add `--input-surface` and `--input-surface-hover` in `:root`, `.dark`, and `@theme inline` without changing `--input`.
  2. Update all 39 source files, handling the 3 special cases explicitly:
     - `packages/ui/src/components/input.tsx:12` & `textarea.tsx:9`: replace `dark:bg-input/30` with `dark:bg-input-surface` and remove `dark:disabled:bg-input/80`.
     - `apps/admin/src/routes/_auth/library/tests/index.tsx:248`: replace `dark:hover:bg-input/30` with `dark:hover:bg-input-surface`.
     - `packages/ui/src/components/bubble.tsx:31`: replace `dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-input/30` with `dark:[&>[data-slot=bubble-content]:is(button,a):hover]:bg-input-surface-hover`.
     - All remaining files: `dark:bg-input/30` → `dark:bg-input-surface`, `dark:hover:bg-input/50` → `dark:hover:bg-input-surface-hover`.
  3. Update `DESIGN.md` (Tokens note for `--input-surface*`, plus `BackButton` and `ChipFilter`/`ChipMulti` class references).
  4. Run `pnpm check:fix` (Biome class sorting) using Node 24.
  5. Verify `git grep -En "bg-input([^a-zA-Z0-9_-]|$)" -- packages/ apps/ DESIGN.md ':!packages/ui/src/lib/input-surface-tokens.test.tsx' ':!apps/web/src/components/ui/chip-filter.test.tsx' ':!apps/web/src/components/ui/chip-multi.test.tsx' ':!apps/student/test/class-primitives.test.tsx' ':!apps/student/test/placement-test.test.tsx'` returns 0 lines.
  6. Run the 5 test files under Node 24.
- **Success criteria**: Zero legacy `bg-input` utilities remain in source/docs and all 5 targeted test files pass.
- **Verify**: The regex `git grep` command above exits 1 (0 matches) and all 5 test files exit 0.

## Todo

- [x] Task 1.1: Add failing token contrast test and update 4 existing unit tests (TDD Red)
- [x] Task 1.2: Define tokens, migrate 39 source files, update DESIGN.md (TDD Green)

## Success Criteria

- Both TDD Red and TDD Green states are verified mechanically.
- Only scoped files (globals.css, 39 source files, 5 test files, DESIGN.md) are modified.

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
