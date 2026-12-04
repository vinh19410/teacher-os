---
title: "Homework Speaking: Word Bank (Chunks gợi ý) có cấu trúc, highlight & ẩn Answer key phía học viên"
description: "Bổ sung trường wordBank có cấu trúc cho đề Speaking, parser tương thích ngược cho bài cũ, card chip highlight chuẩn DESIGN.md, và lọc ẩn Answer key phía học viên."
status: completed
priority: P2
effort: "1.5d"
issue: 1140
branch: vinh19410/plan-homework-speaking-word-bank-chunks-g-i-c-c
tags: [speaking, ui, ux, assignments, mcp, db]
blockedBy: []
blocks: []
created: 2026-12-04
---

# Homework Speaking: Word Bank (Chunks gợi ý) có cấu trúc, highlight & ẩn Answer key phía học viên

## Overview

Phản hồi Notion `LMS-FB-9` ("Homework Speaking: Chunks gợi ý (Word Bank) sắp xếp lộn xộn, thiếu màu highlight") và ảnh chụp *Lesson 1 Homework 5.1 – Record your answers (Friends & Introductions)* chỉ ra hai vấn đề:

1. Khối `Chunks gợi ý (Word Bank Lesson 1)` đang nằm dạng text thô nối dấu `·` trong `note`/`intro` và render thành một đoạn văn xuôi liền mạch qua `QuizPaper.tsx` (lines 928–937), không có khung Word Bank hay chip highlight phân tách phần cụm chính và phần chỗ điền (`…`, `sb`, `+ city/country`).
2. Dòng `Answer key: Students' own answers. Giáo viên nhận xét bằng văn bản trên bản ghi âm.` đang hiển thị cùng khối đề phía học viên vì `apps/server/src/lib/mcp/server.ts` (line 268) mô tả `note` là `"Teacher-only note."`, nhưng `apps/server/src/routes/student.ts` (line 2650) và `QuizPaper` lại render `note` của Speaking như `"Hướng dẫn thêm"` cho học viên.

## Locked Scope & Non-Goals

- **Lưu trữ & tương thích ngược:** Thêm cột `word_bank` (`wordBank: string[]`, tối đa `ASSIGNMENT_WORD_BANK_MAX = 40` mục, Speaking-only) trên `assignment_prompt` + UI soạn/preview + MCP tools; **kèm** parser thuần `parseSpeakingGuidance` tự trích xuất `Chunks gợi ý (...)` / `Word Bank (...)` từ `intro`/`note` ở các bài cũ đã giao hoặc bị `PROMPT_CONTENT_LOCKED` (như *Lesson 1 Homework 5.1*) mà không đụng DB cũ.
- **Ranh giới `note` & ẩn `Answer key`:** Giữ `note` hiển thị phần hướng dẫn học viên trên Speaking (bảo toàn test hiện có ở `student-quiz-media.test.ts`), đồng thời lọc ẩn dòng/đoạn bắt đầu bằng `Answer key:`, `Đáp án:`, `Đáp án gợi ý:`, `Hướng dẫn chấm:`, `Teacher note:`, `Teacher's note:` ở cả server (`student.ts`, `student-practice.ts`) lẫn client parser (`QuizPaper`, `PromptStudentPaper`, `StudentPreviewPaper`), và sửa mô tả `note` trong MCP schema.
- **Thiết kế thị giác (`SpeakingWordBankCard`):** Card riêng dùng token sẵn trong `packages/ui/src/styles/globals.css` (`--warn-soft`, `--reading-highlight`, `--reading-highlight-border`, đạt WCAG AA ≥ 4.5:1 và WCAG 1.4.11 ≥ 3.0:1 ở Light/Dark); mỗi chunk là một chip bọc dòng gọn trên mobile `375px` với cụm chính đậm (`font-semibold text-foreground`) và phần chỗ điền nhạt nghiêng (`font-normal italic text-muted-foreground dark:text-foreground/80`, không nhầm từ tự nhiên như `someone`). Header subtitle và bộ đếm trên `bg-warn-soft` cũng dùng `text-muted-foreground dark:text-foreground/80` để đảm bảo tương phản AA Dark mode.
- **Explicit Non-Goals:** Không sửa nội dung `SpeakingGuideCard` (thuộc `LMS-FB-11`); không sửa in đậm Grammar Guide (thuộc `LMS-FB-10`); không thêm toggle tick chunk phía học viên; không đổi giới hạn `ASSIGNMENT_OPTION_BANK_MAX = 8` của `optionBank`; không backfill sửa dữ liệu `assignment_prompt` cũ trên production.

## Extension Trace

Biên giới `wordBank` + `parseSpeakingGuidance` áp dụng đồng nhất cho cả Speaking `part1`, `part2` và `part3`. Nếu về sau mở rộng sang `writing` (ví dụ *Useful expressions / Vocabulary bank*), chỉ cần nới điều kiện `skill === "speaking"` trong contract/composer sang tập `["speaking", "writing"]` và tái dùng nguyên `SpeakingWordBankCard` cùng `SpeakingWordBankEditor` mà không cần thêm tầng registry hay abstraction suy đoán.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [DB Migration, API Contracts, Speaking Parser & MCP](./phase-01-db-api-and-server-contracts.md) | Done |
| 2 | [SpeakingWordBankCard, QuizPaper & Student/Grading Previews](./phase-02-speaking-word-bank-ui-and-quiz-paper.md) | Done |
| 3 | [Teacher Composer, Draft Stores & Test Builder Plumbing](./phase-03-teacher-composer-and-preview-authoring.md) | Done |
| 4 | [Docs Sync, Local Gates & 3-Viewport Light/Dark Visual QA](./phase-04-docs-verify-and-visual-qa.md) | Done |

## Success Criteria

- [x] Migration `0114_assignment_prompt_word_bank.sql` (kèm `meta/0114_snapshot.json`), schema `assignment_prompt.word_bank`, Zod contracts (`ASSIGNMENT_WORD_BANK_MAX = 40`, `.optional()` trên `assignmentPromptBaseSchema`), server routes (`snapshot.ts`, `assignment-service.ts`, `student.ts` cả `/quiz` và `/attempts/:attemptId/detail`, `student-practice.ts`, `grading.ts`) và MCP (`catalog.ts`, `server.ts`) hoàn tất và pass test.
- [x] Parser thuần `parseSpeakingGuidance` + `tokenizeSpeakingChunk` + `stripSpeakingAnswerKeyLines` tách sạch 12 chunks của *Lesson 1 Homework 5.1*, ẩn dòng/khối `Answer key:` khỏi học viên trên mọi runtime (kể cả Workerd không có `DOMParser`), giữ nguyên HTML formatting hợp lệ (`<strong>A → R → E</strong>`), và không tô nhầm `"someone"` thành placeholder.
- [x] `SpeakingWordBankCard` hiển thị chip highlight dùng token full-strength `globals.css`, tương phản AA/1.4.11 ở Light/Dark, render nhất quán trên `QuizPaper`, `PromptStudentPaper`, `StudentPreviewPaper`, `AssignClassPromptModal`, `TestPreviewPaper` và `SubmissionView`.
- [x] Teacher Composer (`PromptComposer` + `SpeakingWordBankEditor`), draft/preview stores, duplicate helper và Full Test builder đồng bộ đầy đủ `wordBank` kèm edit diff `PROMPT_CONTENT_LOCKED`.
- [x] `pnpm exec biome check .`, `pnpm check-types` và toàn bộ Vitest packages (`@teacher-os/api`, `@teacher-os/ui`, `@teacher-os/db`, `server`, `web`, `student`) pass; kiểm tra trực quan 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark kèm screenshot vào `plans/reports/`.

## Validation Log

### Session — 2026-12-04
- **Tier:** Standard (Fact Checker + Contract Verifier + OKLCH WCAG 2.1 contrast math)
- **Key findings resolved into phases:**
  1. `teacherSubmissionDetailSchema` không tồn tại trong `packages/api/src/contracts.ts`; schema thực tế là `teacherSubmissionSchema` (`contracts.ts:3353`) và cần thêm `intro?: string` (chỉ gắn khi legacy Speaking `intro` có chunks) + `wordBank?: string[]` ở cả 2 nhánh `practice` và `assignment` của `grading.ts`.
  2. Zod v4 `.partial()` giữ nguyên `.default([])`, nên `wordBank` trên `assignmentPromptBaseSchema` phải dùng `.optional()` để không phá `AssignmentPromptCreate` callers/tests và không xoá sạch `word_bank` / gây `409 PROMPT_CONTENT_LOCKED` khi PATCH metadata.
  3. `apps/server/src/study-pack-migration.test.ts:283-302` bắt buộc snapshot migration tương ứng sinh qua `db:generate` (renumbered thành `0114` sau khi merge `0113` trên `develop`).
  4. Contrast check OKLCH→sRGB xác nhận border `/45`/`/50` và `bg-warn-soft/50` trượt WCAG 1.4.11/AA; chuyển sang full-strength `bg-warn-soft`, `border-reading-highlight-border`, `bg-reading-highlight`, và `dark:text-foreground/80` cho cả header subtitle/count badge.
  5. `docs/claude-desktop-mcp.md` không có bảng tham số tool; đổi hướng cập nhật sang mục 3–4 (ví dụ Speaking prompt + lưu ý `note`/`Answer key`).

## Red Team Review

### Session — 2026-12-04
- **Reviewers:** Security Adversary, Failure Mode Analyst, Assumption Destroyer + `kongming` advisory gate (**CONDITIONAL GO**).
- **Disposition:** Tất cả 10 findings đã phân xử + 6 điểm bổ sung từ `kongming` được chấp nhận và đưa vào Phase 1–4 (bảo vệ `/attempts/:attemptId/detail`, tách 2-phase bounded parser tương thích Workerd, trần 40/200 ở parser + server read path, nối đủ `assignment-tests.ts`, `assignment-test-draft-store.ts`, `assignment-test-preview-draft.ts`, `tests/preview.tsx`, `assign-class-prompt-modal.tsx`, `cueTopic`/`cuePoints` tại `preview.tsx`, `structuralChangeLosesContent`, `fieldErrors.wordBank`, `catalogOutputSchema`).

### Whole-Plan Consistency Sweep
- **Files reread:** `plan.md`, `phase-01-db-api-and-server-contracts.md`, `phase-02-speaking-word-bank-ui-and-quiz-paper.md`, `phase-03-teacher-composer-and-preview-authoring.md`, `phase-04-docs-verify-and-visual-qa.md`
- **Decision deltas checked:** 16
- **Unresolved contradictions:** 0

<!-- slug: speaking-word-bank-chunks -->
