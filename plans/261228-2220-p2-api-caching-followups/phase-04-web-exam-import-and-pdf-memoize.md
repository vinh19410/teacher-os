# Phase 4 — Web ExamImportScreen Query & PDF/Seed Memoization

## Goal
Chuyển `GET /api/exam-imports/:jobId` sang React Query (`examImportJobQueryOptions`), giữ `ephemeralJob` + prime cache + guard 401; memoize `loadPdfMake()` & đăng ký font mặc định ở `placement-result-pdf.ts`, và memoize `placement-seed/questions.json` kèm `resetPlacementSeedCacheForTest()`.

## Target files and symbols
- `apps/web/src/lib/repos/exam-imports.ts`: `examImportJobQueryKey`, `examImportJobQueryOptions`
- `apps/web/src/components/exam-import/exam-import-screen.tsx`: `ExamImportScreen`
- `apps/web/src/routes/_auth/assignments/tests/import.test.tsx`
- `apps/web/src/lib/placement-result-pdf.ts` & `placement-result-pdf.test.ts`
- `apps/web/src/routes/_auth/placement-test/index.tsx` & `index.test.tsx`

## Verify
`pnpm --filter web exec vitest run src/routes/_auth/assignments/tests/import.test.tsx src/lib/placement-result-pdf.test.ts src/routes/_auth/placement-test/index.test.tsx` exits 0.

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
