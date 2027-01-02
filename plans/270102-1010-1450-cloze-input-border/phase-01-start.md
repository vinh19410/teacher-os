---
title: "Phase 1: TDD Implementation"
status: todo
priority: P1
effort: "45m"
dependencies: []
---

# Phase 1: TDD Implementation

## Goal

Update `ClozeStemText` and `PinOverlay` using TDD so take/preview blanks use `border-input` and review verdict classes stay mutually exclusive and visually unchanged (`skipped` uses `border-b-border` instead of dead `border-b-meta`).

## Files to Create / Modify

- Modify: `packages/ui/src/components/assignments/cloze-stem.test.tsx`
- Create: `packages/ui/src/components/assignments/pin-overlay.test.tsx`
- Modify: `packages/ui/src/components/assignments/cloze-stem.tsx`
- Modify: `packages/ui/src/components/assignments/pin-overlay.tsx`

## Tasks & Steps

### Task 1.1 — Add failing unit tests for ClozeStemText and PinOverlay (TDD Red)
- **Goal**: Prove existing code fails assertions for `border-input`, mutual exclusion with verdicts, and `border-b-border` on `skipped`.
- **Target files and symbols**:
  - `packages/ui/src/components/assignments/cloze-stem.test.tsx` (`ClozeStemText`)
  - `packages/ui/src/components/assignments/pin-overlay.test.tsx` (`PinOverlay`)
- **Steps**:
  1. In `cloze-stem.test.tsx`, add assertions verifying take and preview modes include class token `border-input` and exclude `border-border`; verdicts `correct`/`wrong`/`skipped` exclude `border-input`/`border-border` (for `correct`/`wrong`) and `border-b-meta` (for `skipped`) while emitting `border-b-verdict-correct`, `border-b-verdict-wrong`, and `border-b-border` respectively; two empty interactive blanks with `answer="a"` and `answer="internationalization"` both render `width:6ch` and leak neither answer.
  2. Create `pin-overlay.test.tsx` verifying take and preview modes include `border-input`, `border`, `border-b-2`, `w-16` and exclude `border-border`; review verdicts `correct`/`wrong`/`skipped` exclude `border-input` and emit `border-verdict-correct`, `border-verdict-wrong`, and `border-dashed`/`border-border`.
  3. Run `pnpm --filter @teacher-os/ui test src/components/assignments/cloze-stem.test.tsx src/components/assignments/pin-overlay.test.tsx` (Node 24).
- **Success criteria**: Tests fail on the current implementation because `border-input` and `border-b-border` are missing.
- **Verify**: Command exits non-zero with assertion failures for `border-input` / `border-b-border`; passing before editing production code is a failure.

### Task 1.2 — Apply minimal border token fix in ClozeStemText and PinOverlay (TDD Green)
- **Goal**: Switch take/preview inputs to `border-input` and replace dead `border-b-meta` with `border-b-border` without altering any other styling or contract.
- **Target files and symbols**:
  - `packages/ui/src/components/assignments/cloze-stem.tsx` (`VERDICT_INPUT_CLASSES`, `blankInput`)
  - `packages/ui/src/components/assignments/pin-overlay.tsx` (`PinOverlay`)
- **Steps**:
  1. In `cloze-stem.tsx`, change `VERDICT_INPUT_CLASSES.skipped` from `"border-b-meta border-dashed text-muted-foreground"` to `"border-b-border border-dashed text-muted-foreground"`.
  2. In `cloze-stem.tsx` `blankInput`, remove `border-border` from the base string and pass `verdict ? VERDICT_INPUT_CLASSES[verdict] : "border-input"`.
  3. In `pin-overlay.tsx` `PinOverlay`, remove `border-border` from the input base string and pass `verdict ? VERDICT_PIN_CLASSES[verdict] : "border-input"`.
  4. Run `pnpm check:fix` to satisfy Biome class sorting (`nursery.useSortedClasses`).
  5. Re-run `pnpm --filter @teacher-os/ui test src/components/assignments/cloze-stem.test.tsx src/components/assignments/pin-overlay.test.tsx`.
- **Success criteria**: All assertions in both unit test files pass and no unrelated files are modified.
- **Verify**: `pnpm --filter @teacher-os/ui test src/components/assignments/cloze-stem.test.tsx src/components/assignments/pin-overlay.test.tsx` exits 0 with all tests passed.

## Todo

- [x] Task 1.1: Write failing unit tests for `ClozeStemText` and `PinOverlay`
- [x] Task 1.2: Implement minimal fix in `cloze-stem.tsx` and `pin-overlay.tsx` and pass unit tests

## Success Criteria

- Both unit test files fail first (Red) and pass after the fix (Green).
- Only the 4 scoped files are modified in this phase.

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
