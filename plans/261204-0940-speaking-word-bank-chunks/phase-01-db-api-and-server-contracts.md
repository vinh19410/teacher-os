---
phase: 1
title: "DB Migration, API Contracts, Speaking Parser & MCP"
status: todo
priority: P1
effort: "4h"
dependencies: []
---

# Phase 1: DB Migration, API Contracts, Speaking Parser & MCP

## Goal

Thêm cột `word_bank` vào `assignment_prompt`, chuẩn hóa contract Zod trong `@teacher-os/api`, xây dựng bộ parser thuần cho Speaking Word Bank và lọc dòng `Answer key:` phía server, đồng thời cập nhật `assignment-service.ts`, `snapshot.ts`, `student.ts`, `student-practice.ts`, `grading.ts` và Remote MCP (`/mcp`).

## Files to Create / Modify

- Create: `packages/db/src/migrations/0113_assignment_prompt_word_bank.sql`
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
- Modify: `apps/server/src/routes/student-quiz-media.test.ts`
- Modify: `apps/server/src/routes/student-practice.test.ts`
- Modify: `apps/server/src/routes/mcp.test.ts`

## Tasks & Steps

### Task 1.1 — Drizzle schema & SQL migration cho `assignment_prompt.word_bank`
- **Target:** `packages/db/src/schema/assignment-prompt.ts`, `packages/db/src/migrations/0113_assignment_prompt_word_bank.sql`, `packages/db/src/migrations/meta/_journal.json`.
- **Steps:**
  1. Thêm `wordBank: text("word_bank").notNull().default("[]")` ngay sau `optionBank` trong `assignmentPrompt` (`packages/db/src/schema/assignment-prompt.ts`).
  2. Tạo migration `0113_assignment_prompt_word_bank.sql` với `ALTER TABLE \`assignment_prompt\` ADD \`word_bank\` text DEFAULT '[]' NOT NULL;` và cập nhật `meta/_journal.json` (`idx: 113`, dùng `pnpm --filter @teacher-os/db db:generate` hoặc cập nhật khớp cấu trúc drizzle-kit).
- **Acceptance criteria:** Migration áp được lên SQLite/D1 sạch không lỗi; cột `word_bank` mặc định `'[]'`.

### Task 1.2 — Parser thuần Speaking Word Bank, Answer key filter & Chunk tokenizer
- **Target:** `packages/api/src/lib/speaking-word-bank.ts`, `packages/api/src/lib/speaking-word-bank.test.ts`.
- **Steps:**
  1. Cài đặt `parseSpeakingGuidance({ intro, note, wordBank, hideTeacherAnswerKey = true })`:
     - Nếu `wordBank?.length > 0`, dùng trực tiếp mảng này (`source: "structured"`, `title: "Chunks gợi ý"`, `subtitle: "Word Bank"`).
     - Ngược lại, duyệt từng dòng/đoạn HTML (`<p>`, `<div>`, `<br>`) trong `intro` và `note`: chuyển plain text để kiểm tra header `/^(?:chunks?\s+gợi\s+ý|suggested\s+chunks?|word\s+bank|cụm\s+từ\s+gợi\s+ý|từ\s+vựng\s+gợi\s+ý)(?:\s*\(([^)]{1,80})\))?\s*:\s*(.+)$/iu`.
     - Chỉ tách khi chuỗi sau `:` có `>= 2` mục phân tách bằng `·`, `•`, `|` hoặc `;` (tránh cắt nhầm câu hướng dẫn thường như `"at least one chunk from the Word Bank"`). Cắt dấu `.` đơn ở cuối mục cuối nhưng giữ `…` / `...`.
     - Khi `hideTeacherAnswerKey` là `true`, loại bỏ khỏi `visibleIntro` / `visibleNote` các dòng/đoạn có plain text khớp `/^(?:answer\s+key|đáp\s+án(?:\s+gợi\s+ý)?|hướng\s+dẫn\s+chấm|teacher(?:'s)?\s+note)\s*:/iu` và lưu vào `hiddenTeacherNotes`, bảo toàn HTML hợp lệ của phần còn lại (`<strong>A → R → E</strong>`, `<strong>one chunk</strong>`).
  2. Cài đặt `stripSpeakingAnswerKeyLines(text: string): string` dùng cho server-side defense-in-depth.
  3. Cài đặt `tokenizeSpeakingChunk(chunk: string): SpeakingChunkToken[]` (`{ text: string; kind: "main" | "placeholder" }`): bắt `…`, `...`, `+\s*[\p{L}\p{N}_-]+(?:\s*\/\s*[\p{L}\p{N}_-]+)*`, `\b(?:sb|sth|s\.b\.|s\.th\.|V-ing|V-ed|V0|V1|V2|V3|N\/V-ing)\b`, `\[[^\]]+\]`, `<[^>]+>`, `_{2,}` thành `"placeholder"`; giữ nguyên từ tự nhiên (`someone`, `myself`, `each other`) là `"main"`.
- **Acceptance criteria:** Unit test phủ đủ plain text, rich HTML `<p>`, dữ liệu *Lesson 1 Homework 5.1* (12 chunks + dòng `Answer key:`), edge case `someone`, dấu `…` cuối chunk, và trường hợp có/không có `hideTeacherAnswerKey`.

### Task 1.3 — Mở rộng `@teacher-os/api` contracts (`wordBank`)
- **Target:** `packages/api/src/contracts.ts`.
- **Steps:**
  1. Export `ASSIGNMENT_WORD_BANK_MAX = 40`.
  2. Thêm `wordBank: z.array(z.string().trim().min(1).max(200)).max(ASSIGNMENT_WORD_BANK_MAX).default([])` vào `assignmentPromptBaseSchema`; trong `assignmentPromptCreateSchema.superRefine`, từ chối khi `value.wordBank.length > 0 && value.skill !== "speaking"`.
  3. Thêm `wordBank?: string[]` vào `KernelAssignmentPromptRow`.
  4. Thêm `wordBank: z.array(z.string()).optional()` vào `studentQuizDetailSchema` (`.strict()`) và `teacherSubmissionDetailSchema.shape.prompt` (`.strict()`).
- **Acceptance criteria:** Các schema `.strict()` cũ vẫn parse thành công khi không có `wordBank`; đề ngoài Speaking gửi `wordBank` bị reject `400`.

### Task 1.4 — Cập nhật Server Snapshot, Assignment Service, Student/Grading Routes & MCP
- **Target:** `apps/server/src/routes/snapshot.ts`, `apps/server/src/lib/assignments/assignment-service.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/routes/student-practice.ts`, `apps/server/src/routes/grading.ts`, `apps/server/src/lib/mcp/catalog.ts`, `apps/server/src/lib/mcp/server.ts`.
- **Steps:**
  1. `snapshot.ts`: thêm `parseWordBank(raw, id)` (fallback `[]`) và trả `wordBank` trong `assignmentPrompts`.
  2. `assignment-service.ts`: đọc/ghi `wordBank` ở `mapPromptRow`, `createAssignmentPrompt`, `updateAssignmentPrompt` (kiểm tra `row.skill === "speaking"` khi `data.wordBank?.length`, đưa vào `contentChanged` cho khóa `PROMPT_CONTENT_LOCKED`, ghi `JSON.stringify(data.wordBank)`).
  3. `student.ts` & `student-practice.ts`: với `skill === "speaking"`, chạy `stripSpeakingAnswerKeyLines` trên `intro` và `note` trước khi trả `StudentQuizDetail` (vẫn giữ hướng dẫn thường như `"Nói tự nhiên, không đọc giấy."`); chỉ gắn `wordBank` khi `wordBank.length > 0` để an toàn qua cửa sổ rolling deploy `server` → `lms`.
  4. `grading.ts`: select `assignmentPrompt.wordBank` và đính `...(wordBank.length > 0 ? { wordBank } : {})` trong `TeacherSubmission.prompt`.
  5. `mcp/catalog.ts` & `mcp/server.ts`: thêm `wordBankMaxItems: ASSIGNMENT_WORD_BANK_MAX`, thêm `wordBank` vào `create_assignment_prompt`, `update_assignment_prompt` (kể cả `readyCheck`), `get_assignment_prompt`; sửa description của `note` từ `"Teacher-only note."` thành mô tả chính xác (Speaking hiển thị cho học viên như hướng dẫn thêm, dòng `Answer key:`/`Đáp án:` bị lọc ẩn phía học viên, còn chunks gợi ý đặt vào `wordBank`).
  6. Bổ sung unit/integration tests cho `assignment-service.test.ts`, `student-quiz-media.test.ts`, `student-practice.test.ts`, `mcp.test.ts`.
- **Acceptance criteria:** Toàn bộ API, service, student route filter và MCP tool tests pass không nới lỏng assertion cũ.

## Verification

- `pnpm --filter @teacher-os/api test`
- `pnpm --filter @teacher-os/db test`
- `pnpm --filter server exec vitest run src/lib/assignments/assignment-service.test.ts src/routes/student-quiz-media.test.ts src/routes/student-practice.test.ts src/routes/mcp.test.ts`
- `pnpm check-types`

## Risks & Mitigations

- **Rolling deploy `.strict()` schema:** `studentQuizDetailSchema` và `teacherSubmissionDetailSchema` đều `.strict()`. Chỉ gửi key `wordBank` từ server khi mảng khác rỗng giúp bundle frontend cũ không lỗi nếu chưa cập nhật kịp đối với đề thông thường, đồng thời `deploy.yml` deploy `server` trước `lms`.
- **False positive khi tách legacy text:** Nếu câu hướng dẫn bình thường chứa `;` hoặc chỉ 1 cụm, yêu cầu `>= 2` phần tử sau header `Chunks gợi ý` / `Word Bank` sẽ bỏ qua an toàn.
