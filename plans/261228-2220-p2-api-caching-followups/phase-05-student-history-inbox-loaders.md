# Phase 5 — Student History, Inbox Polling & Non-blocking Route Loaders

## Goal
Thêm `keepPreviousData` + `staleTime` 10 phút cho tháng/tuần quá khứ ở `/history`; giảm tần suất `useStudentInbox` từ 15s → 60s + refetch khi mở chuông sau >5s; bổ sung non-blocking route `loader`s (`prefetchQuery` + chained `ensureQueryData(me)`) để tận dụng `defaultPreload: "intent"` và phá waterfall 3 tầng trên Home `/`.

## Target files and symbols
- `apps/student/src/lib/repos/student.ts`, `vocab.ts`, `placement-test.ts`
- `apps/student/src/components/layout/notification-bell.tsx`
- `apps/student/src/routes/_auth/history.tsx`, `index.tsx`, `schedule.tsx`, `classes/index.tsx`, `classes/$classId.tsx`, `tuition/index.tsx`, `practice/vocabulary/index.tsx`
- `apps/student/test/history-and-loaders-cache.test.tsx` (new)

## Verify
`pnpm --filter student exec vitest run test/history-and-loaders-cache.test.tsx test/notification-bell.test.tsx test/student-schedule-and-vocab-cache.test.tsx test/student-overview-cache.test.tsx test/wrong-role-loader-fallback.test.tsx test/auth-route-guard.test.ts test/practice-route-gates.test.tsx` exits 0.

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
