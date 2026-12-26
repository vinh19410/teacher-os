---
title: "Phase 1: Contracts & Backend Grounding"
status: done
priority: P1
effort: "6h"
dependencies: []
---

# Phase 1: Contracts & Backend Grounding

## Overview

Mở rộng hợp đồng API và tầng server (`quiz-explanation`) để sinh giải thích tiếng Việt kèm dẫn chứng tiếng Anh trích nguyên văn từ đề/bài đọc/transcript, kiểm chứng (grounding) chống bịa trích dẫn, lưu cache dùng chung theo đề (`v: 3`, bỏ hậu tố `@superseded:`), và chỉ phát `explanationRefs` qua opt-in `?includeRefs=1`.

## Goal

Hoàn thiện schema, OpenAI/fake generator, grounding, cache reuse và endpoint opt-in `?includeRefs=1` với đầy đủ unit test TDD.

## Files to Create / Modify

- Modify: `packages/api/src/contracts.ts`
- Create: `apps/server/src/lib/quiz-explanation/grounding.ts`
- Create: `apps/server/src/lib/quiz-explanation/grounding.test.ts`
- Modify: `apps/server/src/lib/quiz-explanation/generator.ts`
- Modify: `apps/server/src/lib/quiz-explanation/openai-generator.ts`
- Modify: `apps/server/src/lib/quiz-explanation/openai-generator.test.ts`
- Modify: `apps/server/src/lib/quiz-explanation/fake-generator.ts`
- Modify: `apps/server/src/lib/quiz-explanation/service.ts`
- Modify: `apps/server/src/lib/quiz-explanation/service.test.ts`
- Modify: `apps/server/src/lib/quiz-review.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/grading.ts`
- Modify: `apps/server/src/routes/student-quiz-ai-explanation.test.ts`

## Requirements

- [x] Định nghĩa `quizExplanationRefSchema` (`quote`, `source: "passage" | "transcript" | "question"`) và thêm `explanationRefs` optional vào `quizAttemptDetailSchema` + `teacherAutoSubmissionQuestionSchema`.
- [x] Viết `grounding.ts` với `extractCanonicalPlainText`, `findGroundedQuote`, `groundQuestionRefs`, `groundPartExplanations`.
- [x] Cập nhật `generator.ts`, `openai-generator.ts`, `fake-generator.ts`, `service.ts` (`v: 3`, `@superseded:` strip, parse chuỗi cũ lẫn object mới).
- [x] Wire `?includeRefs=1` và lọc `passage`/`transcript` refs của `partIndex > 0` khi `parts.length > 1` trong `student.ts`, `grading.ts`, `quiz-review.ts`.

## Implementation Steps

### Task 1.1 — Contracts cho `explanationRefs`
- **Goal**: Thêm schema dẫn chứng có giới hạn và optional trên payload review sau nộp.
- **Target files and symbols**: `packages/api/src/contracts.ts` (`QUIZ_EXPLANATION_REF_SOURCES`, `QUIZ_EXPLANATION_REF_QUOTE_MAX`, `QUIZ_EXPLANATION_REFS_MAX`, `quizExplanationRefSchema`, `quizAttemptDetailSchema`, `teacherAutoSubmissionQuestionSchema`).
- **Steps**:
  1. Export `QUIZ_EXPLANATION_REF_SOURCES = ["passage", "transcript", "question"] as const`, `QUIZ_EXPLANATION_REF_QUOTE_MAX = 240`, `QUIZ_EXPLANATION_REFS_MAX = 3`.
  2. Export `quizExplanationRefSchema = z.object({ quote: z.string().trim().min(1).max(QUIZ_EXPLANATION_REF_QUOTE_MAX), source: z.enum(QUIZ_EXPLANATION_REF_SOURCES) }).strict()` và type `QuizExplanationRef`.
  3. Thêm `explanationRefs: z.array(quizExplanationRefSchema).max(QUIZ_EXPLANATION_REFS_MAX).optional()` vào item câu hỏi trong `quizAttemptDetailSchema` và `teacherAutoSubmissionQuestionSchema` (giữ nguyên `studentQuizQuestionSchema` và `assignmentQuestionSchema`).
- **Success criteria**: Type check pass; schema strict chấp nhận payload có hoặc không có `explanationRefs`.
- **Verify**: `pnpm --filter @teacher-os/api check-types && pnpm --filter @teacher-os/api test` exits 0.

### Task 1.2 — Grounding & Sanitization helper (TDD)
- **Goal**: Kiểm chứng từng `quote` trả về từ AI phải khớp nguyên văn có trong bài đọc/transcript/đề câu hỏi và làm sạch URL/HTML trên cả `explanation` lẫn `refs`.
- **Target files and symbols**: `apps/server/src/lib/quiz-explanation/grounding.ts`, `apps/server/src/lib/quiz-explanation/grounding.test.ts`.
- **Steps**:
  1. Viết `grounding.test.ts` trước (red phase) cho: giải mã đầy đủ HTML named/numeric entities (`decodeHtmlEntities`, `extractCanonicalPlainText`), `sanitizeExplanationText` lọc HTML tags / URL / external domain khỏi `explanation`, curly quotes & dashes, collapse whitespace, snap lại nguyên văn gốc, `parseTableStemForGrounding`, chặn `source: "passage"` với `listening`, từ chối quote chứa `____`/`[table]`, bao gồm `q.opts` + `group.instruction` + `part.intro` trong corpus `"question"`, fallback nguồn khi `source` khai báo lệch, lọc trùng và cap tối đa 3 refs.
  2. Cài đặt `decodeHtmlEntities`, `extractCanonicalPlainText`, `sanitizeExplanationText`, `findGroundedQuote`, `groundQuestionRefs`, `groundPartExplanations` trong `grounding.ts`.
- **Success criteria**: 100% trích dẫn bịa hoặc chứa URL/HTML bị loại bỏ; `explanation` sạch HTML/URL; trích dẫn hợp lệ trả đúng chuỗi nguyên văn trong source text.
- **Verify**: `pnpm --filter server test src/lib/quiz-explanation/grounding.test.ts` exits 0.

### Task 1.3 — Generator, OpenAI schema/prompt & Fake generator
- **Goal**: Yêu cầu model trả cấu trúc `{ index, explanation, refs }`, dùng chung `extractCanonicalPlainText`, giữ `fake-generator` deterministic cho E2E/unit test.
- **Target files and symbols**: `apps/server/src/lib/quiz-explanation/generator.ts` (`GeneratedQuestionExplanation`, `normalizeGeneratedExplanations`), `apps/server/src/lib/quiz-explanation/openai-generator.ts` (`buildJsonSchema`, `buildMessages`), `apps/server/src/lib/quiz-explanation/fake-generator.ts` (`createFakeQuizExplanationGenerator`), `apps/server/src/lib/quiz-explanation/openai-generator.test.ts`.
- **Steps**:
  1. Cập nhật `generator.ts` với `GeneratedQuestionExplanation = { explanation: string; refs: QuizExplanationRef[] }`, làm sạch `explanation` bằng `sanitizeExplanationText` và chuẩn hóa `refs` trong `normalizeGeneratedExplanations` (cap ≤ 3 refs, ≤ 240 ký tự).
  2. Cập nhật `openai-generator.ts` dùng `extractCanonicalPlainText` trong `formatQuestionBlock` & `buildMessages`; cập nhật `buildJsonSchema()` (`required: ["index", "explanation", "refs"]`, `additionalProperties: false`, **không** đặt `maxItems`/`maxLength` trong OpenAI strict schema); prompt tiếng Việt giữ cụm `"KHÔNG đưa đường link URL"` và hướng dẫn trích cụm tiếng Anh nguyên văn trong `"..."` kèm `refs`.
  3. Cập nhật `fake-generator.ts` để trích cụm tiếng Anh nguyên văn từ `passage` / `transcript` / `stem` sinh `refs` thực tế (lồng vào `"..."` trong câu tiếng Việt và vẫn khớp regex `/Giải thích AI \(GPT-6 Luna\) cho câu \d+/`).
  4. Cập nhật `openai-generator.test.ts` (strict schema mới, parse refs hợp lệ, sanitize explanation, loại ref sai).
- **Success criteria**: `openai-generator.test.ts` pass với strict schema, sanitize explanation và refs normalization.
- **Verify**: `pnpm --filter server test src/lib/quiz-explanation/openai-generator.test.ts` exits 0.

### Task 1.4 — Service cache (`v: 3`, `v: 2` fallback, `@superseded:`, grounding) & Routes (`?includeRefs=1`)
- **Goal**: Lưu kết quả đã grounded vào `quiz_explanation_cache`, chia sẻ giữa các org kể cả prompt `@superseded:`, giữ fallback `v: 2` read-only cho giáo viên, chỉ phát `explanationRefs` khi có `?includeRefs=1` và cắt `passage`/`transcript` refs từ `partIndex > 0` khi nhiều phần.
- **Target files and symbols**: `apps/server/src/lib/quiz-explanation/service.ts` (`ResolvedExplanationQuestion`, `finalizeProcessingRow`), `service.test.ts`, `apps/server/src/lib/quiz-review.ts` (`buildQuizReviewEvaluation`), `apps/server/src/routes/student.ts`, `apps/server/src/routes/grading.ts` (`loadAutoGradableAttempt`), `apps/server/src/routes/student-quiz-ai-explanation.test.ts`.
- **Steps**:
  1. Trong `service.ts`: export `ResolvedExplanationQuestion = AssignmentQuestion & { explanationRefs?: QuizExplanationRef[] }`; strip `@superseded:.*` ở `resolveExplanationScopeKey`; nâng `computePartContentHash` lên `v: 3` với `extractCanonicalPlainText` đồng thời giữ riêng `computeLegacyV2ContentHash` gọi `htmlToPlainText` cũ; cập nhật `parseCachedExplanations` đọc cả `string` cũ và `{ explanation, refs? }` (có `sanitizeExplanationText`, không đụng giải thích thủ công); truyền `part` vào `finalizeProcessingRow` để chạy `groundPartExplanations` trước khi lưu `status: "ready"` (lưu đủ refs vào DB); khi `triggerIfMissing === false` và miss/chưa `ready` ở `v: 3`, fallback tra `computeLegacyV2ContentHash` trên `scopeKey` rồi `rawRef` và trả `generating: false` nếu có `v: 2` `ready`; chỉ strip `passage`/`transcript` refs của `partIndex > 0` (`parts.length > 1`) tại lúc emit output.
  2. Cập nhật `buildQuizReviewEvaluation` (`quiz-review.ts`) nhận `ResolvedExplanationQuestion[]` + `includeRefs?: boolean`, `loadAutoGradableAttempt` (`grading.ts`) nhận `{ includeRefs }`, và `student.ts` / `grading.ts` truyền `c.req.query("includeRefs") === "1"`.
  3. Bổ sung unit & integration tests trong `service.test.ts` và `student-quiz-ai-explanation.test.ts` kiểm `@superseded:`, `v: 2` teacher fallback (kể cả khi `v: 3` đang `processing`), cache reuse giữa org/học viên, `?includeRefs=1` off/on, multi-part stripping tại output, sanitize XSS/URL trên write & read cache, và manual explanation untouched.
- **Success criteria**: Tất cả test server về giải thích AI và grading đều xanh.
- **Verify**: `pnpm --filter server test src/lib/quiz-explanation src/routes/student-quiz-ai-explanation.test.ts src/routes/student-quiz-explanation.test.ts src/routes/grading.test.ts` exits 0.

## Todo

- [x] Task 1.1: Contracts `quizExplanationRefSchema` & `explanationRefs`
- [x] Task 1.2: Grounding helper & tests
- [x] Task 1.3: Generator, OpenAI schema/prompt & Fake generator
- [x] Task 1.4: Service cache & Routes `?includeRefs=1`

## Success Criteria

- [x] Tất cả file trong Phase 1 type-check sạch và pass toàn bộ test suite liên quan.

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
