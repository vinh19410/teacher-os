---
title: "fix(ui): decouple dark input surface token from input border (#1453)"
description: "Add dedicated --input-surface (7% white) and --input-surface-hover (11% white) tokens in dark mode, migrate all 39 source files and 4 tests off dark:bg-input/* while keeping --input border contrast untouched."
status: completed
priority: P1
effort: "3h"
tags: [bugfix, ui, accessibility, wcag, dark-mode]
created: 2027-01-02
---

# fix(ui): decouple dark input surface token from input border (#1453)

## Overview

In dark mode, `.dark --input` was raised to opaque `oklch(0.708 0 0)` (`#a1a1a1`) so input borders satisfy WCAG 1.4.11 (`>= 3:1`). As an unintended side effect, `dark:bg-input/30` (inherited from vanilla shadcn where `--input` was `oklch(1 0 0 / 15%)`) turned into `#414141` over `--card` (`#171717`), dropping `--muted-foreground` (`#a1a1a1`) placeholder and chip-count contrast to `3.95:1` (`3.77:1` over card+muted tint, `3.38:1` over `--muted`), `dark:hover:bg-input/50` to `2.59:1`, and `dark:disabled:bg-input/80` to `#858585`.

This plan introduces dedicated semantic surface tokens (`--input-surface` and `--input-surface-hover`) in `packages/ui/src/styles/globals.css`, keeping `--input` untouched (`0.556` light / `0.708` dark), and migrates all 39 source files (Categories A–E, including `Button outline`, `BackButton`, `Tabs`, and `AuthTabs`), 4 existing unit test files, and `DESIGN.md` so `bg-input` has zero occurrences under `packages/` and `apps/`.

## Root Cause & Key Findings

- `packages/ui/src/styles/globals.css:176`: `.dark --input: oklch(0.708 0 0);` couples border contrast to background opacity utilities (`dark:bg-input/30`, `dark:hover:bg-input/50`, `dark:disabled:bg-input/80`).
- Verified Chromium 1×1 `<canvas>` oklch/color-mix measurements:
  - Current `dark:bg-input/30`: `#373737` on `--background` (`4.61:1`), `#414141` on `--card` (`3.95:1` FAIL), `#4b4b4b` on `--muted` (`3.38:1` FAIL).
  - Proposed `--input-surface: oklch(1 0 0 / 7%)`: `#1b1b1b` on `--background` (`6.67:1`), `#272727` on `--card` (`5.78:1`), `#2b2b2b` on `card+muted/30` (`5.48:1`), `#2e2e2e` on `card+muted/50` (`5.26:1`), `#353535` on `--muted` (`4.75:1`, `fg=11.75:1`, `+15 RGB`).
  - Proposed `--input-surface-hover: oklch(1 0 0 / 11%)`: `#252525` on `--background` (`5.93:1`, `+10 RGB`), `#313131` on `--card` (`5.04:1`, `+10 RGB`), `#343434` on `card+muted/30` (`4.82:1`, `+0.32` margin for `<ChipFilter>` on `/platform/library/packs`), `#373737` on `card+muted/50` (`4.61:1`).
  - Border `--input` remains `7.66:1` on `--background`, `6.94:1` on `--card`, `5.86:1` on `--muted`.
- Exact inventory on `origin/develop` (`1f0a6467`): 43 files (39 source + 4 test files, 56 lines).
- Verified `twMerge` v3.6.0 correctly overrides `dark:bg-input-surface` with `dark:bg-transparent` (`InputGroupInput`) and `dark:hover:bg-input-surface-hover` with `dark:hover:bg-input-surface`.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Placeholder and chip count contrast `>= 4.5:1` on `--background`, `--card`, and `--muted` in dark mode (including hover on card) | P1 |
| 2 | Input borders keep `--input` untouched (`>= 3:1` in light and dark) | P1 |
| 3 | Outline buttons, `BackButton`, and active `Tabs`/`AuthTabs` remain clearly distinguishable from parent surfaces | P1 |
| 4 | All copied `dark:bg-input/*` classes in `packages/` and `apps/` migrated cleanly (`git grep "bg-input"` = 0 lines) | P1 |

## Scope Lock (`--advice`)

- **Locked Scope**:
  - `packages/ui/src/styles/globals.css` (`--input-surface`, `--input-surface-hover` in `:root`, `.dark`, `@theme inline`).
  - 39 source files matching `bg-input` across `packages/ui`, `apps/web`, `apps/student`, `apps/lms`, `apps/admin` (including special handling for `input.tsx`, `textarea.tsx`, `bubble.tsx`, and `apps/admin/src/routes/_auth/library/tests/index.tsx`).
  - 4 existing test files (`chip-filter.test.tsx`, `chip-multi.test.tsx`, `class-primitives.test.tsx`, `placement-test.test.tsx`).
  - 1 new WCAG token & primitive class test (`packages/ui/src/lib/input-surface-tokens.test.tsx`).
  - `DESIGN.md` (Tokens section + lines 79 & 88).
  - POT screenshots under `plans/reports/1453-*.png`.
- **Explicit Non-Goals**:
  - Do NOT modify `--input` or `--muted-foreground` values in light or dark.
  - Do NOT change light mode appearance.
  - Do NOT refactor duplicated `auth-field.tsx`, `auth-tabs.tsx`, or `google-oauth-button.tsx` into shared components.
  - Do NOT change border class of `apps/web/src/components/command-search/command-search.tsx:150` or add `dark:hover:bg-input-surface-hover` where no dark hover existed.
  - Do NOT edit historical `plans/**` or `CHANGELOG.md`.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: TDD Tokens & Components](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Verification & POT](./phase-02-verification-and-pot.md) | Pending |
| 3 | [Phase 3: Review, Ship & Merge](./phase-03-review-ship-merge.md) | Pending |

## Success Criteria

- [x] `git grep -En "bg-input([^a-zA-Z0-9_-]|$)" -- packages/ apps/ DESIGN.md` (excluding the 5 updated/new test files) returns 0 lines.
- [x] New WCAG token test + 4 updated test files fail in TDD Red and pass in TDD Green.
- [x] `pnpm check`, `pnpm check-types`, 5 workspace test suites (`@teacher-os/ui`, `web`, `student`, `admin`, `lms`), and 3 targeted E2E specs pass on Node 24.
- [x] Chromium computed contrast checks pass on `/teacher/debts`, `/teacher/grading/<id>`, `/platform/library/packs`, and `Tabs` (placeholder & chip counts `>= 4.5:1`, borders `>= 3:1`, `320px` reflow = 0, Tab focus ring visible).
- [x] All 11 POT screenshots inspected visually and embedded in PR + issue #1453 POT comment using post-merge SHA.
- [ ] PR reviewed, CI green, Kongming post-CI gate posted on PR & issue #1453, squash-merged to `develop`, and staging deploy CI green.

## Red Team Review

3 independent fresh-context `code-reviewer` lenses ran on this plan (`Security Adversary`, `Assumption Destroyer`, `Failure Mode Analyst`):

| Severity | Finding | Disposition |
| --- | --- | --- |
| High | `--input-surface-hover: oklch(1 0 0 / 13%)` drops `<ChipFilter>` count contrast on `card + muted/30` (`/platform/library/packs`, `apps/admin/src/components/library/self-study-illustrations-panel.tsx:471,491,524-538`) to `4.47:1` (`< 4.5:1`). | **Accepted** — lowered `--input-surface-hover` to `oklch(1 0 0 / 11%)` (`4.82:1` on `card+muted/30`, `4.61:1` on `card+muted/50`, `5.04:1` on `card`, `+10 RGB` hover delta) and added hover check on `/platform/library/packs`. |
| High | `git grep -n "bg-input"` matches `dark:bg-input-surface` and the 4 updated test files' negative assertions, causing a false-fail gate. | **Accepted** — switched to `git grep -En "bg-input([^a-zA-Z0-9_-]|$)"` excluding all 5 test files. |
| High | Task 2.4 referenced non-existent port `8104` (unified E2E stack runs API `8100` + LMS `8101` serving `/teacher`, `/platform`, `/student`). | **Accepted** — fixed Task 2.4 to `http://localhost:8100` and `http://localhost:8101`. |
| High | Copying `evidence-highlights.test.ts`'s `parseOklch` (no `/ P%`) and `oklchToLinearSrgb` (linear-space blend instead of gamma-encoded sRGB) would fail contrast math. | **Accepted** — explicitly specified optional alpha parsing and gamma-encoded sRGB compositing before decoding to linear luminance. |
| Medium | `input-surface-tokens.test.ts` needs `.tsx` extension if rendering JSX components. | **Accepted** — renamed to `packages/ui/src/lib/input-surface-tokens.test.tsx`. |
| Medium | Missing render assertions for `InputGroupInput`/`InputGroupTextarea`, `Bubble variant="outline"`, and `buttonVariants` hover override. | **Accepted** — added to Task 1.1. |
| Medium | `apps/e2e/src/boot.ts:54` and `apps/lms/scripts/serve-lms.mjs:201` bind wildcard unless `E2E_HOSTNAME=127.0.0.1` / `HOST=127.0.0.1` are set; 4 `/__e2e/*` routes lack `isLoopbackRequest`. | **Accepted** — bound loopback explicitly in Task 2.4 and noted follow-up in PR body. |
| Medium | Repo visibility is `PUBLIC` (verified via `gh repo view --json visibility`), contradicting `AGENTS.md:72`; POT PNGs and pasted logs need strict PII/secret/local-path review. | **Accepted** — added strict fresh-seed-DB + PII/path-redaction gate in Tasks 2.4, 3.2, and 3.4, and noted `AGENTS.md:72` drift in PR body. |

### Whole-Plan Consistency Sweep
- Token values `7% / 11%` aligned across `plan.md`, `phase-01-start.md`, and `phase-02-verification-and-pot.md`.
- File path `packages/ui/src/lib/input-surface-tokens.test.tsx` aligned across `plan.md` and `phase-01-start.md`.
- Ports `8100/8101` aligned in `phase-02-verification-and-pot.md`.
- `bg-input` regex verification aligned across `plan.md` and `phase-01-start.md`.

## Validation Log
- Initial `ak plan validate`: PASS (`[OK] ./plans/270102-1210-1453-dark-input-surface is a valid plan directory`).
- Red-Team findings applied: 4 High + 4 Medium accepted, 0 rejected.
- Disk space noted: `7.7Gi` available (`99%` capacity); avoid unnecessary extra builds/artifacts and clean temp files.
- Re-validated post-edit before Kongming plan-gate checkpoint.

<!-- slug: 1453-dark-input-surface -->
