---
phase: 2
title: "SpeakingWordBankCard, QuizPaper & Student/Grading Previews"
status: todo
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
- Modify: `apps/web/src/components/grading/submission-view.tsx`
- Modify: `apps/web/src/components/grading/submission-view.test.tsx`

## Tasks & Steps

### Task 2.1 — Tạo `SpeakingWordBankCard` (`@teacher-os/ui`)
- **Target:** `packages/ui/src/components/assignments/speaking-word-bank-card.tsx`, `packages/ui/src/components/assignments/speaking-word-bank-card.test.tsx`.
- **Steps:**
  1. Render `<section aria-labelledby={headingId} data-testid="speaking-word-bank">` khi `chunks.length > 0` (trả `null` nếu rỗng).
  2. Dùng token từ `packages/ui/src/styles/globals.css` (tuyệt đối không hard-code hex):
     - Container: `rounded-lg border border-reading-highlight-border/45 bg-warn-soft/50 p-3.5 sm:p-4`.
     - Header gồm tiêu đề (`title = "Chunks gợi ý"`), badge phụ tuỳ chọn (`subtitle`, ví dụ `"Word Bank Lesson 1"` hoặc `"Word Bank"`), và badge đếm `aria-hidden="true"` (`${chunks.length} cụm`, `tabular-nums`) để không làm nhiễu accessible name.
     - Danh sách `<ul className="mt-2.5 flex flex-wrap gap-2">`, mỗi chip `<li>` dùng `inline-flex max-w-full flex-wrap items-baseline rounded-md border border-reading-highlight-border/50 bg-reading-highlight/70 px-2.5 py-1.5 text-sm leading-snug text-foreground dark:bg-reading-highlight/85`.
  3. Dùng `tokenizeSpeakingChunk(chunk)` để render:
     - `kind === "main"` → `<span className="font-semibold text-foreground">`
     - `kind === "placeholder"` → `<span className="font-normal italic text-muted-foreground dark:text-foreground/80">`
- **Acceptance criteria:** Chip bọc dòng gọn trên màn `375px` không tràn ngang; placeholder không bị mất tương phản trong Dark mode; `speaking-word-bank-card.test.tsx` kiểm tra đầy đủ cấu trúc DOM, `aria-hidden` trên badge đếm và phân tách token đậm/nhạt.

### Task 2.2 — Tích hợp vào `QuizPaper` cho màn làm bài & soi bài học viên
- **Target:** `packages/ui/src/components/quiz/quiz-paper.tsx`, `packages/ui/src/components/quiz/quiz-paper.test.tsx`.
- **Steps:**
  1. Bổ sung `"wordBank"` vào `QuizPaperDetail` (`Pick<StudentQuizDetail, ... | "wordBank">`).
  2. Trong nhánh `isSpeaking` (hiện đang render `[detail.intro, detail.note ?? ""]` tại lines 928–937), gọi `parseSpeakingGuidance({ intro: detail.intro, note: detail.note ?? "", wordBank: detail.wordBank, hideTeacherAnswerKey: true })`.
  3. Render `visibleIntro` và `visibleNote` qua `RichTextBody` (bỏ qua nếu rỗng), sau đó render `<SpeakingWordBankCard>` nếu `chunks.length > 0` — đặt ngay trước Cue card (Part 2) và danh sách câu hỏi `detail.prompt` (Part 1/3).
  4. Viết unit tests trong `quiz-paper.test.tsx` xác nhận: (a) Speaking có `wordBank` cấu trúc hiển thị `SpeakingWordBankCard`, (b) dữ liệu legacy *Lesson 1 Homework 5.1* tách thành 12 chip và ẩn hoàn toàn dòng `Answer key:`, (c) `note` hướng dẫn học viên bình thường (ví dụ `"Nói tự nhiên, không đọc giấy."`) vẫn hiển thị.
- **Acceptance criteria:** Không có regressions trên bài Reading/Listening/Writing/Shadowing trong `quiz-paper.test.tsx`.

### Task 2.3 — Đồng bộ Preview giáo viên (`PromptStudentPaper`, `StudentPreviewPaper`) và Chấm bài (`SubmissionView`)
- **Target:** `apps/web/src/components/assignments/prompt-student-paper.tsx`, `apps/web/src/components/assignments/student-preview-paper.tsx`, `apps/web/src/components/grading/submission-view.tsx`, cùng các file `.test.tsx` tương ứng.
- **Steps:**
  1. Ở `PromptStudentPaper` và `StudentPreviewPaper`, khi `skillId === "speaking"`, dùng `parseSpeakingGuidance({ intro: props.intro ?? "", note: props.note ?? "", wordBank: props.wordBank, hideTeacherAnswerKey: true })` để hiển thị `visibleIntro`, `visibleNote` và `<SpeakingWordBankCard>` giống hệt `QuizPaper` (khắc phục việc preview giáo viên trước đây không hiển thị `intro`/`note` của Speaking).
  2. Ở `SubmissionView` (màn chấm bài Speaking), hiển thị `<SpeakingWordBankCard>` nếu `sub.prompt.wordBank` có dữ liệu hoặc `parseSpeakingGuidance` trích xuất được chunks từ `sub.prompt.note` (chỉ đọc hướng dẫn/word bank, giữ nguyên hiển thị đề + audio player).
  3. Cập nhật tests ở `student-preview-paper.test.tsx`, `prompt-preview-aside.test.tsx`, `submission-view.test.tsx`.
- **Acceptance criteria:** Tab "Đề phía học viên" ở `/assignments` và `/assignments/preview` khớp 100% với màn hình làm bài thật của học viên.

## Verification

- `pnpm --filter @teacher-os/ui test`
- `pnpm --filter web exec vitest run src/components/assignments/student-preview-paper.test.tsx src/components/assignments/prompt-preview-aside.test.tsx src/components/grading/submission-view.test.tsx`
- `pnpm check-types`

## Risks & Mitigations

- **Contrast ở Dark mode:** Trên nền `--reading-highlight` (`oklch(0.37 0.08 86)`), `--muted-foreground` (`oklch(0.708 0 0)`) có thể dưới ngưỡng 4.5:1; dùng `dark:text-foreground/80` giúp chữ phụ nghiêng vẫn rõ nét và đạt AA.
- **Mất thông tin khi preview ở chế độ học viên:** Đảm bảo chỉ ẩn `Answer key:` ở góc nhìn học viên, còn ở form soạn/chi tiết chấm bài giáo viên không xóa mất dữ liệu gốc.
