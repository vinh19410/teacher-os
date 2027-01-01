---
phase: 2
title: "Khung làm bài dùng chung"
status: pending
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: Khung làm bài dùng chung

## Goal
Toàn bộ phần nhìn thấy của màn làm bài nằm trong `packages/ui`; `QuizTakeView` chỉ còn dữ liệu, autosave và nộp bài.

## Files to Create / Modify
- Create trong `packages/ui/src/components/quiz/`: `quiz-take-layout.tsx`, `quiz-runtime-header-bar.tsx`, `quiz-lifecycle-dialogs.tsx` (chuyển từ student), `speaking-upload-dropzone.tsx`
- Create: `packages/ui/src/lib/quiz-submit-copy.ts` (chuyển `resolveSubmitDialogCopy`)
- Modify: `apps/student/src/components/quiz/{quiz-take-view,quiz-runtime-header,quiz-lifecycle-dialogs,speaking-submission-panel}.tsx`

## Tasks & Steps

### Task 2.1 — Chuyển phần không phụ thuộc app
- Goal: dialog, câu chữ hộp nộp, thanh header và vùng tải file nói dùng được từ cả hai app.
- Steps: chuyển mã nguyên văn; file cũ ở student re-export hoặc bọc phần có `<Link>`; giữ mọi testid và class.
- Success criteria: import cũ trong test student vẫn chạy.
- Verify: `pnpm --filter student exec tsc --noEmit` exits 0.

### Task 2.2 — `QuizTakeLayout`
- Goal: một component dựng khung: nền, header, banner, thanh bút tô + từ điển, ba bố cục (shadowing, chia đôi, một cột), footer theo kỹ năng.
- Steps:
  1. Chuyển JSX từ `quiz-take-view.tsx` nguyên văn.
  2. Thêm prop `frame: "viewport" | "parent"`; `parent` thay `min-h-svh`/`lg:h-svh` bằng chiều cao của vùng chứa.
  3. Vùng tô sáng nhận state từ ngoài (học viên lưu localStorage) hoặc tự giữ trong bộ nhớ (xem trước).
  4. `QuizTakeView` render `QuizTakeLayout`.
- Success criteria: DOM học viên không đổi.
- Verify: `pnpm --filter student exec vitest run` exits 0 mà không sửa kỳ vọng nào.

### Task 2.3 — Phím tắt shadowing trong lớp phủ
- Goal: phím tắt vẫn chạy khi bài shadowing nằm trong một lớp phủ `aria-modal`.
- Target files: `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` và test.
- Steps: chỉ chặn phím khi có modal khác không chứa bài shadowing; test cả hai trường hợp.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing-lesson-workspace.test.tsx` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
