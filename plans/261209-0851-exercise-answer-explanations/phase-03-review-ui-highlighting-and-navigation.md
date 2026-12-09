---
title: "Phase 3: Review UI Highlighting & Navigation"
status: done
priority: P1
effort: "8h"
dependencies: [1, 2]
---

# Phase 3: Review UI Highlighting & Navigation

## Overview

Hiển thị highlight dẫn chứng và điều hướng hai chiều trên mọi bề mặt review (Reading split-pane, passage trong `QuizPaper`, `TranscriptBody`, `QuizQuestionItem`/`ClozeStemText`/`QuizInlineInstruction` và `QuizReviewItem`/`QuizMcqManyCard`), sửa bẫy `<fieldset disabled>`, và kết nối `?includeRefs=1` ở Student Detail lẫn Teacher `AutoSubmissionView`.

## Goal

Học viên và giáo viên xem được giải thích tiếng Việt với cụm tiếng Anh được highlight trực tiếp trong giải thích lẫn bài gốc, bấm nhảy qua lại giữa câu hỏi và vị trí dẫn chứng mà không làm hỏng highlight cá nhân, khả năng truy cập hay test cũ.

## Files to Create / Modify

- Create: `packages/ui/src/components/quiz/evidence-passage-body.tsx`
- Create: `packages/ui/src/components/quiz/evidence-passage-body.test.tsx`
- Modify: `packages/ui/src/components/quiz/annotatable-reading-passage.tsx`
- Modify: `packages/ui/src/components/quiz/annotatable-reading-passage.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-reading-layout.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-reading-layout.test.tsx`
- Modify: `packages/ui/src/components/quiz/transcript-body.tsx`
- Create: `packages/ui/src/components/quiz/transcript-body.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-review-item.tsx`
- Modify: `packages/ui/src/components/assignments/cloze-stem.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-question-item.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-inline-instruction.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.test.tsx`
- Modify: `apps/student/src/lib/repos/quiz.ts`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`
- Modify: `apps/student/test/quiz-review-item.test.tsx`
- Modify: `apps/student/test/quiz-review-explanation-dom.test.tsx`
- Modify: `apps/web/src/lib/repos/grading.ts`
- Modify: `apps/web/src/lib/repos/grading.test.ts`
- Modify: `apps/web/src/components/grading/auto-submission-view.tsx`
- Modify: `apps/web/src/components/grading/auto-submission-view.test.tsx`

## Requirements

- [x] Không dùng `dangerouslySetInnerHTML` để chèn highlight; tái sử dụng `buildPassageModel` + React AST (guard rõ `typeof document !== "undefined" && typeof DOMParser !== "undefined"` để fallback `RichTextBody` trên SSR).
- [x] Thống nhất dùng attribute `data-evidence-ids` (space-separated) và helper `findEvidenceElements(root, evidenceId)` trên mọi bề mặt (hỗ trợ chồng lấn nhiều câu và overlap với `reading-hl`).
- [x] Trong `AnnotatableReadingPassage`: nút `Câu N` là sibling `<button data-reading-ui="true">` ngoài `</mark>` (hoặc `<span role="button">` khi `insideAnchor`); có toggle `"Dẫn chứng đáp án"` bật mặc định; pending-scroll effect chờ `evidenceVisible === true` trước khi cuộn và chỉ chạy khi `activeEvidence.source` khớp bề mặt.
- [x] Trong `QuizQuestionItem` và `QuizMcqManyCard`: tách `<fieldset disabled={reviewMode}>` bọc stem + choices, đặt `<QuizReviewItem>` / disclosure giải thích ra ngoài inner disabled `<fieldset>` nhưng vẫn nằm trong outer `<fieldset data-question={q}>`.
- [x] Hỗ trợ đầy đủ `QuizInlineInstruction` (`data-inline-review-q`) và `QuizMcqManyCard` (`effectiveReview`, `data-questions`, `data-explanation-questions`, bảo toàn mọi `explanationRefs` qua các câu trong cụm).
- [x] `<details data-testid="quiz-review-explanation">` giữ nguyên trạng thái đóng mặc định.
- [x] Khi `activeEvidence` trỏ tới `transcript`, `QuizPaper` tự mở `<details data-testid="quiz-review-transcript">` và chờ mở xong rồi mới cuộn tới `findEvidenceElements(root, activeEvidence.id)`.
- [x] `fetchAttemptDetail` gửi `?includeRefs=1`, `fetchSubmission` gửi `&includeRefs=1`, và `grading.test.ts` được cập nhật tương ứng.

## Implementation Steps

### Task 3.1 — `EvidencePassageBody` & `TranscriptBody`
- **Goal**: Render HTML passage / transcript với React AST highlight và plain transcript turns với highlight + nút `Câu N` + pending-scroll race-free.
- **Target files and symbols**: `packages/ui/src/components/quiz/evidence-passage-body.tsx`, `evidence-passage-body.test.tsx`, `packages/ui/src/components/quiz/transcript-body.tsx`, `transcript-body.test.tsx`.
- **Steps**:
  1. Tạo `EvidencePassageBody` với guard `typeof document !== "undefined" && typeof DOMParser !== "undefined"`, dựng `buildPassageModel` (với `blockBreakOffsets`), tách leaf bằng `splitLeafWithAnnotationsAndEvidence` (hỗ trợ nhiều câu chồng lấn), render `<mark className="evidence-hl" data-evidence-ids=... data-active=...>` + sibling `<button data-reading-ui="true" data-testid="evidence-question-badge">Câu N</button>` ngoài `</mark>` (hoặc `<span role="button" tabIndex={0}>` khi `insideAnchor`), có toggle `"Dẫn chứng đáp án"` tùy chọn (`showToggle`), pending-scroll ref chờ `evidenceVisible` trước khi cuộn đúng `source`, và fallback `RichTextBody` khi SSR hoặc không khớp span.
  2. Cập nhật `TranscriptBody` nhận `evidenceHighlights`, `activeEvidence`, `onSelectEvidenceQuestion`, `transcriptOpen`: nhánh HTML gọi `EvidencePassageBody` (`source="transcript"`, `allowSpeakerPrefixStrip`); nhánh plain ghép toàn bộ `turn.paragraphs` thành chuỗi canonical phẳng có `blockBreakOffsets` + `stripLeadingSpeakerPrefixes` (kể cả `Speaker 1:` lẫn `Speaker 1: Agent:`), giải mã span qua paragraphs/turns và slice từng `<p>` kèm sibling nút `Câu N` và scroll effect chờ `transcriptOpen`.
  3. Viết tests cho cả hai component (cross-tag `<em>...</em>`, overlap nhiều câu, speaker-prefix stripping, `splitMonologueParagraphs` boundary, scroll sau bật toggle, SSR fallback).
- **Success criteria**: Tests `evidence-passage-body.test.tsx` và `transcript-body.test.tsx` pass.
- **Verify**: `pnpm --filter @teacher-os/ui test src/components/quiz/evidence-passage-body.test.tsx src/components/quiz/transcript-body.test.tsx` exits 0.

### Task 3.2 — `AnnotatableReadingPassage` & `QuizReadingSplitLayout`
- **Goal**: Hiển thị hai lớp student highlight (readonly) + AI evidence highlight trong split-pane Reading với nút toggle `"Dẫn chứng đáp án"` và cuộn tự động tới `activeEvidence`.
- **Target files and symbols**: `packages/ui/src/components/quiz/annotatable-reading-passage.tsx`, `annotatable-reading-passage.test.tsx`, `packages/ui/src/components/quiz/quiz-reading-layout.tsx`, `quiz-reading-layout.test.tsx`.
- **Steps**:
  1. Thêm `evidenceHighlights`, `activeEvidence`, `onSelectEvidenceQuestion` vào `AnnotatableReadingPassage` và forward qua `QuizReadingSplitLayout` (thay `RichTextBody` ở nhánh fallback không có `annotations` bằng `EvidencePassageBody`).
  2. Dùng `resolveEvidenceSpans` với `model.blockBreakOffsets` + `splitLeafWithAnnotationsAndEvidence`, gắn `data-evidence-overlap="true"`, `data-evidence-ids`, `data-active` lên `mark.reading-hl` khi chồng lên student highlight, đặt sibling `Câu N` (`data-reading-ui="true"`) luôn nằm ngoài `</mark>`.
  3. Thêm nút toggle `"Dẫn chứng đáp án"` trong `headerBar` (ẩn khi không có evidence spans) và `pendingScrollSeqRef` + `useEffect([activeEvidence?.id, activeEvidence?.source, activeEvidence?.scrollSeq, evidenceVisible])` tự bật lại toggle nếu đang tắt rồi cuộn tới `findEvidenceElements(passageRef.current, activeEvidence.id)[0]` khi `activeEvidence.source === "passage"`.
  4. Kiểm giữ nguyên invariant `expect(html).not.toMatch(/[^:]overflow-y-auto/)` của `quiz-reading-layout.test.tsx`.
- **Success criteria**: Overlap student + evidence + multi-question render sạch không nested interactive tags; toggle và scroll hoạt động.
- **Verify**: `pnpm --filter @teacher-os/ui test src/components/quiz/annotatable-reading-passage.test.tsx src/components/quiz/quiz-reading-layout.test.tsx` exits 0.

### Task 3.3 — `QuizReviewItem`, `<fieldset>` Fix, Stem/Option/Inline Highlight & `QuizPaper`
- **Goal**: Sửa bẫy `<fieldset disabled>`, highlight cụm tiếng Anh trong lời giải thích & đề câu hỏi, render nút bấm ref sang nguồn và hỗ trợ `QuizInlineInstruction`, `QuizMcqManyCard`, non-split passage / intro / instruction.
- **Target files and symbols**: `packages/ui/src/components/quiz/quiz-review-item.tsx` (`ActiveEvidenceFocus`, `QuizExplanationDisclosure`, `QuizReviewItem`), `packages/ui/src/components/assignments/cloze-stem.tsx`, `packages/ui/src/components/quiz/quiz-question-item.tsx`, `packages/ui/src/components/quiz/quiz-inline-instruction.tsx`, `packages/ui/src/components/quiz/quiz-paper.tsx`, `quiz-paper.test.tsx`, `apps/student/test/quiz-review-item.test.tsx`, `apps/student/test/quiz-review-explanation-dom.test.tsx`.
- **Steps**:
  1. Mở rộng `QuizReviewInfo` với `explanationRefs`, `questionNumber`, `questionIndex`, `onFocusEvidence`, `activeEvidence`. Export `QuizExplanationDisclosure` dùng chung giữa `QuizReviewItem` và `QuizMcqManyCard` (luôn render plain/AI explanation an toàn qua `splitExplanationWithRefHighlights` không dùng `dangerouslySetInnerHTML`, chỉ giữ `RichTextBody` cho giải thích thủ công có HTML không kèm `explanationRefs`, kèm danh sách nút `data-testid="quiz-review-evidence-ref"`). Giữ `<details data-testid="quiz-review-explanation">` đóng mặc định.
  2. Trong `QuizQuestionItem` và `QuizMcqManyCard`: bỏ `disabled={reviewMode}` trên outer `<fieldset>`, bọc stem/cloze + choices trong một inner `<fieldset disabled={reviewMode} className="m-0 min-w-0 border-0 p-0">`, giữ `<QuizReviewItem>` / `<QuizExplanationDisclosure>` ngoài inner disabled `<fieldset>`.
  3. Hỗ trợ highlight `source === "question"` refs trên `QuizQuestionItem` (`stem`, `choiceRows` options, `parseTableStem`), `ClozeStemText`, và `QuizInlineInstruction` (kèm `data-inline-review-q={question.q}` ở khối review con và `data-evidence-ids` + scroll effect cho `question` refs).
  4. Trong `QuizPaper`: nhận `activeEvidence`, `onFocusEvidence`, `onSelectEvidenceQuestion`, `passageEvidenceTargets`, `transcriptEvidenceTargets`; render non-split passage, `introPreamble` và `instructionToShow` bằng `EvidencePassageBody` khi có target tương ứng; truyền `effectiveReview` vào `QuizMcqManyCard`, thay `Set<string>` bằng metadata entries `{ explanation, refs, questionIndices }`, gắn `data-questions` & `data-explanation-questions`, highlight `firstQ.stem` + `opts`; tự mở `transcriptDetailsRef` và truyền `transcriptOpen` vào `TranscriptBody`.
- **Success criteria**: Nút ref bên trong `QuizReviewItem` / `QuizMcqManyCard` không bị `disabled`; `quiz-review-item.test.tsx` (kể cả assert 2 `disabled=""` trên `tfng`) và `quiz-paper.test.tsx` đều pass.
- **Verify**: `pnpm --filter @teacher-os/ui test && pnpm --filter student test test/quiz-review-item.test.tsx test/quiz-review-explanation-dom.test.tsx` exits 0.

### Task 3.4 — Kết nối Student Detail & Teacher `AutoSubmissionView`
- **Goal**: Client gửi `?includeRefs=1`, truyền `explanationRefs` & handlers điều hướng hai chiều trên cả trang học viên và trang giáo viên.
- **Target files and symbols**: `apps/student/src/lib/repos/quiz.ts` (`fetchAttemptDetail`), `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` (`AttemptDetailScreen`), `apps/web/src/lib/repos/grading.ts` (`fetchSubmission`), `apps/web/src/lib/repos/grading.test.ts`, `apps/web/src/components/grading/auto-submission-view.tsx` (`AutoSubmissionView`), `auto-submission-view.test.tsx`.
- **Steps**:
  1. Cập nhật `fetchAttemptDetail` thêm `?includeRefs=1`, `fetchSubmission` thêm `&includeRefs=1`, và cập nhật assertion URL + test `explanationRefs` trong `apps/web/src/lib/repos/grading.test.ts`.
  2. Trong `AttemptDetailScreen` và `AutoSubmissionView`: dựng `passageEvidenceTargets` và `transcriptEvidenceTargets`; map `explanationRefs`, `questionNumber`, `questionIndex`, `onFocusEvidence`, `activeEvidence` vào `review`; viết helper `openAndScrollToQuestionReview(q, scrollToQuestion)` xử lý đủ 3 layout (ưu tiên `[data-inline-review-q]` mở cả `quiz-inline-review-details` + `quiz-review-explanation` và cuộn tới hàng review, `fieldset[data-questions]` / `[data-explanation-questions]` cho `mcq_many`, và `fieldset[data-question]` thường). Reset `setActiveEvidence(null)` trong `useEffect([submission.attemptId])` của `AutoSubmissionView`.
  3. Cập nhật/thêm tests trong `grading.test.ts`, `auto-submission-view.test.tsx` và `apps/student/test/` kiểm chứng render refs, click ref, toggle và jump-to-question.
- **Success criteria**: Student và Teacher đều điều hướng hai chiều mượt mà và pass unit test.
- **Verify**: `pnpm --filter student test && pnpm --filter web test src/lib/repos/grading.test.ts src/components/grading/auto-submission-view.test.tsx src/components/assignments/preview-quiz-simulation.test.tsx` exits 0.

## Todo

- [x] Task 3.1: `EvidencePassageBody` & `TranscriptBody`
- [x] Task 3.2: `AnnotatableReadingPassage` & `QuizReadingSplitLayout`
- [x] Task 3.3: `QuizReviewItem`, `<fieldset>` fix, stem/inline highlight & `QuizPaper`
- [x] Task 3.4: Student Detail & Teacher `AutoSubmissionView`

## Success Criteria

- [x] Toàn bộ UI & app tests trong `@teacher-os/ui`, `student`, `web` đều pass không skip/nới lỏng assertion.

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
