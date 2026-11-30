---
phase: 4
title: "Phase 4: Student Portal Integration (Take, Summary, Detail + Tests)"
status: pending
priority: P0
effort: "1.5h"
dependencies: [1, 2, 3]
---

# Phase 4: Student Portal Integration (Take, Summary, Detail + Tests)

## Goal

Tích hợp `ShadowingLessonWorkspace` và `ShadowingSummaryPanel` vào luồng học viên (`QuizTakeView`, `AttemptSummaryPage`, `AttemptDetailPage`) với autosave từng câu một nguồn sự thật từ `QuizAttemptStore`, xử lý đúng `hasServerAnswers` cho chuỗi rỗng `""`, và cách ly tuyệt đối lịch sử `mcq1`.

## Files to Create / Modify

- Modify: `apps/student/src/components/quiz/quiz-take-view.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`
- Modify: `apps/student/test/quiz-take-view.test.tsx`
- Modify: `apps/student/test/attempt-summary.test.tsx`
- Create: `apps/student/test/shadowing-student.test.tsx`

## Tasks & Steps

### Task 4.1 — Viết TDD tests (red phase) cho Student take, summary và detail shadowing
- **Goal:** Khẳng định hành vi take/autosave/reset/resume/submit/summary/detail cho bài shadowing và giữ nguyên hành vi cũ cho đề thường.
- **Target files and symbols:**
  - `apps/student/test/quiz-take-view.test.tsx`
  - `apps/student/test/attempt-summary.test.tsx`
  - `apps/student/test/shadowing-student.test.tsx`
- **Steps:**
  1. Trong `quiz-take-view.test.tsx` (hoặc `shadowing-student.test.tsx`): thêm test kiểm tra `QuizTakeView` với bài shadowing render `ShadowingLessonWorkspace`, bấm kiểm tra bằng gõ câu gọi `patchAnswer` với JSON `<= 500`, mở dialog `"Nộp bài"` hiển thị số câu shadowing chưa luyện đúng, `effectiveServerAnswers: {"0":""}` KHÔNG kích hoạt `QuizResumeDialog`, mở dialog thì `shortcutsDisabled` chặn phím tắt, và đề có câu `type: "mcq1"` vẫn render `QuizPaper` dù `detail.type === "shadowing"`.
  2. Trong `attempt-summary.test.tsx`: thêm test cho `summary.type === "shadowing"` render KPI 4 ô (không lộ raw JSON hay `"Đáp án: PASS"`) và link sang `/detail`.
  3. Thêm test cho `AttemptDetailPage` với shadowing hiển thị kết quả đã nộp và cho phép luyện thêm cục bộ mà không gọi `PATCH`/`POST` lên server.
- **Success criteria:** Các test mới thất bại trước khi sửa code `apps/student`.
- **Verify:** `pnpm --filter student exec vitest run test/shadowing-student.test.tsx test/attempt-summary.test.tsx` exits non-zero.

### Task 4.2 — Tích hợp `QuizTakeView`, `AttemptSummaryPage` và `AttemptDetailPage`
- **Goal:** Hoàn thiện luồng học viên cho shadowing và sửa bug `hasServerAnswers` khi key mang giá trị `""`.
- **Target files and symbols:**
  - `apps/student/src/components/quiz/quiz-take-view.tsx` (`hasServerAnswers`, `resolveSubmitDialogCopy`, `QuizTakeView`)
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (`AttemptSummaryScreen`)
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` (`AttemptDetailScreen`)
- **Steps:**
  1. Trong `quiz-take-view.tsx`:
     - Nhận diện `isShadowing = isShadowingQuiz(detail.questions, detail.type)` (đặt sau check guard null/loading, giữ đúng thứ tự hook trước mọi early return).
     - Sửa `hasServerAnswers`: kiểm tra `Object.values(effectiveServerAnswers).some((v) => v.trim().length > 0)`.
     - Cập nhật `unansweredCount` & `resolveSubmitDialogCopy`: với `isShadowing`, đếm câu chưa luyện bằng `parseShadowingProgress(answers[q]) === null` (để cả badge/copy của `QuizSubmitGuardDialog` khớp) và thêm nhánh copy shadowing rõ ràng.
     - Derive `shadowingProgressByIndex` trực tiếp bằng `useMemo` từ `snapshot.answers`; `onCommitProgress` gọi `store.setAnswer(idx, serializeShadowingProgress(next))`; `onResetProgress` chỉ gọi `store.setAnswer(k, "")` với các index đang có giá trị không rỗng.
     - Đặt `QuizRuntimeHeader` (gắn `ThemeToggle` vào `children`, `saveState`, `Nộp bài`) + `<ShadowingLessonWorkspace mode="take" shortcutsDisabled={needsResumeDialog || guardOpen || uploadBlocker.status === "blocked"} ... />` kèm `useQuizAudioStream` khi `detail.hasAudio`. Không hiển thị `detail.band` (`#847`).
  2. Trong `attempt/$attemptId.tsx`: rẽ nhánh `summary.type === "shadowing"` trước `AttemptScoreCard`/`AttemptCompactList`, tính KPI từ `summary.items` + `parseShadowingProgress`, render `ShadowingSummaryPanel` + CTA `"Xem chi tiết & luyện thêm"`.
  3. Trong `attempt/$attemptId.detail.tsx`: rẽ nhánh `isShadowingQuiz(attempt.questions, attempt.type)`, hydrate `initialProgress` từ `attempt.questions`, giữ rehearsal state cục bộ riêng (không gọi API), kèm nút `"Khôi phục kết quả đã nộp"` và `ThemeToggle` trên header.
- **Success criteria:** Toàn bộ test trong `apps/student` (bao gồm `text-bg-guard.test.ts`, `quiz-take-view.test.tsx`, `attempt-summary.test.tsx`, `shadowing-student.test.tsx`) đều pass.
- **Verify:** `pnpm --filter student test && pnpm --filter student check-types` exits 0.

## Verification

- `pnpm --filter student test && pnpm --filter student check-types` exits 0.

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
