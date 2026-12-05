---
phase: 1
title: "DB Migration, API Contracts, Speaking Parser & MCP"
status: done
priority: P1
effort: "4h"
dependencies: []
---

# Phase 1: DB Migration, API Contracts, Speaking Parser & MCP

## Goal

Thêm cột `word_bank` vào `assignment_prompt`, chuẩn hóa contract Zod trong `@teacher-os/api`, xây dựng bộ parser thuần cho Speaking Word Bank và lọc dòng `Answer key:` phía server, đồng thời cập nhật `assignment-service.ts`, `snapshot.ts`, `student.ts`, `student-practice.ts`, `grading.ts` và Remote MCP (`/mcp`).

## Files to Create / Modify

- Create: `packages/db/src/migrations/0114_assignment_prompt_word_bank.sql`
- Create: `packages/db/src/migrations/meta/0114_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Modify: `packages/db/src/schema/assignment-prompt.ts`
- Create: `packages/api/src/lib/speaking-word-bank.ts`
- Create: `packages/api/src/lib/speaking-word-bank.test.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `apps/server/src/routes/snapshot.ts`
- Modify: `apps/server/src/lib/assignments/assignment-service.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/student-practice.ts`
- Modify: `apps/server/src/routes/grading.ts`
- Modify: `apps/server/src/lib/mcp/catalog.ts`
- Modify: `apps/server/src/lib/mcp/server.ts`
- Modify: `apps/server/src/lib/assignments/assignment-service.test.ts`
- Modify: `apps/server/src/routes/assignments/prompt-content-lock.test.ts`
- Modify: `apps/server/src/routes/student-quiz-media.test.ts`
- Modify: `apps/server/src/routes/student-practice.test.ts`
- Modify: `apps/server/src/routes/grading.test.ts`
- Modify: `apps/server/src/routes/mcp.test.ts`

## Tasks & Steps

### Task 1.1 — Drizzle schema & SQL migration cho `assignment_prompt.word_bank`
- **Target:** `packages/db/src/schema/assignment-prompt.ts`, `packages/db/src/migrations/0114_assignment_prompt_word_bank.sql`, `packages/db/src/migrations/meta/0114_snapshot.json`, `packages/db/src/migrations/meta/_journal.json`.
- **Steps:**
  1. Thêm `wordBank: text("word_bank").notNull().default("[]")` ngay sau `optionBank` trong `assignmentPrompt` (`packages/db/src/schema/assignment-prompt.ts`).
  2. Sinh migration bằng `pnpm --filter @teacher-os/db db:generate -- --name assignment_prompt_word_bank` để tạo đủ SQL, `meta/0114_snapshot.json` (`prevId` nối tiếp `0113_snapshot.json`) và `meta/_journal.json` (`idx: 114`).
- **Acceptance criteria:** Migration áp được lên SQLite/D1 sạch không lỗi; cột `word_bank` mặc định `'[]'`; `study-pack-migration.test.ts` pass.

### Task 1.2 — Parser thuần Speaking Word Bank, Answer key filter & Chunk tokenizer
- **Target:** `packages/api/src/lib/speaking-word-bank.ts`, `packages/api/src/lib/speaking-word-bank.test.ts`.
- **Steps:**
  1. Cài đặt `parseSpeakingGuidance({ intro, note, wordBank, hideTeacherAnswerKey = true })` tương thích Workerd (không dùng `DOMParser`), tách 2 pha độc lập:
     - **Pha 1 (Answer key filter — luôn chạy khi `hideTeacherAnswerKey === true`, bất kể `wordBank` có rỗng hay không):** tách HTML 2 tầng (block `p, div, h1-h6, ul, ol, li, blockquote, pre, hr, table` → `<br>` giữ cân bằng thẻ inline) và plain text; chỉ decode HTML entity (`&middot;`, `&bull;`, `&hellip;`, `&rsquo;`, `&lsquo;`, `&apos;`, numeric) trên bản plain text (không decode ngược vào HTML trả về); bỏ dòng/block khớp `Answer key:`, `Đáp án:`, `Đáp án gợi ý:`, `Hướng dẫn chấm:`, `Teacher['’]s note:` với bounded termination (inline chỉ bỏ đúng block/dòng đó; standalone header bỏ đến section mới `h1-h6`, `<hr>`, Word Bank header, hoặc instruction header). Nếu không có gì bị lọc thì giữ nguyên chuỗi gốc byte-for-byte.
     - **Pha 2 (Word Bank):** hỗ trợ cả inline lẫn 2-block (`Header:` theo sau bởi `<p>` hoặc `<ul>`/`<ol>`) khi tách ra được `>= 2` mục (`·`, `•`, `|`, `;`, `<li>`), cắt `.` đơn cuối nhưng giữ `…`/`...`, giới hạn tối đa `40` mục × `200` ký tự. Khi `wordBank?.length > 0`, dùng `wordBank` cấu trúc (`source: "structured"`, `title: "Chunks gợi ý"`, `subtitle: "Word Bank"`) đồng thời ẩn khối legacy Word Bank hợp lệ (`>= 2` mục) trong `visibleIntro`/`visibleNote` để chống trùng.
  2. Cài đặt `stripSpeakingAnswerKeyLines(text: string): string` dùng chung logic Pha 1 cho server-side defense-in-depth.
  3. Cài đặt `tokenizeSpeakingChunk(chunk: string): SpeakingChunkToken[]` (`{ text: string; kind: "main" | "placeholder" }`): bắt `…`, `...`, `\+\s*[\p{L}\p{N}_-]+...`, `(?<![\p{L}\p{N}])(?:s\.b\.|s\.th\.)(?![\p{L}\p{N}])`, `(?<![\p{L}\p{N}_-])(?:sb|sth|V-ing|V-ed|V0|V1|V2|V3|N\/V-ing)(?![\p{L}\p{N}_-])`, `\[[^\]]+\]`, `<[^<>\s][^<>]*>`, `_{2,}` thành `"placeholder"`; giữ `someone`, `myself`, `each other` là `"main"`.
  4. Cài đặt `splitWordBankInput(raw: string): string[]` cho editor paste.
- **Acceptance criteria:** Unit test phủ đủ 14+ cases (fixture *Lesson 1 Homework 5.1*, no-op byte-for-byte, structured + `Answer key:`, structured + legacy, inline vs standalone `Answer key:`, curly apostrophe + entities, cân bằng thẻ qua `<br>`, 2-block Word Bank, cap 40/200, tokenizer `s.b.`/`s.th.`/`someone`/`<city>`).

### Task 1.3 — Mở rộng `@teacher-os/api` contracts (`wordBank` & `TeacherSubmission`)
- **Target:** `packages/api/src/contracts.ts`.
- **Steps:**
  1. Re-export `ASSIGNMENT_WORD_BANK_MAX = 40` (và `ASSIGNMENT_WORD_BANK_ITEM_MAX = 200`).
  2. Thêm `wordBank: z.array(z.string().trim().min(1).max(ASSIGNMENT_WORD_BANK_ITEM_MAX)).max(ASSIGNMENT_WORD_BANK_MAX).optional()` vào `assignmentPromptBaseSchema` (KHÔNG dùng `.default([])` để PATCH không bị bơm `[]`); trong `assignmentPromptCreateSchema.superRefine`, từ chối khi `(value.wordBank?.length ?? 0) > 0 && value.skill !== "speaking"`.
  3. Thêm `wordBank?: string[]` vào `KernelAssignmentPromptRow`.
  4. Thêm `wordBank: z.array(z.string()).optional()` vào `studentQuizDetailSchema` (`.strict()`).
  5. Thêm `intro: z.string().optional()` và `wordBank: z.array(z.string()).optional()` vào `teacherSubmissionSchema.shape.prompt` (`.strict()`).
- **Acceptance criteria:** `assignmentPromptUpdateSchema.parse({ title: "x" }).wordBank === undefined`; các schema `.strict()` cũ vẫn parse thành công khi thiếu `wordBank`/`intro`; đề ngoài Speaking gửi `wordBank` bị reject `400`.

### Task 1.4 — Cập nhật Server Snapshot, Assignment Service, Student/Practice/Grading Routes & MCP
- **Target:** `apps/server/src/routes/snapshot.ts`, `apps/server/src/lib/assignments/assignment-service.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/routes/student-practice.ts`, `apps/server/src/routes/grading.ts`, `apps/server/src/lib/mcp/catalog.ts`, `apps/server/src/lib/mcp/server.ts`.
- **Steps:**
  1. `snapshot.ts`: export `parseWordBank(raw, id)` (lọc string, trim, cắt 200 ký tự, cap 40 mục, fallback `[]`) và trả `wordBank` trong `assignmentPrompts`.
  2. `assignment-service.ts`: đọc/ghi `wordBank` ở `mapPromptRow`, `createAssignmentPrompt` (`JSON.stringify(data.wordBank ?? [])` khi Speaking else `"[]"`), `updateAssignmentPrompt` (kiểm tra `(data.wordBank?.length ?? 0) > 0 && row.skill !== "speaking"` trước `contentChanged`, đưa vào `contentChanged` cho khóa `PROMPT_CONTENT_LOCKED`, ghi `JSON.stringify(data.wordBank)`).
  3. `student.ts` & `student-practice.ts`: với `skill === "speaking"`, chạy `stripSpeakingAnswerKeyLines` trên `intro` và `note` trong `GET /assignments/:assignmentId/quiz`, `GET /practice/:testId/quiz`, **và `GET /attempts/:attemptId/detail`**; chỉ gắn `wordBank` vào `StudentQuizDetail` khi `wordBank.length > 0`.
  4. `grading.ts`: select `assignmentPrompt.intro` và `assignmentPrompt.wordBank` ở **cả 2 nhánh** `practice` và `assignment` của `loadGradableAttempt`; trong `toSubmission`, đính `...(wordBank.length > 0 ? { wordBank } : {})` và đính `intro` chỉ khi Speaking có legacy chunks trong `intro` khi `wordBank` rỗng.
  5. `mcp/catalog.ts` & `mcp/server.ts`: thêm `wordBankMaxItems: ASSIGNMENT_WORD_BANK_MAX`, thêm `"wordBank"` vào `rules.plainTextFields`, cập nhật `catalogOutputSchema` & `formatPromptServiceError`, thêm `wordBank` vào `create_assignment_prompt`, `update_assignment_prompt` (kể cả `readyCheck`), `get_assignment_prompt`; sửa description của `note` trên cả create và update schema.
  6. Bổ sung tests cho `assignment-service.test.ts`, `prompt-content-lock.test.ts`, `student-quiz-media.test.ts`, `student-practice.test.ts`, `grading.test.ts`, `mcp.test.ts`.
- **Acceptance criteria:** Toàn bộ API, service, migration, content-lock, student/grading route filter và MCP tool tests pass không nới lỏng assertion cũ.

## Verification

- `pnpm --filter @teacher-os/api test`
- `pnpm --filter @teacher-os/db test`
- `pnpm --filter server exec vitest run src/study-pack-migration.test.ts src/lib/assignments/assignment-service.test.ts src/routes/assignments/prompt-content-lock.test.ts src/routes/student-quiz-media.test.ts src/routes/student-practice.test.ts src/routes/grading.test.ts src/routes/mcp.test.ts`
- `pnpm check-types`

## Risks & Mitigations

- **Rolling deploy `.strict()` schema:** `studentQuizDetailSchema` và `teacherSubmissionSchema` đều `.strict()`, trong khi `alchemy.run.ts` deploy `server` trước `lms`. Chỉ gửi `wordBank` khi khác rỗng (và chỉ gửi `intro` trên `TeacherSubmission.prompt` khi là legacy Speaking có chunks trong `intro`) giúp giữ nguyên payload của mọi đề cũ và thu hẹp cửa sổ skew chỉ còn đề Speaking mới có `wordBank` trong ~2 phút chuyển bản.
- **False positive khi tách legacy text:** Yêu cầu `>= 2` phần tử sau header Word Bank và bounded termination cho `Answer key:` đảm bảo không cắt nhầm câu hướng dẫn học viên.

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
