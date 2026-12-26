---
phase: 2
title: "Phase 2: Route Preload/HTTP Cache & Footer Milestone"
status: done
priority: P1
effort: "30m"
dependencies: [1]
---

# Phase 2: Route Preload/HTTP Cache & Footer Milestone

## Goal

Chặn cache preload/HTTP trả `serverAnswers` cũ ở hai route làm bài (`$assignmentId.tsx`, `practice/$testId.tsx`, `GET .../quiz`), và bỏ giữ chuỗi `sr-only` cũ trên `QuizEssayFooter` và `QuizNavigator`.

## Files to Create / Modify

- Create: `packages/ui/src/components/quiz/quiz-essay-footer.test.tsx`
- Modify: `apps/server/src/routes/student-quiz.test.ts`
- Modify: `apps/server/src/routes/student-practice.test.ts`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/$assignmentId.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/practice/$testId.tsx`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/student-practice.ts`
- Modify: `packages/ui/src/components/quiz/quiz-essay-footer.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-navigator.tsx`

## Tasks & Steps

### Task 2.1 — Write failing TDD tests for `sr-only` milestone clearing & server no-store headers
- **Goal:** Khoá hành vi xoá chuỗi milestone `sr-only` khi `wordCount` qua mốc (vd `50 -> 83`, `50 -> 49`) và header `Cache-Control: no-store` + `Vary: Cookie, x-student-org-id` ở server.
- **Target files and symbols:** `packages/ui/src/components/quiz/quiz-essay-footer.test.tsx`, `apps/server/src/routes/student-quiz.test.ts`, `apps/server/src/routes/student-practice.test.ts`.
- **Steps:**
  1. Tạo `packages/ui/src/components/quiz/quiz-essay-footer.test.tsx` (`// @vitest-environment jsdom`) test `QuizEssayFooter` và `QuizNavigator`: render ở `50` từ → `role="status"` chứa `"50 từ — chưa đạt tối thiểu 250 từ"`; rerender lên `83` từ → `role="status"` (`.sr-only`) rỗng `""` và bộ đếm chính hiển thị `83`; rerender lên `250` từ → `"Đã đạt tối thiểu 250 từ"`; rerender lên `251` hoặc xuống `49` từ → `.sr-only` rỗng `""`.
  2. Trong `apps/server/src/routes/student-quiz.test.ts` và `apps/server/src/routes/student-practice.test.ts`, thêm assertions kiểm tra response của `GET /assignments/:assignmentId/quiz` và `GET /practice/:testId/quiz` có `cache-control: no-store` và `vary` chứa `Cookie`, `x-student-org-id`.
- **Success criteria:** Các test mới thất bại trên code chưa sửa.
- **Verify:** `pnpm --filter @teacher-os/ui test src/components/quiz/quiz-essay-footer.test.tsx` và `pnpm --filter server exec vitest run src/routes/student-quiz.test.ts src/routes/student-practice.test.ts` fail ở red phase.

### Task 2.2 — Disable route preload cache and add server `Cache-Control: no-store`
- **Goal:** Đảm bảo mọi lượt vào/hover preload route làm bài đều nhận dữ liệu mới nhất từ server.
- **Target files and symbols:** `apps/student/src/routes/_auth/learn/quizzes/$assignmentId.tsx` (`Route`), `apps/student/src/routes/_auth/learn/quizzes/practice/$testId.tsx` (`Route`), `apps/server/src/routes/student.ts` (`GET /assignments/:assignmentId/quiz`), `apps/server/src/routes/student-practice.ts` (`GET /practice/:testId/quiz`).
- **Steps:**
  1. Trong `$assignmentId.tsx`: thêm `preloadStaleTime: 0` trên `createFileRoute` và truyền `staleTime: 0` vào `studentQueryClient.fetchQuery({ ...quizDetailQueryOptions(source), staleTime: 0 })`.
  2. Trong `practice/$testId.tsx`: thêm `preloadStaleTime: 0` trên `createFileRoute`.
  3. Trong `apps/server/src/routes/student.ts` (handler `GET /assignments/:assignmentId/quiz`) và `apps/server/src/routes/student-practice.ts` (handler `GET /practice/:testId/quiz`), thêm `c.header("Cache-Control", "no-store");` và `c.header("Vary", "Cookie, x-student-org-id");` trước `return c.json(...)`.
- **Success criteria:** Server quiz tests và student typecheck pass.
- **Verify:** `pnpm --filter server exec vitest run src/routes/student-quiz.test.ts src/routes/student-practice.test.ts` exits 0.

### Task 2.3 — Remove stale `announceRef` latching in `QuizEssayFooter` and `QuizNavigator`
- **Goal:** Render trực tiếp `{announce ?? ""}` / `{writingAnnounce ?? ""}` trong `<span role="status" className="sr-only">` và dọn import `useRef` không còn dùng.
- **Target files and symbols:** `packages/ui/src/components/quiz/quiz-essay-footer.tsx` (`QuizEssayFooter`), `packages/ui/src/components/quiz/quiz-navigator.tsx` (`QuizNavigator`).
- **Steps:**
  1. Trong `quiz-essay-footer.tsx`: bỏ `useRef` khỏi import React, xoá `announceRef`, đổi `{announceRef.current}` thành `{announce ?? ""}`.
  2. Trong `quiz-navigator.tsx`: bỏ `useRef` khỏi import React, xoá `writingAnnounceRef`, đổi `{writingAnnounceRef.current}` thành `{writingAnnounce ?? ""}`.
- **Success criteria:** Toàn bộ `@teacher-os/ui` tests và `student` quiz-navigator tests pass.
- **Verify:** `pnpm --filter @teacher-os/ui test && pnpm --filter student exec vitest run test/quiz-navigator.test.tsx` exits 0.

## Verification

- `pnpm --filter @teacher-os/ui test` exits 0
- `pnpm --filter server exec vitest run src/routes/student-quiz.test.ts src/routes/student-practice.test.ts` exits 0
- `pnpm --filter student exec vitest run test/quiz-navigator.test.tsx` exits 0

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
