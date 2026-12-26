---
title: "exercise-answer-explanations"
description: "Giải thích đáp án bài tập bằng tiếng Việt có dẫn chứng cụm từ tiếng Anh trong bài, highlight tương tác hai chiều và lưu cache theo đề để tái sử dụng."
status: completed
priority: P1
effort: "2d"
tags: [quiz, ai-explanation, highlight, student, web, server, ui]
created: 2026-12-09
---

# exercise-answer-explanations

## Overview

Nâng cấp hệ thống giải thích đáp án tự chấm (`quiz_explanation_cache`, OpenAI `gpt-6-luna` Responses API) để mỗi giải thích tiếng Việt đi kèm danh sách cụm từ tiếng Anh trích nguyên văn từ bài đọc, transcript hoặc đề câu hỏi đã được server kiểm chứng (`groundExplanationRefs`), tự động lưu theo đề để tái sử dụng cho mọi học viên/tổ chức, đồng thời hiển thị highlight chỉ đọc và điều hướng hai chiều trên cổng học viên lẫn giao diện chấm bài giáo viên.

## Advisor Scope Lock (`--advice`)

- **Locked Scope**:
  - Tái sử dụng `quiz_explanation_cache.explanations_json` (không thêm migration DB), lưu `{ explanation, refs? }` tương thích ngược với chuỗi cũ, nâng `computePartContentHash` từ `v: 2` lên `v: 3`, chuẩn hóa `resolveExplanationScopeKey` (bỏ hậu tố `@superseded:<promptId>`).
  - Bắt buộc OpenAI schema trả `refs: [{ quote, source }]`, kiểm chứng server-side `groundExplanationRefs` (snap nguyên văn, lọc URL/trích dẫn bịa, giới hạn độ dài/số lượng), cập nhật `createFakeQuizExplanationGenerator` sinh `refs` tất định.
  - Opt-in wire `?includeRefs=1` trên `GET /api/student/attempts/:attemptId/detail` và `GET /api/grading/:attemptId?v=2` để không làm vỡ client `.strict()` trong cửa sổ deploy `server` trước `lms`, đồng thời lọc bỏ `refs` `passage`/`transcript` của `partIndex > 0` ở bài luyện nhiều phần (`parts.length > 1`).
  - Bổ sung token `--evidence-highlight*` đạt chuẩn WCAG AA (Light/Dark), tách `<fieldset disabled>` ở `QuizQuestionItem`/`QuizMcqManyCard`, và highlight tương tác hai chiều trên 4 bề mặt: Reading split-pane (`AnnotatableReadingPassage`), passage thường trong `QuizPaper`, `TranscriptBody`, và `QuizQuestionItem`/`QuizInlineInstruction`/`QuizReviewItem`.
- **Explicit Non-Goals**:
  - Không tạo migration hay bảng/cột DB mới.
  - Không gọi AI hay tách heuristic ref cho giải thích thủ công của giáo viên (`assignment_prompt.questions[i].explanation`), Writing, Speaking, Shadowing, hoặc Listening thiếu transcript.
  - Không thiết kế lại màn tự luyện nhiều phần để nối `passage`/`transcript` của `partRows[1+]`.
  - Không highlight tọa độ pin trên ảnh `PinOverlay` (`refs: []` hợp lệ).
  - Không thêm thao tác sửa/xóa cho AI evidence highlights (chỉ có nút bật/tắt `"Dẫn chứng đáp án"`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Chuẩn hóa hợp đồng API, OpenAI schema, server grounding và tái sử dụng cache theo đề (`v: 3`, `@superseded:` canonicalization, `?includeRefs=1`) | P1 |
| 2 | Xây dựng token màu tương phản AA (Light/Dark) và bộ khớp trích dẫn + tách AST nhiều lớp thuần túy | P1 |
| 3 | Tích hợp highlight dẫn chứng, sửa bẫy `<fieldset disabled>`, điều hướng hai chiều trên Student Detail và Teacher AutoSubmissionView | P1 |
| 4 | Hoàn thiện E2E Playwright, ảnh POT 3 viewport + dark mode, `design:compare`, gates local và đồng bộ `DESIGN.md` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Contracts & Backend Grounding](./phase-01-start.md) | Done |
| 2 | [Phase 2: Tokens & Evidence Matching](./phase-02-tokens-and-evidence-matching.md) | Done |
| 3 | [Phase 3: Review UI Highlighting & Navigation](./phase-03-review-ui-highlighting-and-navigation.md) | Done |
| 4 | [Phase 4: E2E, Visual Verification & Docs](./phase-04-e2e-visual-verification-and-docs.md) | Done |

## Success Criteria

- [x] `quizExplanationRefSchema` và `explanationRefs` tùy chọn có mặt trên `quizAttemptDetailSchema` và `teacherAutoSubmissionQuestionSchema`, giữ nguyên tương thích ngược khi thiếu `?includeRefs=1`.
- [x] `groundExplanationRefs` kiểm chứng 100% `refs` theo văn bản nguồn (`passage` / `transcript` / `question`), lọc trích dẫn bịa/URL/quá ngắn, và tái sử dụng cache giữa các học viên/tổ chức (kể cả `@superseded:` cùng nội dung).
- [x] Highlight dẫn chứng hiển thị rõ trên Light/Dark (`>= 4.5:1`), không phá vỡ highlight/ghi chú học viên, hỗ trợ nhảy hai chiều Câu ↔ Bài đọc / Transcript / Đề câu hỏi.
- [x] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`, `pnpm design:compare` và E2E targeted specs pass toàn bộ.

## Red Team Review & Post-Plan Conditions (`--advice`)

Plan đã được rà soát qua 3 lăng kính Red-Team (Security Adversary, Failure Mode Analyst, Assumption Destroyer) và cố vấn Kongming Post-Plan Gates, thống nhất hợp nhất 11 chỉnh sửa (RT-1 → RT-11 + 5 điều kiện Kongming) vào `phase-01` → `phase-04`:
- **Security & Cache (`phase-01`)**: Bổ sung `sanitizeExplanationText` (lọc URL/domain/HTML) trên cả `explanation` lẫn `refs` trước khi ghi cache và khi đọc cache; render AI explanation bằng React nodes an toàn; giữ nguyên `assignmentQuestionSchema` `.strict()` và xuất `ResolvedExplanationQuestion`, truyền `part` vào `finalizeProcessingRow`, truyền `includeRefs` vào `buildQuizReviewEvaluation` & `loadAutoGradableAttempt`.
- **Canonical Text & Legacy Fallback (`phase-01`)**: Dùng chung `extractCanonicalPlainText` (decode full HTML entities) ở `grounding.ts`, `openai-generator.ts`, và `computePartContentHash` (`v: 3`); giữ riêng `computeLegacyV2ContentHash` (`htmlToPlainText`) fallback cho luồng `triggerIfMissing === false` của giáo viên (trả `generating: false` kể cả khi `v: 3` đang `processing`); bỏ `maxItems`/`maxLength` khỏi OpenAI strict schema; chỉ lọc `partIndex > 0` `passage`/`transcript` lúc emit.
- **Tokens & Overlap Matching (`phase-02`)**: Dùng OKLCH in-gamut đạt `>= 4.5:1` với `--foreground` và `>= 3.0:1` với `--background`/`--card`; hỗ trợ `blockBreakOffsets` virtual spaces trong `findBestQuoteMatch`; cho phép nhiều câu chồng lấn spans (`evidences: ResolvedEvidenceSpan[]`); thống nhất attribute `data-evidence-ids` (space-separated) và helper `findEvidenceElements`.
- **Review UI & Two-Way Jump (`phase-03`)**: Sửa selector `[data-evidence-ids]`, CSS specificity overlap giữa `data-has-note` và `data-evidence-overlap`, xử lý `QuizInlineInstruction` (`data-inline-review-q`) & `QuizMcqManyCard` (`effectiveReview`, metadata entries, `data-questions`, `data-explanation-questions`, stem/opts highlight), `TranscriptBody` flat canonical + double speaker-prefix strip, `EvidencePassageBody` cho `introPreamble` / `instructionToShow` & fallback `QuizReadingSplitLayout`, pending-scroll race fix, SSR `DOMParser` guard, `AutoSubmissionView` `activeEvidence` reset, và cập nhật `apps/web/src/lib/repos/grading.test.ts`.
- **E2E, POT & Dual-Stage Ship (`phase-04`)**: Bảo toàn 4 ảnh `1094-ai-explanation-*.png`, xuất ảnh mới `<issue>-answer-explanation-highlight-*.png`, kiểm Teacher `/grading/:attemptId`, và ship `main` trên branch sạch cắt từ `origin/main` (`0.0.43 -> 0.0.44`) thay vì merge `develop`.

<!-- slug: exercise-answer-explanations -->
