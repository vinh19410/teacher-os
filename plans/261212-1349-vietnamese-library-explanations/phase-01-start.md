---
title: "Server, UI và kiểm chứng"
status: done
---

# Phase 1: Server, UI và kiểm chứng

Lệnh test chạy qua `ak host gate --`. Thư mục gốc: repo root.

## Task 1.1 — Module phân loại ngôn ngữ và tạo ref
- Goal: hàm thuần `isVietnameseExplanation`, `deriveExplanationRefs`.
- Target files: `apps/server/src/lib/quiz-explanation/library-explanation.ts` và `.test.ts` (mới).
- Steps (test trước):
  1. Phân loại: HTML/entity → plain text, NFC, bỏ blockquote và đoạn trong ngoặc kép; tiếng Việt khi
     có `[ăđĩũơư, U+1EA0–U+1EF9]` hoặc ≥2 từ chứa `[àáâãèéêìíòóôõùúý]`.
  2. Ref: lấy blockquote và đoạn trong ngoặc kép (≥2 từ); không có thì cả text. Tách câu, câu >240
     cắt ở ranh giới mệnh đề, neo bằng `groundQuestionRefs`, tối đa 3.
- Success criteria: mẫu thật từ seed phân loại đúng; ref là substring của bài đọc/transcript.
- Verify: `ak host gate -- pnpm --filter server exec vitest run src/lib/quiz-explanation` thoát 0.

## Task 1.2 — Ghép giải thích trong service và route
- Goal: acceptance criteria 1–4.
- Target files: `service.ts` (`resolveAttemptExplanations`, `computePartContentHash`),
  `generator.ts` (`sourceHint?`), `openai-generator.ts` (`formatQuestionBlock`),
  `routes/grading.ts` (`triggerIfMissing: true`), `service.test.ts`.
- Steps (test trước):
  1. Part có `libraryRef`: ưu tiên tiếng Việt của snapshot, rồi của đề hiện hành; chỉ có tiếng Anh
     thì gỡ khỏi `merged` và giữ làm fallback.
  2. Hint lấy từ `part.questions`, cắt 1.000 ký tự, chỉ vào hash khi có.
  3. Đọc cache v:2 trước khi claim, không phụ thuộc `triggerIfMissing`.
  4. Fallback text + refs khi part không generating và không có kết quả AI. Refs tạo bằng quy tắc đi
     qua cùng bộ lọc multi-part.
- Success criteria: các ca trong acceptance criteria có test.
- Verify: `ak host gate -- pnpm --filter server exec vitest run src/lib/quiz-explanation src/routes`
  thoát 0.

## Task 1.3 — UI disclosure
- Goal: acceptance criteria 5.
- Target files: `packages/ui/src/components/quiz/quiz-review-item.tsx` (`QuizExplanationDisclosure`)
  và test DOM cạnh đó.
- Steps (test trước): HTML luôn qua `RichTextBody`; chip "Dẫn chứng" hiện khi có refs.
- Verify: `ak host gate -- pnpm --filter @teacher-os/ui exec vitest run src/components/quiz` thoát 0.

## Task 1.4 — Gate chung
- Verify: `ak host gate -- pnpm exec biome check .`, `ak host gate -- pnpm check-types`,
  `ak host gate -- pnpm test` thoát 0. Grep `apps/e2e/specs` tìm spec phụ thuộc giải thích tiếng Anh
  của đề thư viện; chạy `student-quiz-ai-explanation.spec.ts` và `teacher-auto-graded-review.spec.ts`
  với port 8100–8105.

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
