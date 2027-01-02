---
phase: 1
title: "ClassCardAssignments Layout Fix (TDD)"
status: todo
priority: P1
effort: "45m"
dependencies: []
---

# Phase 1: ClassCardAssignments Layout Fix (TDD)

## Overview

Fix `ClassCardAssignments` responsive layout using Tailwind v4 container queries (`@container` + `@md:flex-row @md:flex-wrap` with `@md:flex-1 @md:basis-48`), fix dead row dividers (`divide-y divide-border`), omit empty `dueText` span, and allow long status badges to wrap cleanly (`max-w-full break-words rounded-xl`).

## Files to Create / Modify

- Modify: `apps/student/src/components/overview/class-card.test.tsx`
- Modify: `apps/student/src/components/overview/class-card.tsx`

## Tasks & Steps

### Task 1.1 — Add failing unit tests for ClassCardAssignments responsive structure & edge cases (TDD Red)
- **Goal:** Capture the responsive layout, divider, empty-due, long-badge, and multi-part test row contracts in `class-card.test.tsx` and confirm they fail before editing production code.
- **Target files and symbols:** `apps/student/src/components/overview/class-card.test.tsx` (new `describe("ClassCard — responsive assignment rows (#1448)", ...)` block).
- **Steps:**
  1. Import `within` from `@testing-library/react` and update the `@tanstack/react-router` `Link` mock in `class-card.test.tsx` to use the parameter reducer pattern (`Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(\`$${k}\`, v), to)` — matching `test-delivery-lists.test.tsx:33-38`) so `$classId`, `$assignmentId`, and `$deliveryKey` are all substituted.
  2. Add tests asserting:
     - List wrapper carries `@container` and `divide-y` + `divide-border`, and individual row elements do NOT rely on `first:border-t-0`.
     - Row carries `flex-col` plus `@md:flex-row` and `@md:flex-wrap`; title wrapper carries `@md:flex-1` and `@md:basis-48` (and does NOT carry bare `flex-1` or bare `basis-48`); title text carries `wrap-anywhere`, and `@md:truncate`.
     - Submitted Writing assignment (`skill: "writing"`, `submittedAt: "2026-11-20T01:00:00Z"`, `gradedAt: null`, `scores: null`) renders `"Đã nộp — Đang chờ giáo viên chấm"` with `max-w-full`, `wrap-anywhere`, and `rounded-xl`.
     - Late submitted Writing assignment (`skill: "writing"`, `due: "2026-11-19"`, `dueAt: "2026-11-19T16:59:59.000Z"`, `submittedAt: "2026-11-20T01:00:00.000Z"`) renders `"Đã nộp trễ — Đang chờ giáo viên chấm"` with `max-w-full`, `wrap-anywhere`, and `rounded-xl`.
     - Submitted assignment with `due: ""` omits the due-text span (no empty sibling span in metadata container).
     - Free-text non-parseable `due` string without spaces and long unbroken `title` carry `min-w-0 max-w-full wrap-anywhere` (`dueText`) and `wrap-anywhere` (`title`) so they cannot overflow narrow `320px` containers.
     - Multi-part test delivery (`testDelivery: { key: "key-1", title: "Đề giữa khóa", position: 0..2 }`, 1 submitted) renders `"Đề giữa khóa"` and `"Bộ đề · 1/3 phần"` inside the title block and links to `/learn/tests/key-1`.
- **Success criteria:** Unit tests execute and fail specifically because `ClassCardAssignments` still uses the old single-row `flex-none` / `border-t first:border-t-0` / `rounded-full` markup.
- **Verify:** `pnpm --filter student test -- class-card.test.tsx` exits non-zero with assertion failure (TDD Red phase; passing test is a failure).

### Task 1.2 — Update ClassCardAssignments markup in class-card.tsx (TDD Green)
- **Goal:** Implement the `@container` + `@md:flex-wrap` + `@md:basis-48` layout, `divide-y divide-border`, conditional `dueText`, and wrappable `rounded-xl` badge.
- **Target files and symbols:** `apps/student/src/components/overview/class-card.tsx` (function `ClassCardAssignments`, lines 169–237).
- **Steps:**
  1. Replace `<div className="mt-2 overflow-hidden rounded-lg border border-border bg-card">` with `<div className="@container mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">`.
  2. Replace row `className="flex items-center justify-between gap-3 border-border border-t px-4 py-2.5 first:border-t-0"` with `className="flex flex-col gap-1.5 px-3 py-2.5 @md:flex-row @md:flex-wrap @md:items-center @md:justify-between @md:gap-x-3 @md:gap-y-1.5 @md:px-4"`.
  3. Replace the outer title `<span>` with `<div className="min-w-0 @md:flex-1 @md:basis-48">` containing:
     - `<span className="block wrap-anywhere font-medium text-[13px] text-foreground leading-snug @md:truncate">{assignment.title}</span>`
     - `{assignment.test && (<span className="mt-0.5 block truncate font-normal text-[11px] text-muted-foreground">{testProgressLabel(assignment.test)}</span>)}`
  4. Replace the two `flex-none` metadata spans with:
     ```tsx
     <div className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 @md:justify-end @md:gap-x-3">
       {derived.dueText ? (
         <span className="min-w-0 max-w-full wrap-anywhere font-mono text-[11px] text-muted-foreground tabular-nums">
           {derived.dueText}
         </span>
       ) : null}
       <span
         className={cn(
           "inline-block max-w-full wrap-anywhere rounded-xl px-2 py-0.5 text-left font-mono text-[9px] uppercase leading-snug tracking-[0.08em]",
           derived.badgeClass,
         )}
       >
         {derived.statusLabel}
       </span>
     </div>
     ```
  <!-- Updated: Kongming CP2 - consolidated break-words + [overflow-wrap:anywhere] into single native Tailwind v4 wrap-anywhere utility -->
  5. Keep `AssignmentLink` and `if (assignment.source !== "class_assignment") return row;` unchanged.
- **Success criteria:** All new and existing student tests pass; no other component or route is touched.
- **Verify:** `pnpm --filter student test` exits 0 and prints passing results including `class-card.test.tsx` and `test-delivery-lists.test.tsx`.

### Task 1.3 — Run static lint and type checks
- **Goal:** Ensure formatting, Biome rules, and TypeScript types remain clean across the workspace.
- **Target files and symbols:** Workspace-wide read-only verification.
- **Steps:**
  1. Run `pnpm check` (if formatting errors occur, run `pnpm check:fix` and re-run `pnpm check`).
  2. Run `pnpm check-types`.
- **Success criteria:** Both commands exit 0 with zero errors.
- **Verify:** `pnpm check && pnpm check-types` exits 0.

## Todo

- [x] Task 1.1 — Add failing unit tests (TDD Red)
- [x] Task 1.2 — Update `ClassCardAssignments` (TDD Green)
- [x] Task 1.3 — Pass `pnpm check` and `pnpm check-types`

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

## Success Criteria

- `pnpm --filter student test` exits 0.
- `pnpm check` and `pnpm check-types` exit 0.
- Diff touches only `class-card.tsx` and `class-card.test.tsx`.
