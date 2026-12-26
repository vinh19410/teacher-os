---
title: "De-flake login.test.tsx resend verification and student PDF preview Escape (#1129)"
description: "Fix async state/DOM races in apps/lms auth unit tests and synchronous Escape/focus registration in StudentPreviewDialog plus E2E readiness assertions."
status: completed
priority: P1
effort: 2h
issue: 1129
branch: vinh19410/test-de-flake-login.test.tsx-resend-verification
tags: [bugfix, testing, frontend, e2e]
blockedBy: []
blocks: []
created: 2026-12-02
---

# De-flake login.test.tsx resend verification and student PDF preview Escape (#1129)

## Overview

Fix two CI-flaky tests identified during v0.0.35 (PR #1126) without loosening assertions or adding arbitrary sleeps:
1. `apps/lms/src/routes/login.test.tsx` (and identical sibling `apps/lms/src/routes/verify-email.test.tsx` plus two `getSession` race tests in `login.test.tsx`): wait for the post-await UI/toast effect instead of reading DOM or tearing down right after a pre-await mock call.
2. `apps/student/src/components/class/student-material-preview.tsx` + `apps/e2e/specs/class-shared-materials.spec.ts`: convert `StudentPreviewDialog` focus/keydown registration to `useLayoutEffect` so `Escape` and focus are active synchronously on commit (proven with a `MutationObserver` + async `root.render` RED→GREEN unit test, since React 19.2.8 `flushSync` flushes passive `useEffect`), and add deterministic readiness assertions (`Trang 1 / 2` and footer `"Đóng"` focused) in E2E while keeping fast-`Escape` coverage.

### Root Cause Evidence & Provenance
- **Bug 1:** `Deploy Production` run `46715218324` attempt 1, job `142885333985` (`quality / test-workspace`) failed at `apps/lms/src/routes/login.test.tsx:228` (`TestingLibraryElementError: Unable to find an element with the text: /Đã gửi lại email xác thực/i`). `BlockedAccountCard.handleResendVerification` (`apps/lms/src/components/auth/blocked-account-card.tsx:55-72`) calls `authClient.sendVerificationEmail(...)` before awaiting and calling `setResendStatus("sent")`.
- **Bug 2:** `E2E` run `46701891156` (shard 2/6, job `142837398954`, artifact `15517243551`): because `apps/e2e/playwright.config.ts:61` configures `trace: "on-first-retry"`, Attempt 1 has `error-context.md` + `test-failed-2.png` (no `trace.zip`), while Retry 1 (passed) has `trace.zip`. Attempt 1 failed at `apps/e2e/specs/class-shared-materials.spec.ts:318` (`expect(previewDialog).toBeHidden()` timed out, dialog stayed open with `<canvas>` `Trang 1 / 2` rendered — no `<iframe>` — and footer `"Đóng"` showing `:focus-visible`). Retry 1 `0-trace.trace` shows `toBeVisible()` resolved while `<Suspense fallback>` was mounted (`blob-document-view` chunk loading) and `Escape` fired 5.3ms later; `StudentPreviewDialog` (`apps/student/src/components/class/student-material-preview.tsx:88-132`) registered `closeButtonRef.current?.focus()` and `document.addEventListener("keydown", ...)` in passive `useEffect`, losing the microtask/macrotask race against Playwright `MutationObserver` + CDP `Escape`.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Eliminate pre-await mock race in `apps/lms/src/routes/login.test.tsx` and `apps/lms/src/routes/verify-email.test.tsx` (50/50 pass) | P1 |
| 2 | Fix `StudentPreviewDialog` synchronous focus/Escape registration with `useLayoutEffect`, `MutationObserver` commit-timing TDD test, and 2-pass E2E | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [De-flake LMS Auth Unit Tests](./phase-01-start.md) | Completed |
| 2 | [StudentPreviewDialog useLayoutEffect, E2E Readiness & Changelog](./phase-02-student-preview-layout-effect-and-e2e.md) | Completed |

## Success Criteria

- [x] `apps/lms/src/routes/login.test.tsx` and `apps/lms/src/routes/verify-email.test.tsx` pass 50/50 consecutive runs via `ak host gate --` with 0 `act(...)` warnings.
- [x] `MutationObserver` commit-timing unit test for `StudentPreviewDialog` fails (RED) on `useEffect` and passes (GREEN) on `useLayoutEffect` (0 `act(...)` warnings).
- [x] `apps/e2e/specs/class-shared-materials.spec.ts` exercises immediate fast-`Escape` right after `toBeVisible()` AND re-opens to assert `Trang 1 / 2` and footer `"Đóng"` focus without `waitForTimeout`/sleep, preserves `toBeHidden()` and `previewBtn.toBeFocused()`, and passes 5/5 local single-spec repeats via `ak host gate --`.
- [x] `pnpm exec biome check .`, `pnpm check-types`, and `pnpm test` pass (`package.json` remains `0.0.35`; `CHANGELOG.md` updated under `## 2026-12-02`).

## Red Team Review

### Session — 2026-12-02
**Findings:** 6 deduplicated (9 raw across Security Adversary & Assumption Destroyer) — 6 accepted (1 partially scoped), 0 rejected
**Severity breakdown:** 0 Critical, 3 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `toast.error` in `login.test.tsx` still precedes `finally { onSubmittingChange(false) }` & 50x loop hid `stderr` `act(...)` warnings | High | Accept | Phase 1 (Tasks 1.1, 1.3) |
| 2 | Putting `Trang 1 / 2` & `toBeFocused()` before `Escape` masks the pre-Suspense `Escape` race in E2E | High | Accept | Phase 2 (Task 2.3), `plan.md` |
| 3 | `flushSync` test skipped `previouslyFocused.current` fallback, lazy import warm-up, and `onClose` declaration | Medium | Accept | Phase 2 (Task 2.1) |
| 4 | Exporting `StudentPreviewDialog` needs `@internal` boundary + `event.defaultPrevented` guard in `onKeyDown` | Medium | Accept (scoped) | Phase 2 (Tasks 2.1, 2.2) |
| 5 | Biome `style/noNonNullAssertion` forbids `dialog!` in Task 2.1 snippet | Medium | Accept | Phase 2 (Task 2.1) |
| 6 | Task 2.5 omitted `E2E_LMS_PORT=8101` (overrides `E2E_WEB_PORT`) and `CHANGELOG.md` heading is line 13 | Medium | Accept | Phase 2 (Tasks 2.4, 2.5) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-student-preview-layout-effect-and-e2e.md`
- Decision deltas checked: 6
- Reconciled stale references: 2 (`plan.md` Success Criteria E2E wording, `CHANGELOG.md` line 13)
- Unresolved contradictions: 0

## Validation Log

### Session 1 — 2026-12-02
**Trigger:** Pre-implementation `/ak-plan validate` gate after Red-Team adjudication.
**Questions asked:** 0 (scope locked by issue #1129 + Kongming Checkpoint 1; zero ambiguous product decisions).

### Verification Results
- **Tier:** Light (Fact Checker)
- **Claims checked:** 18 (files, symbols, line ranges across `apps/lms`, `apps/student`, `packages/ui`, `apps/e2e`, `CHANGELOG.md`, `package.json`, `biome.json`)
- **Verified:** 18 | **Failed:** 0 | **Unverified:** 0

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-student-preview-layout-effect-and-e2e.md`
- Decision deltas checked: 6
- Reconciled stale references: 0
- Unresolved contradictions: 0

<!-- slug: 1129-de-flake-login-and-materials-preview -->
