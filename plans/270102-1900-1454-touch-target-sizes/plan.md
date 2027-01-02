---
title: "fix(ui,web,student,admin): expand touch target sizes for small buttons (#1454)"
description: "Ensure frequently used small buttons and links meet WCAG 2.5.8 (24x24px minimum; 32x32px for modal close and syllabus actions) across web, student, admin, lms, and shared ui."
status: completed
priority: P1
effort: "3h"
tags: [bugfix, ui, accessibility, wcag, touch-target]
created: 2027-01-02
---

# fix(ui,web,student,admin): expand touch target sizes for small buttons (#1454)

## Overview

Several frequently tapped controls measure under 24×24px (WCAG 2.5.8 minimum) on mobile: modal close buttons (`16×16`), syllabus row actions (`20px` tall with `Xóa` adjacent to `↓`), assignment title buttons (`20px` tall), debts checkboxes (`16×16`), login `Quên mật khẩu?` links (`97×16`), quiz highlighter color dots (`20×20`), and admin `Xem đoạn đọc` (`< 24px` tall). This plan expands every control's hit area while keeping icon/text sizes, Tab order, and focus rings intact.

## Root Cause & Key Findings

- `apps/web/src/components/ui/modal.tsx:207` and `apps/student/src/components/class/student-material-preview.tsx:173` wrap a 16×16 `<X />` icon inside an unsized `<button>`.
- `apps/student/src/components/vocab/vocab-course-switcher-dialog.tsx:109` renders a padded glyph `✕` with duplicate `rounded-md rounded-md` instead of a fixed `size-8` square.
- `apps/web/src/components/syllabus/syllabus-mutations.tsx:17` (`textBtnClass`) and the `Sửa` buttons in `$syllabusId.tsx` and `class-sessions-manage-modal.tsx` use `px-1.5 py-0.5` (~20px height) with tight gap between `↓` and `Xóa`.
- `apps/web/src/routes/_auth/assignments/index.tsx:1147-1166` puts `truncate` on `<h3>` (clipping focus ring) and no `min-h-6`/`leading-6` on `<button>`.
- `apps/web/src/routes/_auth/debts/index.tsx:462,509` renders bare `size-4` `<input type="checkbox">` elements. Replacing with Base UI `Checkbox` would break `.disabled` assertions in `debts/index.test.tsx:425,433`; wrapping in a `-m-2 inline-flex size-8` `<label>` keeps native `<input>` semantics and expands the hit area to 32×32px.
- All 4 sign-in forms (`student`, `lms`, `admin`, `web`) render `/forgot-password` links at ~16px height.
- `packages/ui/src/components/quiz/study-annotation-context.tsx:345` uses `size-5` (20×20) directly on `<button>` swatches; wrapping a `size-5` inner `<span aria-hidden="true">` inside a `size-7` (28×28) `<button>` preserves the visual dot. Inline confirm `Xoá`/`Huỷ` buttons in the same toolbar also lack `min-h-6`.
- `apps/admin/src/components/library/self-study-illustrations-panel.tsx:705` renders `Xem đoạn đọc` without `min-h-7` or `aria-expanded`.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Every control listed in #1454 meets ≥ 24×24px; modal close and syllabus buttons meet ≥ 32×32px | P1 |
| 2 | Both matching close buttons in `apps/student` (`StudentPreviewDialog`, `VocabCourseSwitcherDialog`) reach 32×32px | P1 |
| 3 | Assignment title button hits ≥ 24px without noticeably growing row height | P1 |
| 4 | Tab order, focus rings (`--focus-ring` / `ring-[3px]`), and native checkbox semantics stay intact | P1 |
| 5 | Real-browser verification, 3-viewport × 2-theme screenshots (`REVIEW.md`), and POT comment | P1 |

## Scope Lock (`--advice`)

- **In-scope**:
  - `apps/web/src/components/ui/modal.tsx`
  - `apps/student/src/components/class/student-material-preview.tsx`
  - `apps/student/src/components/vocab/vocab-course-switcher-dialog.tsx`
  - `apps/web/src/components/syllabus/syllabus-mutations.tsx`
  - `apps/web/src/routes/_auth/syllabus/$syllabusId.tsx`
  - `apps/web/src/components/class-detail/class-sessions-manage-modal.tsx`
  - `apps/web/src/routes/_auth/assignments/index.tsx`
  - `apps/web/src/routes/_auth/debts/index.tsx`
  - `apps/student/src/components/auth/sign-in-form.tsx`
  - `apps/lms/src/components/auth/sign-in-form.tsx`
  - `apps/admin/src/components/auth/sign-in-form.tsx`
  - `apps/web/src/components/sign-in-form.tsx`
  - `packages/ui/src/components/quiz/study-annotation-context.tsx`
  - `apps/admin/src/components/library/self-study-illustrations-panel.tsx`
  - Corresponding unit tests, plan files, and `plans/reports/1454-*.png`
- **Non-goals**:
  - `packages/ui/src/styles/globals.css`
  - `apps/student/src/components/placement/placement-prompt-modal.tsx` (already `size-8`)
  - Replacing native `<input type="checkbox">` with Base UI `Checkbox` in `debts/index.tsx`
  - Changing icon or font sizes
  - Unrelated UX-review issues (#1451–#1473)

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: TDD Tests & Implementation](./phase-01-tests-and-implementation.md) | Completed |
| 2 | [Phase 2: Browser Verification & POT](./phase-02-browser-verification-and-pot.md) | Completed |
| 3 | [Phase 3: Review, Ship Beta & Merge](./phase-03-review-ship-merge.md) | In Progress |

## Deviations from Original Plan

- **Sign-in `/forgot-password` links (`min-h-7 -my-1.5` → `min-h-6 -my-1`):** After inspecting `1454-login-375-light.png` / `dark.png`, the focus ring at `min-h-7 -my-1.5` (`2px` gap) visually touched the top border of the password `<input>`. Tightened all 4 sign-in forms (`student`, `lms`, `admin`, `web`) and their 4 unit tests to `min-h-6 -my-1` (`24px` height, `4px` gap), keeping crisp focus clearance in both themes while meeting WCAG 2.5.8.
- **`design:compare` screen IDs:** `t-tuition` targets `/tuition` (not `/debts`), and `design:compare` has no captures for `admin`, modals, `StudentPreviewDialog`, or `VocabCourseSwitcherDialog`; real-browser Playwright (`verify-1454.ts`) verified every control directly. Baseline PNG churn under `plans/261020-1446-378-redesign-design-v2/screenshots/` was reverted before commit.

## Success Criteria

- [x] All listed buttons measure ≥ 24×24px; modal close and syllabus buttons measure ≥ 32×32px in real browser (`getBoundingClientRect()`).
- [x] Both matching student close buttons (`StudentPreviewDialog`, `VocabCourseSwitcherDialog`) measure 32×32px.
- [x] Syllabus `Xóa` button has extra separation (`ml-2`, ≥ 16px total gap from `↓` — `20px` module row, `16px` lesson row).
- [x] Assignment title button measures ≥ 24px tall without noticeably increasing desktop row height (`68px`).
- [x] Debts `<label>` wrappers measure 32×32px and clicking toggles the checkbox without navigating away.
- [x] Tab order and focus rings remain clear in light and dark themes; `320px` reflow has zero horizontal overflow (`320/320` on all 6 views).
- [ ] Screenshots at `1440×900`, `768×1024`, and `375×812` in light and dark saved under `plans/reports/1454-*.png` and embedded with post-merge `develop` SHA permalinks in POT comment. (23 PNGs saved & inspected; `MERGE_SHA` permalinks pending merge.)
- [ ] `pnpm check`, `pnpm check-types`, `@teacher-os/ui`/`web`/`student`/`admin`/`lms` unit tests, and `develop` CI/deploy pass. (Local gates done; `develop` CI/deploy pending merge.)

<!-- slug: 1454-touch-target-sizes -->
