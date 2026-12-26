---
phase: 1
title: "TDD Tests, Seed JSON HTML Update & Migration 0113"
status: todo
priority: P1
effort: "2.5h"
dependencies: []
---

# Phase 1: TDD Tests, Seed JSON HTML Update & Migration 0113

## Goal

Viết test TDD (Red → Green) và hoàn thiện việc chuyển đổi 8 bài Grammar plain text (`sysex-foun-gt1-b13, b16, b19, b23, b47, b50, b53, b54`) sang semantic rich HTML trong `foun-gt1-discipline.json` cùng migration `0113_format_foun_gt1_grammar_guides.sql` đồng bộ 100% cả `study_pack_exercise` lẫn `assignment_prompt` (active và `@superseded:`).

## Files to Create / Modify

- Modify: `packages/api/src/study-pack-seed.contracts.test.ts`
- Modify: `packages/ui/src/components/quiz/quiz-paper.test.tsx`
- Create: `apps/server/src/foun-gt1-grammar-guide-migration.test.ts`
- Modify: `packages/db/seed-data/study-packs/foun-gt1-discipline.json`
- Create: `packages/db/src/migrations/0113_format_foun_gt1_grammar_guides.sql`
- Create: `packages/db/src/migrations/meta/0113_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`

## Tasks & Steps

### Task 1.1 — Viết TDD Red tests cho seed contract, UI render và migration 0113
- **Goal:** Có bộ test thất bại trước khi sửa code/dữ liệu để khóa đúng contract HTML, Tiptap non-nesting, byte-for-byte parity và an toàn migration.
- **Target files and symbols:**
  - `packages/api/src/study-pack-seed.contracts.test.ts` (describe `"study-packs seed contracts (#702, #814)"`)
  - `packages/ui/src/components/quiz/quiz-paper.test.tsx` (describe mới cho `QuizPaper` grammar guides)
  - `apps/server/src/foun-gt1-grammar-guide-migration.test.ts` (test suite mới theo mẫu `reading-shares-title-migration.test.ts` và `listening-bikes-q5-migration.test.ts`)
- **Steps:**
  1. Trong `packages/api/src/study-pack-seed.contracts.test.ts`, thêm test kiểm tra toàn bộ 16 bài `skill === "grammar"` của `foun-gt1-discipline.json`: `passage` chứa `<h3>`, `<strong>`, `<ul>` hoặc `<ol>`, `<li>`, và 8 bài mới format không lồng `<strong>` với `<code>` (miễn trừ `b44` legacy để giữ parity seed).
  2. Trong `packages/ui/src/components/quiz/quiz-paper.test.tsx`, thêm test đọc trực tiếp 8 bài Grammar mục tiêu từ `packages/db/seed-data/study-packs/foun-gt1-discipline.json`: assert `isHtmlRichText(passage) === true`, `sanitizeRichText(passage) === passage`, và render `<QuizPaper>` cho `sysex-foun-gt1-b13` + `sysex-foun-gt1-b47` có `<h3>`, `<strong>`, `<em>`, `<ul>`/`<ol>`, `<li>` trong DOM.
  3. Tạo `apps/server/src/foun-gt1-grammar-guide-migration.test.ts` với đủ 5 nhóm test: nâng cấp 8/8 `study_pack_exercise` (gồm CRLF) + `assignment_prompt` (active & `@superseded:`); byte-for-byte parity (`===` với `foun-gt1-discipline.json` + `verifyStudyPackContentParity() === true`); edit-safety (`library_ref IS NULL`, đã sửa, khác skill, SQLite `_` trap, `quiz_attempt` bất biến); idempotency với sentinel `updated_at = 1000`; Drizzle `_journal.json` / `0113_snapshot.json` `prevId` + `migrate()` + `prepareFlatMigrations`.
- **Success criteria:** Cả 3 file test chạy được và fail đúng kỳ vọng (Red) trước khi cập nhật JSON và migration.
- **Verify:** `pnpm --filter @teacher-os/api test study-pack-seed` và `pnpm --filter @teacher-os/ui test quiz-paper` và `pnpm --filter server test foun-gt1-grammar-guide-migration` exits non-zero với assertion failure (Red phase; passing test lúc này là lỗi).

### Task 1.2 — Cập nhật 8 bài Grammar trong `foun-gt1-discipline.json` và sinh Migration `0113`
- **Goal:** Cập nhật đúng 8 `passage` sang semantic HTML chuẩn và sinh migration `0113_format_foun_gt1_grammar_guides.sql` + metadata Drizzle khớp từng byte.
- **Target files and symbols:**
  - `packages/db/seed-data/study-packs/foun-gt1-discipline.json` (8 bài `sysex-foun-gt1-b13, b16, b19, b23, b47, b50, b53, b54`)
  - `packages/db/src/migrations/0113_format_foun_gt1_grammar_guides.sql`
  - `packages/db/src/migrations/meta/0113_snapshot.json`
  - `packages/db/src/migrations/meta/_journal.json`
- **Steps:**
  1. Cập nhật đúng trường `passage` của 8 bài mục tiêu trong `foun-gt1-discipline.json` theo đúng 8 chuỗi HTML đã khóa trong `plan.md`, giữ nguyên định dạng tab JSON và mọi trường khác.
  2. Dùng script Node tạm sinh `packages/db/src/migrations/0113_format_foun_gt1_grammar_guides.sql` đọc trực tiếp từ 8 chuỗi cũ + 8 chuỗi mới trong JSON: escape `' -> ''`, nối nhiều dòng cũ bằng `CHAR(10)` (`'...' || CHAR(10) || '...'`), guard `REPLACE(\`passage\`, CHAR(13), '')`, tách 16 câu `UPDATE` bằng `--> statement-breakpoint`, chỉ set `updated_at` trên `study_pack_exercise` (không set trên `assignment_prompt`), và dùng `=` + `SUBSTR(\`library_ref\`, 1, <len>)` cho `@superseded:`. Xoá script tạm sau khi sinh xong.
  3. Tạo `meta/0113_snapshot.json` sao chép `meta/0112_snapshot.json` với UUIDv4 mới và `prevId` = `"60cc93f9-7313-4ea3-adb2-ad35a1ff89e2"`.
  4. Thêm entry `idx: 113`, `tag: "0113_format_foun_gt1_grammar_guides"`, `breakpoints: true`, `when > entry112.when` vào `meta/_journal.json`.
- **Success criteria:** Toàn bộ test TDD chuyển từ Red sang Green; `foun-gt1-discipline.json` và SQL `0113` khớp nhau tuyệt đối từng byte.
- **Verify:** `pnpm --filter @teacher-os/api test study-pack-seed && pnpm --filter @teacher-os/db test study-packs && pnpm --filter @teacher-os/ui test quiz-paper && pnpm --filter server test foun-gt1-grammar-guide-migration && pnpm --filter server test study-pack-migration && pnpm --filter server test study-pack-clone` exits 0.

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
