---
title: "Fix remaining timing-dependent tests (#1364)"
description: "Eliminate the 3 remaining timing-dependent bugs and test races tracked in issue #1364 across apps/web and apps/e2e."
status: completed
priority: P1
effort: "2h"
tags: [bugfix, tests, web, e2e]
created: 2026-12-29
---

# Fix remaining timing-dependent tests (#1364)

## Overview

Fix the 3 remaining timing-dependent test failures tracked in `vinh19410/teacher-os#1364` (note: `packages/ui` `blob-document-view.test.tsx` is already fixed on `origin/develop` and is out of scope):

1. `PlacementSubmissionPanel`: clear the 2000ms `copiedZalo` timer on unmount and guard post-await `try`/`catch` with `mountedRef` so Vitest teardown never hits `ReferenceError: window is not defined`.
2. `TemplateEditorModal` (+ `Modal` focus guard) & `message-templates.spec.ts`: restore caret synchronously in `useIsomorphicLayoutEffect` instead of `requestAnimationFrame`, handle `next === body`, guard `Modal` initial `rAF` focus against stealing focus from inside the modal, and wait for exact text/caret in `insertWeeklyVarsInEditor`.
3. `ExamImportScreen` & `ai-exam-import-ac-003.spec.ts`: keep `SourceColumn` (slot 0) and `ExtractedExamPanel` (slot 1) in a unified wrapper `<div>` across `isWide` transitions so focus, `confirmed`, and unsaved `localDraft` are preserved; wait for desktop 2-column layout in the E2E spec and route screenshots to `testInfo.outputPath(...)` unless `CAPTURE_POT_DIR` is set.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Eliminate `ReferenceError: window is not defined` in `placement-submission-panel.test.tsx` across 20 process-level Vitest runs | P1 |
| 2 | Eliminate nested token insertion race in `TemplateEditorModal` and `message-templates.spec.ts` | P1 |
| 3 | Preserve `ExtractedExamPanel` state/focus across `1024px` breakpoint transitions and stabilize `ai-exam-import-ac-003.spec.ts` | P1 |

## Advisor Scope Lock

- Locked Scope: the 3 items above + the 1-line focus guard in `apps/web/src/components/ui/modal.tsx` (Kongming Checkpoint #1 receipt: `d5ce57fc-7a01-4559-bc08-3ee974465551`).
- Explicit Non-Goals:
  - Do NOT keep `ExtractedExamPanel` mounted when switching narrow-viewport tabs (`document` ↔ `questions`).
  - Do NOT audit/refactor unrelated `setTimeout` or `useIsWide` hooks outside #1364.
  - Do NOT delete or modify the 3 historical tracked PNGs (`plans/reports/tos-26-ac-003-*.png`).
  - Do NOT bump `package.json` version (beta PR updates `CHANGELOG.md`).
  - Do NOT run full E2E suite locally (`AGENTS.md`).

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Fix timing-dependent tests](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Verify and ship beta](./phase-02-verify-and-ship-beta.md) | Pending |

## Success Criteria

- [ ] 20/20 process-level Vitest runs of the 4 affected test files pass with 0 `ReferenceError` and 0 unhandled errors.
- [ ] Targeted E2E specs (`ai-exam-import-ac-003.spec.ts`, `message-templates.spec.ts`) pass 10/10 each with `--retries=0`.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, and `pnpm test` pass cleanly.
- [ ] Beta PR merged into `develop`, `develop` CI/deploy checked, and POT comment posted on issue #1364.

<!-- slug: 1364-timing-dependent-tests -->
