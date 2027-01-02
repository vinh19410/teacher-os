---
title: "fix(student): stack assignment rows on narrow class cards (#1448)"
description: "Fix ClassCardAssignments responsive layout with @container/@md flex-wrap + intrinsic basis-48, divide-y dividers, and wrappable status badges."
status: completed
priority: P1
effort: "2h"
tags: [student, ui, responsive, bugfix, issue-1448]
created: 2027-01-02
---

# fix(student): stack assignment rows on narrow class cards (#1448)

## Overview

Fix GitHub issue [#1448](https://github.com/vinh19410/teacher-os/issues/1448): on `/student/classes`, `ClassCardAssignments` inside `apps/student/src/components/overview/class-card.tsx` (lines 169–237 at `origin/develop` `7e7c343e`) lays out title, due date, and status badge in a single horizontal `flex` row with two `flex-none` metadata spans. This starves the title to 1–3 characters on phones (`320px`, `375px`), tablets (`768px`, box `308px`), and laptops (`1024px`, box `295px`), and causes long badges (`"Đã nộp — Đang chờ giáo viên chấm"`, `"Đã nộp trễ — Đang chờ giáo viên chấm"`) to hide the title and overflow the container. Additionally, `border-t first:border-t-0` on `row` is dead inside `<AssignmentLink>` (`<a>`), leaving no dividers between rows.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `ClassCardAssignments` in `apps/student/src/components/overview/class-card.tsx` (lines 169–237).
  - Unit tests in `apps/student/src/components/overview/class-card.test.tsx`.
  - Targeted Chromium geometry + POT screenshot spec `apps/e2e/specs/student-class-card-assignments.spec.ts`.
  - POT screenshots saved to `plans/reports/1448-*.png`.
- **Explicit Non-Goals:**
  - Stretched link `z-10` on `ClassCardAssignments` (separate interaction concern; out of scope for layout bug #1448).
  - All 26 sibling `ux-review` issues (#1447–#1473), including font sizes (#1471), `--warn` contrast (#1458), `Buổi 0/N` (#1447).
  - `apps/student/src/routes/_auth/classes/index.tsx`, `AssignmentRow`, `assignment-status.ts`, `package.json`, `CHANGELOG.md`, and legacy `plans/261020-1446-378-redesign-design-v2/`.

## Root Cause (Debug Evidence)

- `apps/student/src/routes/_auth/classes/index.tsx:87` renders `ClassCard` in `grid-cols-1 gap-5 md:grid-cols-2` inside `AppShell` (`lg:grid-cols-[16rem_1fr]`, `p-4 md:p-6 lg:p-8`).
- Assignment list outer box widths: `320px -> 246px` (inner `220px` w/ `px-3`), `375px -> 301px`, `640px -> 566px`, `768px -> 308px`, `1024px -> 295px`, `1280px -> 423px`, `1440px -> 503px` (inner `469px` w/ `px-4`).
- `apps/student/src/components/overview/class-card.tsx:203-220`: both `derived.dueText` and `derived.statusLabel` carry `flex-none`, squeezing `min-w-0 flex-1 truncate` title to 0–3 characters.
- `apps/student/src/components/overview/class-card.tsx:203`: `border-border border-t first:border-t-0` never draws dividers for linked rows because `row` is always `:first-child` of `<AssignmentLink>`.
- `apps/student/src/components/overview/class-card.tsx:217`: `rounded-full` with unwrappable `flex-none` overflows at `320px` when rendering `"Đã nộp — Đang chờ giáo viên chấm"` (~212px) or `"Đã nộp trễ — Đang chờ giáo viên chấm"` (~236px).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | At 320px, 375px, 768px, 1024px, and 1280px, every assignment title renders on its own full-width line without truncation below half a line, with clean row dividers (`divide-y`). | P1 |
| 2 | Long badges (`"Đã nộp — Đang chờ giáo viên chấm"`, `"Đã nộp trễ — Đang chờ giáo viên chấm"`) render completely inside the card with zero overflow at 320px–1440px. | P1 |
| 3 | Multi-part test row (`assignment.test` + `testProgressLabel`) preserves subtitle and `/learn/tests/$deliveryKey` link. | P1 |
| 4 | Targeted Chromium geometry tests + 6 POT screenshots (`1440×900`, `768×1024`, `375×812` × light/dark) plus `320×812` reflow verify zero regressions. | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: ClassCardAssignments Layout Fix (TDD)](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Browser Verification & POT Capture](./phase-02-browser-verification-and-pot.md) | Pending |

## Success Criteria

- [ ] `pnpm --filter student test` exits 0 (including new `class-card.test.tsx` assertions and `test-delivery-lists.test.tsx`).
- [ ] `pnpm check` and `pnpm check-types` exit 0.
- [ ] Targeted Playwright spec `student-class-card-assignments.spec.ts` passes geometry assertions across `320`, `375`, `768`, `1024`, `1440` viewports.
- [ ] `student-class-detail.spec.ts` passes with port overrides `8100–8105` (no full E2E locally).
- [ ] `node scripts/design-compare/capture.mjs --screens s-classes --side app --force` exits 0 (legacy screenshots restored before commit).
- [ ] All POT screenshots in `plans/reports/1448-*.png` visually inspected (light + dark, no clipping, no overflow, no secrets/emails).

## Handoff Note

This plan is handover-ready under `--advice`: every task specifies Goal, Target files/symbols, ordered Steps, Success criteria, and mechanical Verify commands, and every phase file carries its own literal `## Failure Protocol` block. Stopping on a failed check reads as intended behavior, not a stall.

## Red Team Review

- Reviewers: 2 parallel fresh read-only `code-reviewer` subagents (`Security Adversary` + `Assumption Destroyer`).
- Findings: 2 High, 10 Medium (0 Critical) — all verified with `file:line` citations and **accepted & applied** inline:
  - **High #1 (`apps/student/src/main.tsx:21`):** E2E `href` includes `/student` basepath (`/student/learn/tests/delivery-1448-${runToken}`); updated Phase 2 Task 2.1.
  - **High #2 (`apps/e2e/specs/helpers.ts:56-103,495-511`, `helpers-quiz.ts:166-172,219-222`):** Replaced teacher helpers with student-only auth flow (`LMS_ORIGIN` + `#tab-signup` + `verifyStudentEmailFromMailLog`); updated Phase 2 Task 2.1.
  - **Medium (Security #1, `assignment-status.ts:288-298`):** Added `min-w-0 max-w-full break-words [overflow-wrap:anywhere]` to `dueText` and `[overflow-wrap:anywhere]` to title/badge + unit tests for unbroken strings; updated Phase 1.
  - **Medium (Security #2, `user-footer.tsx:189-199`):** Required synthetic `@test.local` emails + negative `teacherEmail`/`mailto:` assertions; clarified sidebar footer note in Phase 2 Task 2.3.
  - **Medium (Security #3 & Assumption #3, `student-class-detail.spec.ts:614-639`, `capture.mjs:979,1055`):** Updated cleanup target to `plans/261019-0648-student-portal-nav-menu/screenshots/`.
  - **Medium (Security #4):** Scoped `test_delivery_key` with `runToken` and documented `href`-vs-click-target boundary (stretched link stays out of scope).
  - **Medium (Security #5):** Eliminated mixed teacher/student cookie risk by keeping browser strictly on student auth context.
  - **Medium (Assumption #4–#7):** Added real submitted `quiz_attempt` note, `within` import + `Link` mock reducer + removed redundant `hasWriting`, explicit `.focus()` check, and explicit ISO `dueAt`/`submittedAt` dates.
- Whole-Plan Consistency Sweep: Passed — file paths, line ranges, Tailwind v4 classes, `basepath`, E2E cleanup paths, and Failure Protocol blocks are aligned across `plan.md`, `phase-01-start.md`, and `phase-02-browser-verification-and-pot.md`.

## Validation Log

- Verification Results: `Failed: 0` (all source paths, line ranges, CSS tokens, Tailwind v4 container query support, DB schema columns, and E2E helpers verified directly against worktree `7e7c343e`).
- `ak plan validate plans/270102-1009-1448-student-class-card-mobile-title`: `[OK]`.
- Ready for Kongming Checkpoint 2 and Phase 1 execution.

<!-- slug: 1448-student-class-card-mobile-title -->
