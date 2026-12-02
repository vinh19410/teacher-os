---
phase: 2
title: "Phase 2: StudentPreviewDialog useLayoutEffect, E2E Readiness & Changelog"
status: completed
priority: P1
effort: 90m
dependencies: [1]
---

# Phase 2: StudentPreviewDialog useLayoutEffect, E2E Readiness & Changelog

## Goal
Fix the `StudentPreviewDialog` synchronous commit/Escape/focus race using `useLayoutEffect` (proven via a `MutationObserver` + async `root.render` RED→GREEN unit test, because React 19.2.8 `flushSync` flushes passive `useEffect` synchronously), keep fast-`Escape` E2E coverage plus deterministic readiness checks in `class-shared-materials.spec.ts`, and update `CHANGELOG.md` without modifying `package.json`.

## Files to Create / Modify
- Modify: `apps/student/src/components/class/student-material-preview.tsx`
- Modify: `apps/student/src/components/class/class-materials-tab.test.tsx`
- Modify: `apps/e2e/specs/class-shared-materials.spec.ts`
- Modify: `CHANGELOG.md`

## Tests Before
1. Export `StudentPreviewDialog` in `apps/student/src/components/class/student-material-preview.tsx:72` before touching `useEffect`.
2. Write the `MutationObserver` + async `root.render` commit-timing regression test (outside `act()` / RTL `render()` / `fireEvent()`, unmounting via `root.render(null)` outside `keydown` after `await insertPromise`) in `apps/student/src/components/class/class-materials-tab.test.tsx` and verify it **FAILS** while `StudentPreviewDialog` still uses `useEffect`.

## Tasks & Steps

### Task 2.1 — Export `StudentPreviewDialog` and write RED `MutationObserver` commit-timing regression test
- **Goal:** Create a deterministic unit test that fails under `useEffect` by verifying DOM commit behavior inside `MutationObserver` (`addedNodes` / `removedNodes`) before passive `useEffect` runs.
- **Target files and symbols:**
  - `apps/student/src/components/class/student-material-preview.tsx` (`StudentPreviewDialog` at line `72`).
  - `apps/student/src/components/class/class-materials-tab.test.tsx` (imports at lines `1-25`, new `describe("StudentPreviewDialog", ...)` block at end of file).
- **Steps:**
  1. In `apps/student/src/components/class/student-material-preview.tsx:68-72`, keep `export function StudentPreviewDialog({` with an `@internal` JSDoc comment noting it is exported for `MutationObserver` layout-commit timing tests (`StudentDocumentPreview` and `StudentClassMaterialPreviewButton` remain the only production callers). Do NOT change `useEffect` yet.
  2. In `apps/student/src/components/class/class-materials-tab.test.tsx`, keep `flushSync` (for synchronous `finally` teardown `root.unmount()`), `createRoot`, and `StudentPreviewDialog` imports.
  3. Implement `findDialog(node)` (matches `[role="dialog"]` inside the portaled backdrop `<div>`), `withTimeout(promise, 1000, label)`, and isolated `runCommitTimingCase(passReturnFocusTo)` used for Case 1 (`returnFocusTo={triggerBtn}`) and Case 2 (`returnFocusTo={undefined}` -> `previouslyFocused.current` fallback):
     - Pre-warm `await import("@teacher-os/ui/components/document-preview/blob-document-view");` before touching `IS_REACT_ACT_ENVIRONMENT`.
     - Append fresh `triggerBtn` (focused) and `container` to `document.body`; `root = createRoot(container)`; `onClose = vi.fn()` (pure spy — NEVER unmount inside `onClose` during `keydown`).
     - In `try`: set `IS_REACT_ACT_ENVIRONMENT = false`, observe `document.body` (`{ childList: true }`), record plain snapshots inside `MutationObserver` (no `expect()` in callback):
       - On dialog insert: check `focusedOnInsert`, dispatch native `Escape` on `document`, record `escapeCallsOnInsert`.
       - `await withTimeout(insertPromise, 1000, "dialog insertion")` and assert `focusedOnInsert === true`, `escapeCallsOnInsert === 1`.
       - Trigger `root.render(null)` outside `keydown`, `await withTimeout(removePromise, 1000, "dialog removal")`, and assert `restoredOnRemove === true`.
     - In `finally` (6-step order): clear active timers -> `observer?.disconnect()` -> `flushSync(() => root.unmount())` -> remove DOM nodes -> `await new Promise((r) => setTimeout(r, 0))` (drain `React.lazy`) -> restore `IS_REACT_ACT_ENVIRONMENT = prevActEnv`.
     <!-- Updated: Failure Protocol - React 19.2.8 flushSync flushes passive useEffect; switched to MutationObserver + async root.render with unmount outside keydown -->
- **Success criteria:** The new test deterministically FAILS in `<200ms` (on `focusedOnInsert`) while `StudentPreviewDialog` uses `useEffect`.
- **Verify:** `pnpm --filter student exec vitest run src/components/class/class-materials-tab.test.tsx` exits **non-zero** with an assertion failure on the new `StudentPreviewDialog` test (passing or timing out at 5000ms is a verification failure!).

### Task 2.2 — Switch `StudentPreviewDialog` lifecycle hooks to `useLayoutEffect` (GREEN)
- **Goal:** Attach the `Escape` listener, move initial focus to the footer `"Đóng"` button, and restore focus to `returnFocusTo` synchronously during React commit/deletion before `MutationObserver` or input dispatch.
- **Target files and symbols:**
  - `apps/student/src/components/class/student-material-preview.tsx` (`React` import at lines `11-19`, `StudentPreviewDialog` at lines `88-132`).
- **Steps:**
  1. Import `useLayoutEffect` alongside `useEffect` in `apps/student/src/components/class/student-material-preview.tsx`.
  2. In `StudentPreviewDialog` (`lines 88-91`), change `useEffect` to `useLayoutEffect` for syncing `onCloseRef` and `returnFocusToRef`.
  3. In `StudentPreviewDialog` (`lines 93-132`), change `useEffect` to `useLayoutEffect` for capturing `previouslyFocused`, focusing `closeButtonRef.current`, registering `document.addEventListener("keydown", onKeyDown)`, and restoring focus on unmount cleanup; inside `onKeyDown`, check `if (event.defaultPrevented) return;` before handling `Escape`, and add a concise Vietnamese comment explaining the synchronous commit invariant.
  <!-- Updated: Red-Team Review - respect event.defaultPrevented in onKeyDown -->
- **Success criteria:** `StudentPreviewDialog` focus entry, `Escape` listener registration, and focus restore on unmount complete synchronously inside `commitLayoutEffects` / `commitMutationEffects` cleanup.
- **Verify:** `pnpm --filter student exec vitest run src/components/class/class-materials-tab.test.tsx src/components/class/lesson-materials.test.tsx` exits `0` with all tests passing and zero `act(...)` warnings.

### Task 2.3 — Keep fast-Escape E2E regression check AND add deterministic PDF/focus readiness check in `class-shared-materials.spec.ts`
- **Goal:** Ensure `class-shared-materials.spec.ts` still exercises the immediate post-`toBeVisible()` fast-`Escape` path (so E2E does not mask a `useEffect` regression) AND verifies that `BlobDocumentView` renders `Trang 1 / 2` with footer `"Đóng"` focused before closing via `Escape`, without sleep or loosened assertions.
- **Target files and symbols:**
  - `apps/e2e/specs/class-shared-materials.spec.ts` (lines `310-319`).
- **Steps:**
  1. Pass 1 (immediate fast-`Escape` right on `toBeVisible()`): keep `await previewBtn.click();`, `const previewDialog = studentPage.getByRole("dialog", { name: PDF_NAME });`, `await expect(previewDialog).toBeVisible({ timeout: 15_000 });`, `await studentPage.keyboard.press("Escape");`, `await expect(previewDialog).toBeHidden();`, `await expect(previewBtn).toBeFocused();`.
  2. Pass 2 (re-open to verify PDF canvas render + initial dialog focus + `Escape`): immediately click `previewBtn` again, wait `await expect(previewDialog).toBeVisible({ timeout: 15_000 });`, assert `await expect(previewDialog.getByTestId("pdf-page-indicator")).toHaveText("Trang 1 / 2");` and `await expect(previewDialog.getByRole("button", { name: "Đóng", exact: true }).filter({ hasText: "Đóng" })).toBeFocused();`, then press `Escape`, and assert `await expect(previewDialog).toBeHidden();` and `await expect(previewBtn).toBeFocused();`.
  <!-- Updated: Red-Team Review - preserve immediate post-toBeVisible Escape check before PDF-ready check so E2E does not mask the useEffect race -->
- **Success criteria:** No `waitForTimeout`, no loosened assertions, `.filter({ hasText: "Đóng" })` resolves uniquely to the footer button (distinct from header `<X aria-label="Đóng" />`), and both immediate `Escape` and post-PDF-render `Escape` pass.
- **Verify:** Covered by Task 2.5 E2E verification.

### Task 2.4 — Update `CHANGELOG.md` (without touching `package.json`)
- **Goal:** Document the `StudentPreviewDialog` and test stability fix in `CHANGELOG.md` under `## 2026-12-02` following repository conventions.
- **Target files and symbols:**
  - `CHANGELOG.md` (above `## 2026-12-01` at line `13`).
- **Steps:**
  1. Insert `## 2026-12-02` and `### Fixed` above `## 2026-12-01` (`CHANGELOG.md:13`).
  2. Add one concise Vietnamese bullet summarizing the `StudentPreviewDialog` `useLayoutEffect` fix and de-flaking of `login.test.tsx`, `verify-email.test.tsx`, and `class-shared-materials.spec.ts` (`#1129`).
  3. Confirm `package.json` remains unchanged at `"version": "0.0.35"`.
- **Success criteria:** `CHANGELOG.md` follows repo date-grouped format; `git diff package.json` is empty.
- **Verify:** `git diff --exit-code package.json` exits `0`.

### Task 2.5 — Full local quality gates and single-spec E2E repeat
- **Goal:** Validate formatting, types, all workspace unit tests, and 5 consecutive local E2E runs of `class-shared-materials.spec.ts` through `ak host gate --`.
- **Target files and symbols:** Repository workspace + `apps/e2e/specs/class-shared-materials.spec.ts`.
- **Steps:**
  1. Confirm `node -v` is `v24.*` and ports `8100`, `8101`, `8105` are free (`ss -ltnp | grep -E "8100|8101|8105"`).
  2. Run `ak host gate -- pnpm exec biome check .` (if formatting fails on touched files, run `pnpm check:fix` then re-run `ak host gate -- pnpm exec biome check .`).
  3. Run `ak host gate -- pnpm check-types`.
  4. Run `ak host gate -- pnpm test`.
  5. Run single E2E spec 5 times with explicit `E2E_LMS_PORT=8101` alongside `E2E_WEB_PORT=8101` (NEVER full E2E):
     `ak host gate -- env E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/class-shared-materials.spec.ts --repeat-each=5 --retries=0 --trace=retain-on-failure`
     <!-- Updated: Red-Team Review - set E2E_LMS_PORT=8101 explicitly (takes precedence over E2E_WEB_PORT) and drop dead E2E_STUDENT_PORT/E2E_ADMIN_PORT -->
- **Success criteria:** All gates exit `0`; E2E prints `5 passed`.
- **Verify:**
  - `ak host gate -- pnpm exec biome check .` exits `0`.
  - `ak host gate -- pnpm check-types` exits `0`.
  - `ak host gate -- pnpm test` exits `0`.
  - E2E repeat command exits `0` and prints `5 passed`.

## Refactor
Switch `StudentPreviewDialog` lifecycle hooks from `useEffect` to `useLayoutEffect` and export `StudentPreviewDialog` for direct synchronous testing; keep all other modal components untouched.

## Tests After
- `apps/student/src/components/class/class-materials-tab.test.tsx` + `lesson-materials.test.tsx`
- `apps/e2e/specs/class-shared-materials.spec.ts` (`--repeat-each=5 --retries=0`)

## Regression Gate
- `ak host gate -- pnpm exec biome check .` exits `0`
- `ak host gate -- pnpm check-types` exits `0`
- `ak host gate -- pnpm test` exits `0`
- Single E2E spec `specs/class-shared-materials.spec.ts` (`--repeat-each=5 --retries=0`) exits `0` with `5 passed`.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
