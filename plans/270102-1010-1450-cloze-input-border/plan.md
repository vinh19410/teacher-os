---
title: "fix(ui): use border-input on cloze and pin-overlay blanks (#1450)"
description: "Ensure fill-in-the-blank inputs in ClozeStemText and PinOverlay meet WCAG 1.4.11 >= 3:1 contrast in light and dark themes while keeping review verdict colors and 6ch floor unchanged."
status: completed
priority: P1
effort: "2h"
tags: [bugfix, ui, accessibility, wcag]
created: 2027-01-02
---

# fix(ui): use border-input on cloze and pin-overlay blanks (#1450)

## Overview

In fill-in-the-blank quizzes (`ClozeStemText` and `PinOverlay`), the blank `<input>` currently uses `border-border` (`oklch(0.922 0 0)` light ≈ `1.26:1`, `oklch(1 0 0 / 10%)` dark ≈ `1.25:1`), failing WCAG 1.4.11 (3:1 non-text contrast). This plan switches the base border token to `--input` (`border-input`) when no review verdict is applied, and replaces the dead `border-b-meta` class on `VERDICT_INPUT_CLASSES.skipped` with `border-b-border` so review colors stay unchanged.

## Root Cause & Key Findings

- `packages/ui/src/components/assignments/cloze-stem.tsx:54` uses `border-b-meta` (dropped in design v2; emits zero CSS rules).
- `packages/ui/src/components/assignments/cloze-stem.tsx:75` uses `border-border` unconditionally.
- `packages/ui/src/components/assignments/pin-overlay.tsx:121` uses `border-border` unconditionally.
- `tailwind-merge@3.6.0` does not deduplicate `border-input` against `border-b-*`, so the base class and verdict map must be mutually exclusive (`verdict ? VERDICT_*_CLASSES[verdict] : "border-input"`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Fill-in blank borders reach >= 3:1 contrast vs background in light and dark themes | P1 |
| 2 | Review verdict colors (`correct`, `wrong`, `skipped`) remain unchanged | P1 |
| 3 | Empty interactive blanks keep equal `6ch` width (no answer-length leak) | P1 |
| 4 | Real-browser verification, computed contrast, 3-viewport × 2-theme screenshots, and `PinOverlay` visual proof | P1 |

## Scope Lock (`--advice`)

- **In-scope**: `cloze-stem.tsx`, `pin-overlay.tsx`, `cloze-stem.test.tsx`, `pin-overlay.test.tsx`, plan files, POT screenshots under `plans/reports/1450-*.png`, and `s-quiz-listening` design-compare screenshots if clean.
- **Non-goals**: `globals.css`, `quiz-verdict.tsx` (`border-l-meta` pinned by `apps/student/test/quiz-paper.test.tsx:721`), `quiz-inline-instruction.tsx`, `prompt-typing.tsx`, `placement-question-card.tsx`, changing `border-b-2` underline style, changing `MIN_BLANK_WIDTH_CH`, changing `text-sm`, adding `shadow-*` on `PinOverlay`.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: TDD Implementation](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Verification & POT](./phase-02-verification-and-pot.md) | Pending |

## Success Criteria

- [x] Take/preview inputs in `ClozeStemText` and `PinOverlay` render `border-input` (≥ 3:1 computed contrast in light and dark).
- [x] Review mode renders `correct` (`--verdict-correct`), `wrong` (`--verdict-wrong`), and `skipped` (`--border`, `dashed`) unchanged.
- [x] Empty interactive blanks in `ClozeStemText` stay fixed at `width: 6ch` regardless of `answer` length.
- [x] Screenshots at 1440×900, 768×1024, and 375×812 in both light and dark, plus `PinOverlay` light/dark and 320px reflow check.
- [x] `pnpm check`, `pnpm check-types`, 4 workspace unit suites, 2 targeted E2E specs, and `design:compare --screens s-quiz-listening` pass.

<!-- slug: 1450-cloze-input-border -->
