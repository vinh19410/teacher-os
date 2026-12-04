---
title: "Homework Speaking: Word Bank (Chunks gợi ý) có cấu trúc, highlight & ẩn Answer key phía học viên"
description: "Bổ sung trường wordBank có cấu trúc cho đề Speaking, parser tương thích ngược cho bài cũ, card chip highlight chuẩn DESIGN.md, và lọc ẩn Answer key phía học viên."
status: pending
priority: P2
effort: "1.5d"
issue: 1140
branch: develop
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
- **Thiết kế thị giác (`SpeakingWordBankCard`):** Card riêng dùng token sẵn trong `packages/ui/src/styles/globals.css` (`--warn-soft`, `--reading-highlight`, `--reading-highlight-border`, đạt WCAG AA ≥ 4.5:1 ở Light/Dark); mỗi chunk là một chip độc lập (`flex-wrap`, không tràn ngang 375px) nhấn đậm cụm chính (`font-semibold text-foreground`) và làm nhạt nghiêng phần chỗ điền (`font-normal italic text-muted-foreground dark:text-foreground/80`, không nhầm từ tự nhiên như `someone`).
- **Explicit Non-Goals:** Không sửa nội dung `SpeakingGuideCard` (thuộc `LMS-FB-11`); không sửa in đậm Grammar Guide (thuộc `LMS-FB-10`); không thêm toggle tick chunk phía học viên; không đổi giới hạn `ASSIGNMENT_OPTION_BANK_MAX = 8` của `optionBank`; không backfill sửa dữ liệu `assignment_prompt` cũ trên production.

## Extension Trace

Biên giới `wordBank` + `parseSpeakingGuidance` áp dụng đồng nhất cho cả Speaking `part1`, `part2` và `part3`. Nếu về sau mở rộng sang `writing` (ví dụ *Useful expressions / Vocabulary bank*), chỉ cần nới điều kiện `skill === "speaking"` trong contract/composer sang tập `["speaking", "writing"]` và tái dùng nguyên `SpeakingWordBankCard` cùng `SpeakingWordBankEditor` mà không cần thêm tầng registry hay abstraction suy đoán.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [DB Migration, API Contracts, Speaking Parser & MCP](./phase-01-db-api-and-server-contracts.md) | Pending |
| 2 | [SpeakingWordBankCard, QuizPaper & Student/Grading Previews](./phase-02-speaking-word-bank-ui-and-quiz-paper.md) | Pending |
| 3 | [Teacher Composer, Draft Stores & Test Builder Plumbing](./phase-03-teacher-composer-and-preview-authoring.md) | Pending |
| 4 | [Docs Sync, Local Gates & 3-Viewport Light/Dark Visual QA](./phase-04-docs-verify-and-visual-qa.md) | Pending |

## Success Criteria

- [ ] Migration `0113_assignment_prompt_word_bank.sql`, schema `assignment_prompt.word_bank`, Zod contracts (`ASSIGNMENT_WORD_BANK_MAX = 40`), server routes (`snapshot.ts`, `assignment-service.ts`, `student.ts`, `student-practice.ts`, `grading.ts`) và MCP (`catalog.ts`, `server.ts`) hoàn tất và pass test.
- [ ] Parser thuần `parseSpeakingGuidance` + `tokenizeSpeakingChunk` + `stripSpeakingAnswerKeyLines` tách sạch 12 chunks của *Lesson 1 Homework 5.1*, ẩn dòng `Answer key:` khỏi học viên, giữ nguyên HTML formatting hợp lệ (`<strong>A → R → E</strong>`), và không tô nhầm `"someone"` thành placeholder.
- [ ] `SpeakingWordBankCard` hiển thị chip highlight dùng token `globals.css`, tương phản AA ở Light/Dark, render nhất quán trên `QuizPaper`, `PromptStudentPaper`, `StudentPreviewPaper` và `SubmissionView`.
- [ ] Teacher Composer (`PromptComposer` + `SpeakingWordBankEditor`), draft/preview stores, duplicate helper và Full Test builder đồng bộ đầy đủ `wordBank` kèm edit diff `PROMPT_CONTENT_LOCKED`.
- [ ] `pnpm exec biome check .`, `pnpm check-types` và toàn bộ Vitest packages (`@teacher-os/api`, `@teacher-os/ui`, `@teacher-os/db`, `server`, `web`, `student`) pass; kiểm tra trực quan 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark kèm screenshot vào `plans/reports/`.

<!-- slug: speaking-word-bank-chunks -->
