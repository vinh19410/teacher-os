---
title: "Phase 1: Fix timing-dependent tests"
status: todo
---

# Phase 1: Fix timing-dependent tests

## Goal
Fix all 3 root-cause timing races in production code and tests (plus the adjacent `Modal` focus guard) with deterministic unit tests and strict E2E synchronization.

## Files to Create / Modify
- Modify: `apps/web/src/components/leads/placement-submission-panel.tsx`
- Modify: `apps/web/src/components/leads/placement-submission-panel.test.tsx`
- Modify: `apps/web/src/components/templates/template-editor-modal.tsx`
- Modify: `apps/web/src/components/ui/modal.tsx`
- Modify: `apps/web/src/components/ui/modal.test.tsx`
- Modify: `apps/web/src/routes/_auth/templates/index.test.tsx`
- Modify: `apps/e2e/specs/message-templates.spec.ts`
- Modify: `apps/web/src/components/exam-import/exam-import-screen.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/tests/import.test.tsx`
- Modify: `apps/e2e/specs/ai-exam-import-ac-003.spec.ts`

## Tasks & Steps

### Task 1.1 — Clear Zalo copy timer on unmount in `PlacementSubmissionPanel`
- Goal: No timer or post-await state/toast update fires after `PlacementSubmissionPanel` unmounts; clipboard mocks are restored between tests.
- Target files and symbols: `apps/web/src/components/leads/placement-submission-panel.tsx` (`copyZaloTimerRef`, `mountedRef`, `handleCopyZalo`), `apps/web/src/components/leads/placement-submission-panel.test.tsx` (`afterEach`, new describe block).
- Steps:
  1. Add `copyZaloTimerRef` and `mountedRef` plus a StrictMode-safe `useEffect(..., [])` that resets `mountedRef.current = true` on mount and marks `false` + clears the timer on cleanup.
  2. Guard `try` and `catch` after `await navigator.clipboard.writeText(...)` with `if (!mountedRef.current) return;`; clear any prior timer before scheduling a new 2000ms timer and clear the ref inside the callback.
  3. In `placement-submission-panel.test.tsx`, restore `navigator.clipboard` to `{ writeText: clipboardWriteMock }` in `afterEach` and add 3 tests: (a) unmount cancels pending 2000ms timer, (b) unmount while clipboard promise is pending schedules no timer and emits no toast (resolve and reject cases), (c) second copy resets the 2000ms countdown.
- Success criteria: Unmounting cancels the pending timer cleanly, no post-unmount toast/timer fires, and a second click extends the copied indicator by 2000ms.
- Verify: `pnpm --filter web exec vitest run src/components/leads/placement-submission-panel.test.tsx` exits 0 with 0 `ReferenceError`.

### Task 1.2 — Synchronous caret restoration in `TemplateEditorModal`, `Modal` focus guard, and `message-templates.spec.ts`
- Goal: Inserting a variable chip places focus and caret synchronously on React commit (before any `requestAnimationFrame`), handles `next === body`, prevents `Modal`'s late `rAF` from stealing focus already inside the modal, and makes `insertWeeklyVarsInEditor` assert exact prefix + caret.
- Target files and symbols: `apps/web/src/components/templates/template-editor-modal.tsx` (`useIsomorphicLayoutEffect`, `pendingCaretRef`, `insertTokenAtCursor`), `apps/web/src/components/ui/modal.tsx` (`rafId` callback), `apps/web/src/components/ui/modal.test.tsx`, `apps/web/src/routes/_auth/templates/index.test.tsx`, `apps/e2e/specs/message-templates.spec.ts` (`insertWeeklyVarsInEditor`).
- Steps:
  1. Replace `requestAnimationFrame` in `template-editor-modal.tsx` with `pendingCaretRef` + `useIsomorphicLayoutEffect(..., [body])`, clearing `pendingCaretRef.current = null` when `!open` and when `justOpened`. Handle `next === body` directly without setting `pendingCaretRef.current`.
  2. In `modal.tsx`, bail out of the initial `requestAnimationFrame` focus move if `!modalRef.current || modalRef.current.contains(document.activeElement)`.
  3. Add unit test in `modal.test.tsx` verifying late `rAF` does not steal focus from an already-focused modal input.
  4. Add `vi.restoreAllMocks()` in `templates/index.test.tsx` `afterEach` and add tests covering no-op `rAF` synchronous focus/caret, 4-chip sequential weekly loop producing exact 4 lines, and `next === body` without leaking `pendingCaretRef`.
  5. Update `insertWeeklyVarsInEditor` in `message-templates.spec.ts` to assert exact `expected`, poll `{ start, end, len }`, press `Enter`, assert `expected + "\n"`, and assert exact 4-line final string.
- Success criteria: Token insertion never nests even when `Enter` fires immediately after clicking a chip; `Modal` never steals focus back to close button.
- Verify: `pnpm --filter web exec vitest run src/routes/_auth/templates/index.test.tsx src/components/ui/modal.test.tsx` exits 0.

### Task 1.3 — Unified slot tree in `ExamImportScreen` and `ai-exam-import-ac-003.spec.ts`
- Goal: Transitioning `isWide` across `1024px` never unmounts `ExtractedExamPanel`, preserving focus, `confirmed`, and unsaved `localDraft`; E2E waits for desktop layout and writes screenshots to `testInfo.outputPath(...)` unless `CAPTURE_POT_DIR` is set.
- Target files and symbols: `apps/web/src/components/exam-import/exam-import-screen.tsx` (`useIsWide`, workspace render), `apps/web/src/routes/_auth/assignments/tests/import.test.tsx`, `apps/e2e/specs/ai-exam-import-ac-003.spec.ts`.
- Steps:
  1. In `useIsWide()`, guard `typeof window === "undefined" || typeof window.matchMedia !== "function"` and sync `setIsWide(mq.matches)` inside `useEffect`.
  2. Unify `{job?.draft && (...)}` into one wrapper `<div>` with conditional `className={isWide ? "grid grid-cols-2 items-start gap-6" : undefined}`, slot 0 `(isWide || activeTab === "document") && <SourceColumn job={job} />`, slot 1 `(isWide || activeTab === "questions") && <ExtractedExamPanel ... />`, and sibling `{!isWide && <div className="sticky ..."><Tabs ... /></div>}`.
  3. Add controllable `matchMedia` listener test in `import.test.tsx` proving narrow (`questions` tab, unsaved edit, focused & checked checkbox) → wide preserves the exact same checkbox DOM node, focus, `checked`, unsaved answer, and enabled publish button.
  4. In `ai-exam-import-ac-003.spec.ts`, route the 3 viewport screenshots to `testInfo.outputPath(...)` unless `CAPTURE_POT_DIR` is set, and wait for `tab` count 0 + `source-document-viewer` visible after `setViewportSize({ width: 1440, height: 900 })` before focusing `review-confirmation-checkbox`.
- Success criteria: Existing narrow-tab unmounting contract still passes; narrow → wide preserves focus, `confirmed`, and unsaved edits.
- Verify: `pnpm --filter web exec vitest run src/routes/_auth/assignments/tests/import.test.tsx` exits 0.

## Todo
- [x] Task 1.1 complete and verified
- [x] Task 1.2 complete and verified
- [x] Task 1.3 complete and verified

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
