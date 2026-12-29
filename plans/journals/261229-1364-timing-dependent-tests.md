# Journal — Fix remaining timing-dependent tests (#1364)

- **Date:** 2026-12-29
- **Issue:** [vinh19410/teacher-os#1364](https://github.com/vinh19410/teacher-os/issues/1364)
- **Branch:** `fix/1364-timing-dependent-tests`
- **Base:** `origin/develop` (`6095f2a0`)

## Root Causes Proven

1. **`PlacementSubmissionPanel` (`ReferenceError: window is not defined`):** `setTimeout(() => setCopiedZalo(false), 2000)` inside `handleCopyZalo` was never stored or cleared on unmount, so Vitest teardown of `jsdom` occasionally raced with the pending 2s callback. Fixed with `copyZaloTimerRef`, `mountedRef` (StrictMode-safe cleanup), and post-await guards on both `try`/`catch`. Also fixed test hygiene in `afterEach` (`vi.restoreAllMocks()` before `vi.useRealTimers()` and restoring `navigator.clipboard`).
2. **`TemplateEditorModal` + `message-templates.spec.ts` (nested tokens `{{week_lessons}{{week_vocabulary}...}}`):** CI shard-3 artifact (`52228931722`) showed `\n\n{{week_schedule}}{{week_lessons}{{week_vocabulary}{{week_range}}}}\n` (69 chars). Deferring `focus()` + `setSelectionRange` into `requestAnimationFrame` let `Enter` fire before the frame callback, shifting the string and pulling the caret between `}}`. Replaced `rAF` with `pendingCaretRef` + `useIsomorphicLayoutEffect([body])` (handling `next === body` directly and clearing on close/reopen), added a 1-line focus guard in `Modal`'s initial `rAF` callback, and tightened `insertWeeklyVarsInEditor` to assert exact prefix, poll caret `{ start, end, len }`, assert `toBeFocused()`, and assert exact 4-line final value.
3. **`ExamImportScreen` + `ai-exam-import-ac-003.spec.ts` (unchecked checkbox after resize):** CI shard-1 artifact (`51962769563`) showed the desktop 2-column layout freshly mounted after `setViewportSize({ width: 1440, height: 900 })`. Because `isWide` and `!isWide` returned different React tree shapes, the async `matchMedia` `"change"` event unmounted `ExtractedExamPanel`, wiping focus, `confirmed`, and unsaved `localDraft`. Unified the wrapper `<div>` with fixed slot positions (`SourceColumn` slot 0, `ExtractedExamPanel` slot 1), synced `setIsWide(mq.matches)` in `useEffect`, waited for desktop 2-column layout in the E2E spec, and routed screenshots to `testInfo.outputPath(...)` unless `CAPTURE_POT_DIR` is set.

## Key Pitfalls Caught

- Default shell Node was `v26.9.0` (missing default `localStorage` without `--localstorage-file`); CI pins Node 24, so all verification ran under `$HOME/.nvm/versions/node/v24.22.2/bin`.
- Code review caught a phantom assertion in `templates/index.test.tsx` (`textarea.setSelectionRange(1, 1)` called after `fireEvent.change`), fixed by removing that line and spying `HTMLTextAreaElement.prototype.setSelectionRange`.
- Local `server#test` hit a 1-off 5000ms CPU-contention timeout in `admin-library.test.ts:4699` (passes standalone in `869ms`), and `test:design-compare` hit 1 macOS reap-timing assertion at line 937 (PID already exited). Neither file is touched by this PR.

## Verification Summary

- 20/20 process-level Vitest runs (`placement-submission-panel`, `templates/index`, `import`, `modal`): all green, 0 `ReferenceError`.
- 20/20 targeted E2E stress runs (`ai-exam-import-ac-003.spec.ts` + `message-templates.spec.ts`, `--repeat-each=10 --retries=0 --workers=2`): 20 passed (2.1m), 0 failed, 0 flaky.
- Post-review re-verification: `biome check` clean, 67/67 Vitest passed, `message-templates.spec.ts --repeat-each=3 --retries=0 --workers=1` passed 3/3.
- `pnpm exec biome check .` (0 errors), `pnpm check-types` (15/15), `turbo run test --filter=!server --concurrency=1` (12/12, including `web#test` 303/303 files / 3778/3778 tests).
