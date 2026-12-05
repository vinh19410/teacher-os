---
phase: 2
title: "SpeakingWordBankCard, QuizPaper & Student/Grading Previews"
status: done
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 2: SpeakingWordBankCard, QuizPaper & Student/Grading Previews

## Goal

Xây dựng component `SpeakingWordBankCard` với chip highlight chuẩn token `globals.css` (nhấn đậm cụm chính, làm nhạt chỗ điền, đạt tương phản WCAG AA Light/Dark) và tích hợp thống nhất vào `QuizPaper` (học viên), `PromptStudentPaper`, `StudentPreviewPaper` (giáo viên xem trước) và `SubmissionView` (chấm bài).

## Files to Create / Modify

- Create: `packages/ui/src/components/assignments/speaking-word-bank-card.tsx`
- Create: `packages/ui/src/components/assignments/speaking-word-bank-card.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.test.tsx`
- Modify: `apps/web/src/components/assignments/prompt-student-paper.tsx`
- Modify: `apps/web/src/components/assignments/student-preview-paper.tsx`
- Modify: `apps/web/src/components/assignments/student-preview-paper.test.tsx`
- Modify: `apps/web/src/components/assignments/prompt-preview-aside.test.tsx`
- Modify: `apps/web/src/components/classes/assign-class-prompt-modal.tsx`
- Modify: `apps/web/src/components/classes/assign-class-prompt-modal.test.tsx`
- Modify: `apps/web/src/components/grading/submission-view.tsx`
- Modify: `apps/web/src/components/grading/submission-view.test.tsx`

## Tasks & Steps

### Task 2.1 — Tạo `SpeakingWordBankCard` (`@teacher-os/ui`)
- **Target:** `packages/ui/src/components/assignments/speaking-word-bank-card.tsx`, `packages/ui/src/components/assignments/speaking-word-bank-card.test.tsx`.
- **Steps:**
  1. Render `<section aria-labelledby={headingId} data-testid="speaking-word-bank">` khi `chunks.length > 0` (trả `null` nếu rỗng).
  2. Dùng token full-strength từ `packages/ui/src/styles/globals.css` (tuyệt đối không hard-code hex, không dùng opacity `/45`/`/50` làm trượt WCAG 1.4.11):
     - Container: `rounded-lg border border-reading-highlight-border bg-warn-soft p-3.5 sm:p-4`.
     - Header gồm tiêu đề (`title = "Chunks gợi ý"`), badge phụ tuỳ chọn (`subtitle`, `text-muted-foreground dark:text-foreground/80 text-xs`), và badge đếm `aria-hidden="true"` (`${chunks.length} cụm`, `text-muted-foreground dark:text-foreground/80 text-xs tabular-nums`).
     - Danh sách `<ul className="mt-2.5 flex flex-wrap gap-2">`, mỗi chip `<li>` dùng `inline-flex max-w-full flex-wrap items-baseline rounded-md border border-reading-highlight-border bg-reading-highlight px-2.5 py-1.5 text-sm leading-snug text-foreground break-words`.
  3. Dùng `tokenizeSpeakingChunk(chunk)` để render:
     - `kind === "main"` → `<span className="font-semibold text-foreground">`
     - `kind === "placeholder"` → `<span className="font-normal italic text-muted-foreground dark:text-foreground/80">`
- **Acceptance criteria:** Chip bọc dòng gọn trên màn `375px` không tràn ngang; placeholder, header subtitle/count badge và viền đạt WCAG AA/1.4.11 ở cả Light và Dark mode.

### Task 2.2 — Tích hợp vào `QuizPaper` cho màn làm bài & soi bài học viên
- **Target:** `packages/ui/src/components/quiz/quiz-paper.tsx`, `packages/ui/src/components/quiz/quiz-paper.test.tsx`.
- **Steps:**
  1. Bổ sung `"wordBank"` vào `QuizPaperDetail` (`Pick<StudentQuizDetail, ... | "wordBank">`).
  2. Trong nhánh `isSpeaking` (lines 928–937), gọi `parseSpeakingGuidance({ intro: detail.intro, note: detail.note ?? "", wordBank: detail.wordBank, hideTeacherAnswerKey: true })`.
  3. Render `visibleIntro` và `visibleNote` qua `RichTextBody` (bỏ qua nếu rỗng), sau đó render `<SpeakingWordBankCard>` nếu `chunks.length > 0` — đặt ngay trước Cue card (Part 2) và danh sách câu hỏi `detail.prompt` (Part 1/3).
  4. Viết unit tests trong `quiz-paper.test.tsx` xác nhận: (a) Speaking có `wordBank` cấu trúc hiển thị `SpeakingWordBankCard`, (b) dữ liệu legacy *Lesson 1 Homework 5.1* tách thành 12 chip và ẩn hoàn toàn dòng `Answer key:`, (c) `note` hướng dẫn học viên bình thường (ví dụ `"Nói tự nhiên, không đọc giấy."`) vẫn hiển thị.
- **Acceptance criteria:** Không có regressions trên bài Reading/Listening/Writing/Shadowing trong `quiz-paper.test.tsx` và `apps/student/test/quiz-paper.test.tsx`.

### Task 2.3 — Đồng bộ Preview giáo viên (`PromptStudentPaper`, `StudentPreviewPaper`, `AssignClassPromptModal`) và Chấm bài (`SubmissionView`)
- **Target:** `apps/web/src/components/assignments/prompt-student-paper.tsx`, `apps/web/src/components/assignments/student-preview-paper.tsx`, `apps/web/src/components/classes/assign-class-prompt-modal.tsx`, `apps/web/src/components/grading/submission-view.tsx`, cùng các file `.test.tsx` tương ứng.
- **Steps:**
  1. Ở `PromptStudentPaper`, `StudentPreviewPaper` và `SelectedPromptPreviewContent` (`assign-class-prompt-modal.tsx`), khi `skillId === "speaking"`, dùng `parseSpeakingGuidance({ intro: ..., note: ..., wordBank: ..., hideTeacherAnswerKey: true })` để hiển thị `visibleIntro`, `visibleNote` và `<SpeakingWordBankCard>` giống hệt `QuizPaper`; chỉ hiện `<Tag>Có hướng dẫn thêm</Tag>` ở `StudentPreviewPaper` và `AssignClassPromptModal` khi `!isEmptyRichText(visibleNote)`.
  2. Ở `SubmissionView` (màn chấm bài Speaking), gọi `parseSpeakingGuidance({ intro: sub.prompt.intro ?? "", note: sub.prompt.note, wordBank: sub.prompt.wordBank, hideTeacherAnswerKey: false })` và **chỉ render `<SpeakingWordBankCard>`** nếu `chunks.length > 0` (giữ nguyên hiển thị đề + audio player).
  3. Cập nhật tests ở `student-preview-paper.test.tsx`, `prompt-preview-aside.test.tsx`, `assign-class-prompt-modal.test.tsx`, `submission-view.test.tsx`.
- **Acceptance criteria:** Tab "Đề phía học viên" ở `/assignments`, `/assignments/preview`, modal giao bài và màn chấm bài khớp nhất quán với màn hình làm bài thật của học viên.

## Verification

- `pnpm --filter @teacher-os/ui test`
- `pnpm --filter student exec vitest run test/quiz-paper.test.tsx`
- `pnpm --filter web exec vitest run src/components/assignments/student-preview-paper.test.tsx src/components/assignments/prompt-preview-aside.test.tsx src/components/classes/assign-class-prompt-modal.test.tsx src/components/grading/submission-view.test.tsx`
- `pnpm check-types`

## Risks & Mitigations

- **Contrast ở Dark mode:** Trên nền `--reading-highlight` (`oklch(0.37 0.08 86)`) và `--warn-soft` trên `--card`, `--muted-foreground` (`oklch(0.708 0 0)`) bị dưới ngưỡng 4.5:1; dùng `dark:text-foreground/80` cho cả placeholder lẫn header subtitle/count badge giúp đạt ≥ 6.1:1 AA.
- **Mất thông tin khi preview ở chế độ học viên:** Chỉ ẩn `Answer key:` ở góc nhìn học viên, còn ở form soạn/chi tiết chấm bài giáo viên không xóa mất dữ liệu gốc.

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
