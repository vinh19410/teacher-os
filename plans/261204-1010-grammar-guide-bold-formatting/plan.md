---
title: "Format 8 Plain-Text Grammar Guides in foun-gt1-discipline with Rich HTML + Migration 0113"
description: "Chuyển 8 bài Grammar Guide dạng plain text còn sót (b13, b16, b19, b23, b47, b50, b53, b54) trong khóa IELTS Foundation Foun/GT1 sang semantic rich HTML có in đậm tiêu đề/công thức chính, kèm migration 0113 idempotent và an toàn chỉnh sửa giáo viên."
status: completed
priority: P2
effort: "4h"
branch: vinh19410/homework-grammar-guide-missing
mode: beta
route: bugfix
tags: [study-pack, grammar, rich-text, db-migration, ui]
blockedBy: []
blocks: []
created: 2026-12-04
---

# Format 8 Plain-Text Grammar Guides in `foun-gt1-discipline` with Rich HTML + Migration `0113`

## Overview

Phản hồi Notion (`42c4f8a418ed81f0a6b1c020c48081d4` — Google Docs 04/12 Phần Homework, Dòng 7 ý 2/3: *"Nên chỉnh lại phần nào chính thì nên in đậm"*) kèm ảnh chụp màn hình bài `sysex-foun-gt1-b13` (*Buổi 13 — Present Simple: Verb 'To Be'*) cho thấy khối `Grammar Guide — Present Simple of 'to be'` hiển thị toàn bộ chữ cùng một độ đậm, thiếu nhấn mạnh tiêu đề và công thức chính.

Kiểm tra toàn bộ seed data xác nhận:
- Trong 16 bài `skill: "grammar"` của `packages/db/seed-data/study-packs/foun-gt1-discipline.json`, 8 bài (`b25, b28, b30, b33, b36, b38, b41, b44`) đã dùng semantic rich HTML (`<h3>`, `<ul>`/`<ol>`, `<li>`, `<strong>`, `<code>`, `<em>`), còn 8 bài (`b13, b16, b19, b23` và `b47, b50, b53, b54`) vẫn lưu plain text không thẻ HTML nên `RichTextBody` rơi về nhánh `<div class="whitespace-pre-line">`.
- `packages/db/seed-data/study-packs/first-step-gt2.json` chỉ có 48 bài Reading + 25 bài Listening, không có bài Grammar/Vocabulary.

## Advisor Scope Lock (`kongming` Checkpoint #1 — GO)

- **Locked Scope:**
  1. Chuẩn hóa `passage` của đủ 8 bài Grammar plain text (`sysex-foun-gt1-b13, b16, b19, b23, b47, b50, b53, b54`) trong `packages/db/seed-data/study-packs/foun-gt1-discipline.json` sang semantic rich HTML (`<h3>`, `<ul>`/`<ol>`, `<li>`, `<strong>`, `<code>`, `<em>`, **không** lồng `<strong>` với `<code>` để giữ tương thích Tiptap `excludes: "_"`).
  2. Tạo Drizzle migration `0113_format_foun_gt1_grammar_guides.sql` (+ `meta/0113_snapshot.json` nối `prevId` từ `0112`, + `meta/_journal.json`) idempotent, guard chặt chẽ kiểu exact-match (`REPLACE(passage, CHAR(13), '') = ...`), cập nhật cả `study_pack_exercise` (có `updated_at`) lẫn `assignment_prompt` chưa chỉnh sửa (cả active `library_exercise:<id>` và retired `library_exercise:<id>@superseded:...` dùng `SUBSTR`, không có `updated_at`).
  3. Giữ CSS `RICH_TEXT_CONTENT_CLASSES` nguyên trạng ban đầu; chỉ bổ sung `[&_h3]:mb-1.5 [&_strong]:font-bold` kèm `pnpm design:compare` nếu ảnh chụp thực tế 3 viewport (Light/Dark) cho thấy `<h3>` dính sát danh sách.
- **Explicit Non-Goals:**
  - Không thêm Grammar callout card/wrapper riêng trong `QuizPaper` hoặc các preview paper.
  - Không viết runtime plain-text Grammar Guide regex/heuristic parser trong `RichTextBody`.
  - Không chạm 8 bài Grammar đã là HTML (`b25..b44`), bài Reading/Listening hay `first-step-gt2.json`.
  - Không sửa `quiz_attempt` snapshots, `assignment_prompt` đã bị giáo viên chỉnh sửa, hay prompt `library_ref IS NULL`.
  - Không đổi nhãn `"Nội dung bài đọc"` của `StudyPackItemViewer`.
  - Không chạy full E2E ở local (`AGENTS.md`).

## Plan & Red-Team Validation Receipt

- Đã xác minh đường đi dữ liệu end-to-end (`foun-gt1-discipline.json` → `seed-study-packs.ts` → `study_pack_exercise` → `study-pack-clone.ts` → `assignment_prompt` → `student.ts` → `QuizPaper`/`RichTextBody`) và ranh giới render 5 bề mặt (`QuizPaper`, `PromptStudentPaper`, `StudentPreviewPaper`, `AssignClassPromptModal`, `StudyPackItemViewer`).
- Đã kiểm tra gate kỹ thuật trước khi thực thi: không có `0113_*` xung đột trên `origin/develop`, schema `assignment_prompt` không có cột `updated_at`, SQLite `LIKE` wildcard `_` được thay bằng `=` + `SUBSTR`, chuỗi `prevId` nối liền từ `0112_snapshot.json` (`60cc93f9-7313-4ea3-adb2-ad35a1ff89e2`), Tiptap `Code` extension `excludes: "_"` được chặn bởi test cấm lồng `<strong>` + `<code>`, và test migration bắt buộc kiểm parity `===` với JSON + `verifyStudyPackContentParity()`.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [TDD Tests, Seed JSON HTML Update & Migration 0113](./phase-01-seed-and-migration.md) | Completed |
| 2 | [Local Gates, 3-Viewport Visual QA, Review & Beta Ship](./phase-02-visual-qa-review-and-ship.md) | Completed |

## Acceptance Criteria

- [x] 16/16 bài `skill: "grammar"` trong `packages/db/seed-data/study-packs/foun-gt1-discipline.json` là semantic HTML hợp lệ (`<h3>`, `<strong>`, `<ul>`/`<ol>`, `<li>`), `isHtmlRichText(p) === true`, `sanitizeRichText(p) === p`, 8 bài mới format không lồng `<strong>` với `<code>` (giữ nguyên legacy `b44`), pass `libraryExerciseCreateSchema`.
- [x] Migration `0113_format_foun_gt1_grammar_guides.sql` nâng cấp 8/8 dòng `study_pack_exercise` và `assignment_prompt` (active + `@superseded:`) khớp byte-for-byte với `foun-gt1-discipline.json` (`verifyStudyPackContentParity() === true`), idempotent, bảo toàn dòng giáo viên đã sửa/custom/khác skill, chạy sạch qua Drizzle `migrate()`, `client.executeMultiple(rawMigrationSql)`, và `flat-migrations.test.ts`.
- [x] `pnpm check`, `pnpm check-types`, `@teacher-os/api`, `@teacher-os/db`, `@teacher-os/ui`, `server` migration/clone tests pass 100%.
- [x] Visual QA 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark xác nhận `b13` và `b47` hiển thị tiêu đề và công thức in đậm rõ ràng, không tràn ngang ở `375×812`, đính kèm POT trên GitHub issue và sẵn sàng merge vào `develop` (beta).

<!-- slug: grammar-guide-bold-formatting -->
