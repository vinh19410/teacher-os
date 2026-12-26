---
phase: 1
title: "Phase 1: QuizRoutePending, 4 Route Loaders & TDD Tests"
status: todo
priority: P2
effort: "1h"
dependencies: []
---

# Phase 1: QuizRoutePending, 4 Route Loaders & TDD Tests

## Goal
Xây dựng component `QuizRoutePending` siêu nhẹ theo `DESIGN.md`, cấu hình `pendingMs: 0` + `pendingMinMs: 0` + `pendingComponent` trên 4 route quiz (gate `PRACTICE_ROUTES_LIVE` cho practice), thêm abort guard cho take loaders, và chứng minh toàn bộ hành vi bằng TDD integration tests với `@tanstack/react-router` thật.

## Files to Create / Modify
- Create: `apps/student/src/components/quiz/quiz-route-pending.tsx`
- Create: `apps/student/test/quiz-route-pending.test.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/$assignmentId.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/practice/$testId.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`
- Modify: `apps/student/src/components/quiz/quiz-take-view.tsx`
- Modify: `apps/student/test/attempt-summary.test.tsx`

## Tasks & Steps

### Task 1.1 — Viết TDD test (Red phase) trong `apps/student/test/quiz-route-pending.test.tsx`
- Goal: Tạo bộ component + router integration tests phủ đầy đủ 8 kịch bản transition và edge cases trước khi sửa code ứng dụng.
- Target files and symbols: `apps/student/test/quiz-route-pending.test.tsx`.
- Steps:
  1. Tạo `apps/student/test/quiz-route-pending.test.tsx` (`// @vitest-environment jsdom`), mock `@/lib/auth-client` và `@/lib/query-client`.
  2. Viết component tests cho `QuizRoutePending` (`data-testid="quiz-route-pending"`, `role="status"`, `aria-live="polite"`, link `Thoát`, không có `<h1>` rỗng, `motion-reduce:animate-none`, skeleton `aria-hidden="true"`).
  3. Viết integration tests với `createRouter` + `createMemoryHistory` (`defaultPendingMs: 100`, `defaultPendingMinMs: 0`) cho: cold click (`< 30ms` ẩn dashboard, hiện `QuizRoutePending`), in-flight preload, completed preload (không nháy), expired `_auth.beforeLoad`, submitted redirect, bấm `Thoát` giữa chừng + 3 kết cục promise cũ (in_progress / submitted / reject 500), nested `attempt/$attemptId` → `attempt/$attemptId/detail` & direct `/detail`, và `practice/$testId` khi `PRACTICE_ROUTES_LIVE` bật vs tắt.
- Success criteria: File test chạy đến bước import `@/components/quiz/quiz-route-pending` và fail đúng pha Red.
- Verify: `pnpm --filter student exec vitest run test/quiz-route-pending.test.tsx` exits non-zero (missing module `@/components/quiz/quiz-route-pending`).

### Task 1.2 — Tạo `apps/student/src/components/quiz/quiz-route-pending.tsx`
- Goal: Tạo skeleton runtime shell nhẹ, đồng bộ với `QuizRuntimeHeader` và `DESIGN.md`, không kéo dependency nặng vào main bundle.
- Target files and symbols: `apps/student/src/components/quiz/quiz-route-pending.tsx` (`QuizRoutePending`, `QuizRoutePendingProps`).
- Steps:
  1. Chỉ import `Link` (`@tanstack/react-router`), `buttonVariants` (`@teacher-os/ui/components/button`), `Loader2` (`lucide-react`), `cn` (`@/lib/cn`).
  2. Render wrapper `data-testid="quiz-route-pending"` (`flex min-h-svh flex-col bg-muted/30`), sticky `h-14` header khớp padding `QuizRuntimeHeader` với nút `Thoát` (`Link to={exitTo}`) và thanh title skeleton `aria-hidden="true"`.
  3. Render `<main className="mx-auto w-full max-w-[720px] flex-1 px-4 py-6">` chứa `<div role="status" aria-live="polite">` (`Loader2` + `label`) và card skeleton `aria-hidden="true"` có `motion-reduce:animate-none`.
- Success criteria: File tồn tại, sạch lint/type, không chứa `<h1>` rỗng hay hex cứng.
- Verify: `pnpm --filter student check-types` exits 0 (hoặc chạy tiếp sau Task 1.3 nếu cần).

### Task 1.3 — Gắn `pendingMs: 0` + `QuizRoutePending` cho 4 route quiz, `QuizTakeView` và mock test
- Goal: Kích hoạt pending state tức thì cho cả 4 route quiz, tái dùng ở nhánh `isPending || !data` của runtime views, bảo vệ loader khi navigation bị hủy, và giữ nguyên `<Loader />` ở error/wrong-role.
- Target files and symbols: `$assignmentId.tsx`, `practice/$testId.tsx`, `attempt/$attemptId.tsx`, `attempt/$attemptId.detail.tsx`, `quiz-take-view.tsx`, `attempt-summary.test.tsx`.
- Steps:
  1. Cập nhật `$assignmentId.tsx`: `pendingMs: 0`, `pendingMinMs: 0`, `pendingComponent: AssignmentQuizRoutePending`, guard `if (abortController.signal.aborted)` trước `localStorage.removeItem` + `throw redirect(...)`.
  2. Cập nhật `practice/$testId.tsx`: spread `pendingMs: 0, pendingMinMs: 0, pendingComponent: PracticeQuizRoutePending` chỉ khi `PRACTICE_ROUTES_LIVE` là `true`, thêm `abortController.signal.aborted` guard.
  3. Cập nhật `attempt/$attemptId.tsx`: thêm `AttemptRoutePending` dùng `useRouterState` phân biệt `/detail`, gắn `pendingMs: 0, pendingMinMs: 0, pendingComponent`, thay `<Loader />` ở `AttemptSummaryPage`.
  4. Cập nhật `attempt/$attemptId.detail.tsx`: thêm `AttemptDetailRoutePending`, gắn `pendingMs: 0, pendingMinMs: 0, pendingComponent`, thay `<Loader />` ở `AttemptDetailPage` và `AttemptDetailScreen`.
  5. Cập nhật `quiz-take-view.tsx`: thay `<Loader />` ở `isPending` và `detail === null` bằng `QuizRoutePending` theo `source.kind` (giữ `<Loader />` ở `QuizTakeError`).
  6. Thêm `useRouterState` vào mock `@tanstack/react-router` trong `apps/student/test/attempt-summary.test.tsx`.
- Success criteria: Tất cả unit/integration tests pass và main bundle `apps/student` không tăng bất thường.
- Verify: `pnpm --filter student exec vitest run test/quiz-route-pending.test.tsx test/practice-route-gates.test.tsx test/attempt-summary.test.tsx test/quiz-take-view.test.tsx test/wrong-role-loader-fallback.test.tsx test/shadowing-student.test.tsx test/text-bg-guard.test.ts && pnpm --filter student test && pnpm --filter student build` exits 0.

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
