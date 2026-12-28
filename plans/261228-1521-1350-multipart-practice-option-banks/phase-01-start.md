---
title: "Phase 1: Core quiz-review domain fixes (TDD)"
status: todo
---

# Phase 1: Core quiz-review domain fixes (TDD)

## Goal
Establish a single source of truth in `apps/server/src/lib/quiz-review.ts` for multi-part practice group flattening, live group resolution, snapshot immutability, and cross-part option bank isolation.

## Files to Create / Modify
- Create: `apps/server/src/lib/quiz-review.test.ts`
- Modify: `apps/server/src/lib/quiz-review.ts`

## Tasks & Steps

### Task 1.1 — Write failing unit tests (TDD Red)
- **Goal:** Encode all multi-part flattening, bank routing, snapshot immutability, and cross-part isolation invariants before editing production code.
- **Target files and symbols:** `apps/server/src/lib/quiz-review.test.ts` testing `buildFlattenedPracticeGroups`, `resolvePracticeLiveGroups`, `buildPracticeOptionBankSnapshot`, `applyOptionBankSnapshot`, `createOptionBankResolver`, and `hasContiguousGroupCoverage`.
- **Steps:**
  1. Create `apps/server/src/lib/quiz-review.test.ts` covering: uniform 2-part ungrouped (`part-1`/`part-2`), both parts with distinct banks, mixed ungrouped (`tfng + headings`, `headings + summary` required-before-optional, `tfng + summary` optional), structured `groups` with `prompt.optionBank === "[]"`, >40-question chunking, `resolvePracticeLiveGroups` plain/corrupt/valid cases, `applyOptionBankSnapshot` (`!snapshot.groups` returns `groups: []`, `mergeSnapshotGroup` type/count mismatch drops live chrome), and `createOptionBankResolver` (no cross-part bleed).
- **Success criteria:** Test file compiles and fails on unimplemented/buggy assertions.
- **Verify:** `pnpm --filter server test src/lib/quiz-review.test.ts` exits non-zero with assertion/import failures (passing is a failure).

### Task 1.2 — Implement domain fixes in `quiz-review.ts` (TDD Green)
- **Goal:** Make all `quiz-review.test.ts` assertions pass without breaking existing callers.
- **Target files and symbols:** `apps/server/src/lib/quiz-review.ts` (`hasContiguousGroupCoverage`, `buildFlattenedPracticeGroups`, `resolvePracticeLiveGroups`, `buildPracticeOptionBankSnapshot`, `mergeSnapshotGroup`, `applyOptionBankSnapshot`, `createOptionBankResolver`).
- **Steps:**
  1. Export `hasContiguousGroupCoverage`.
  2. Update `buildFlattenedPracticeGroups` with optional `skill?: string`, consecutive effective-type clustering for ungrouped parts (preserving `id: "part-${partIndex+1}"` for 1-cluster parts, `part-${partIndex+1}-g${k}` with required-before-optional bank routing for multi-cluster parts), and `<= 40` chunking.
  3. Add `resolvePracticeLiveGroups` with `hasValidStructuredGroups` (`hasContiguousGroupCoverage`), `hasAnyOptionBank`, and `hasClassify`.
  4. Forward optional `skill?: string` in `buildPracticeOptionBankSnapshot`.
  5. Tighten `mergeSnapshotGroup` to require `live.type === snapGroup.type && live.count === snapGroup.count`.
  6. Fix `applyOptionBankSnapshot` branch `!snapshot.groups` to return `{ optionBank: [...snapshot.optionBank], groups: [] }`.
  7. Fix `createOptionBankResolver` to isolate group banks when `groups.length > 1` or any group has a non-empty bank.
- **Success criteria:** All unit tests in `quiz-review.test.ts` pass.
- **Verify:** `pnpm --filter server test src/lib/quiz-review.test.ts` exits 0 with 0 failures.

## Todo
- [x] Task 1.1 — Write failing unit tests in `apps/server/src/lib/quiz-review.test.ts`
- [x] Task 1.2 — Implement domain fixes in `apps/server/src/lib/quiz-review.ts`

## Verification
- `pnpm --filter server test src/lib/quiz-review.test.ts` exits 0.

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
