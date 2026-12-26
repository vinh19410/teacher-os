---
title: "Phase 2: MCP Vocab Surface & Integration Tests"
status: completed
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 2: MCP Vocab Surface & Integration Tests

## Goal

Cài đặt đầy đủ 9 MCP vocabulary tools, resource `teacheros://catalog/vocab`, prompt `import_vocab_decks` với TDD trên `apps/server`, cập nhật scope `vocab:write` và phủ toàn diện integration tests + IDOR matrix.

## Files to Create / Modify

- Create: `apps/server/src/lib/mcp/helpers.ts`
- Create: `apps/server/src/lib/mcp/vocab-catalog.ts`
- Create: `apps/server/src/lib/mcp/vocab-tools.ts`
- Create: `apps/server/src/routes/mcp-vocab.test.ts`
- Modify: `apps/server/src/lib/mcp/server.ts`
- Modify: `apps/server/src/routes/mcp.ts`
- Modify: `apps/server/src/routes/mcp.test.ts`

## Tool Contracts (Locked Before TDD)
<!-- Updated: Red-Team #7 -->

| Tool | Annotations (`readOnly/destructive/idempotent`) | Exact `outputSchema` top-level keys |
|---|---|---|
| `get_vocab_catalog` | `true / false / true` | `limits`, `entryTypes`, `fields`, `csv`, `rules` |
| `list_vocab_groups` | `true / false / true` | `groups: [{ id, name, deckCount, createdAt }]`, `total`, `has_more`, `next_offset?`, `vocabBankUrl` |
| `create_vocab_group` | `false / false / true` | `id`, `name`, `created`, `vocabBankUrl` |
| `list_vocab_decks` | `true / false / true` | `decks: [{ id, title, groupId, groupName, lessonNumber, topic, lang, wordCount, sourceLibraryDeckId, createdAt, updatedAt }]`, `total`, `has_more`, `next_offset?`, `vocabBankUrl` |
| `get_vocab_deck` | `true / false / true` | `deck: { id, title, groupId, groupName, lessonNumber, topic, lang, wordCount, sourceLibraryDeckId, createdAt, updatedAt }`, `words: [{ id, word, entryType, ipa, pos, translation, example, sortOrder, hasAudio }]`, `total_words`, `has_more_words`, `next_word_offset?`, `vocabBankUrl` |
| `import_vocab_decks` | `false / false / false` | `group: { id, name, created } \| null`, `importedDecks`, `importedWords`, `decks: [{ id, title, lessonNumber, topic, lang, wordCount }]`, `duplicateTitles`, `vocabBankUrl`, `mediaNotice` |
| `append_vocab_words` | `false / false / false` | `deckId`, `title`, `importedWords`, `totalWords`, `vocabBankUrl` |
| `update_vocab_deck` | `false / false / true` | `id`, `title`, `groupId`, `groupName`, `lessonNumber`, `topic`, `lang`, `vocabBankUrl` |
| `upsert_vocab_word` | `false / false / false` | `id`, `deckId`, `created`, `word`, `entryType`, `ipa`, `pos`, `translation`, `example`, `sortOrder`, `hasAudio`, `vocabBankUrl` |

*(Ghi chú: tất cả tools đều đặt `openWorldHint: false`; `list_vocab_groups`, `list_vocab_decks`, `get_vocab_deck` đều bọc `shrinkPageToLimit` bảo vệ `CHARACTER_LIMIT = 25_000`.)*

## Tasks & Steps

### Task 2.1 — TDD Red: Viết test tích hợp MCP vocab trước khi cài đặt
- **Goal:** Tạo bộ test failing trước (red phase) định nghĩa hợp đồng 19 tools, resource, prompt và toàn bộ kịch bản nghiệp vụ + bảo mật.
- **Target files and symbols:** `apps/server/src/routes/mcp.test.ts` (test danh sách tool, resource, prompt), `apps/server/src/routes/mcp-vocab.test.ts` (suite mới).
- **Steps:**
  1. Trong `apps/server/src/routes/mcp.test.ts`, cập nhật assertion từ 10 tools sang chính xác 19 tools theo alphabet (10 assignment + 9 vocab), khẳng định không có tool nào chứa `"delete"` hoặc `"remove"`, thêm kiểm đọc `teacheros://catalog/vocab` và gọi `import_vocab_decks`.
  2. Tạo `apps/server/src/routes/mcp-vocab.test.ts` dùng `@modelcontextprotocol/client` (`StreamableHTTPClientTransport`) kiểm tra:
     - `get_vocab_catalog`, `teacheros://catalog/vocab`, `import_vocab_decks`.
     - `list_vocab_groups` (kèm pagination `limit`/`offset`/`has_more`) & `create_vocab_group`: idempotent theo `normalizeVocabGroupName` (hoa/thường + NFD/NFC tiếng Việt), concurrent race (`Promise.all`), `deckCount` chỉ đếm bank decks (`class_id IS NULL`).
     - `import_vocab_decks` JSON (nhiều bộ từ, >8 từ mỗi bộ phủ D1 chunk, `word` & `chunk`, tự sinh `title` từ `lessonNumber`+`topic` kèm `.slice(0, 200)` và lỗi khi thiếu cả 3, `group_id`/`group_name`, kiểm tổng `> 500` từ trên nhiều deck bị từ chối trước khi tạo group, kiểm `GET /api/kernel` snapshot) và CSV (`VOCAB_SAMPLE_CSV_CONTENT`, multi-lesson CSV, error truncation khi nhiều lỗi, XOR validation, bắt buộc `translation` non-empty trên JSON, không tạo group rác khi payload lỗi).
     - `duplicateTitles`: trùng trong cùng group, trùng ungrouped (`group_id IS NULL`), tự trùng trong batch, và KHÔNG báo trùng khi khác group (non-blocking warning).
     - `list_vocab_decks`: filter `group_id`, `ungrouped`, lỗi xung đột cả hai, search ASCII (kể cả ký tự `_` / `%`) & tiếng Việt (`Đ`/`đ`, NFD/NFC), pagination (`limit`/`offset`/`has_more`/`next_offset`), không lộ class decks hay org-2.
     - `get_vocab_deck`: metadata + `groupName` + phân trang `words` + `hasAudio`, xác nhận không chứa `audioKey`/`audioUrl`.
     - `append_vocab_words`: JSON (bắt buộc `translation` non-empty) & CSV, nối sau `max(sortOrder) + 1`, lỗi XOR, chặn class deck & org-2.
     - `update_vocab_deck`: partial patch, `group_id: null` gỡ nhóm, omit `group_id` giữ nguyên, `topic: "   "` → `null`, `group_name` find-or-create (chặn tạo group rác nếu deck 404), từ chối empty patch.
     - `upsert_vocab_word`: tạo mới auto `sortOrder` (bắt buộc `word` và `translation` non-empty), patch giữ nguyên trường không truyền & giữ nguyên `audioKey`/`audioUrl` (`hasAudio: true`), từ chối `translation: ""` hoặc `word: ""` khi patch, xoá optional field `ipa`/`pos`/`example` với `""`/`null`, lỗi với `word_id` lạ/khác deck/`libword-*`/empty patch, từ chối `.strict()` nếu truyền `audioKey`/`audioUrl`.
     - IDOR & class-deck boundary matrix trên tất cả tools (bao gồm thử probe `group_id` hợp lệ với `deck_id` ngoại tổ chức/class deck ở `update_vocab_deck` đều trả lỗi generic `DECK_NOT_FOUND`).
- **Success criteria:** Test chạy và fail vì tool/resource/prompt vocab chưa được đăng ký.
- **Verify:** `pnpm --filter server exec vitest run src/routes/mcp.test.ts src/routes/mcp-vocab.test.ts` exits non-zero (assertion failure; passing test is a failure).

### Task 2.2 — Tách `helpers.ts` và tạo `vocab-catalog.ts`
- **Goal:** Tách helper dùng chung khỏi `server.ts` và tạo catalog từ vựng cho MCP.
- **Target files and symbols:** `apps/server/src/lib/mcp/helpers.ts` (`CHARACTER_LIMIT`, `TeacherMcpUrls`, `buildTeacherUrls`, `jsonToolResult`, `toolError`, `formatZodIssues`, `shrinkPageToLimit`), `apps/server/src/lib/mcp/vocab-catalog.ts` (`McpVocabCatalog`, `buildVocabCatalog`).
- **Steps:**
  1. Tạo `helpers.ts` chuyển nguyên `CHARACTER_LIMIT`, `buildTeacherUrls` (bổ sung `vocabBank: "${base}/vocab"`), `jsonToolResult`, `toolError`, `formatZodIssues`, `shrinkPageToLimit` từ `server.ts`.
  2. Tạo `vocab-catalog.ts` export `buildVocabCatalog()` trả limits (50 decks, 500 words, recommended 100-200 words/call để tránh JSON dài vượt giới hạn 512 KiB HTTP `/mcp`, 512 KiB max body), `entryTypes`, field limits, CSV headers/aliases/sample CSV ngắn gọn, và `rules` (bank-only, duplicate policy, group policy, mediaNotice, safetyNotice). <!-- Updated: Red-Team #9 -->
- **Success criteria:** Typecheck sạch ở hai file mới.
- **Verify:** `no verification needed` (kiểm đồng thời sau Task 2.3).

### Task 2.3 — Cài đặt `vocab-tools.ts`, đấu nối `server.ts` và `routes/mcp.ts`
- **Goal:** Đăng ký 9 tools, 1 resource và 1 prompt vào `McpServer` với Zod v4 root schemas phẳng và scope `vocab:write`.
- **Target files and symbols:** `apps/server/src/lib/mcp/vocab-tools.ts` (`registerVocabMcpSurface`), `apps/server/src/lib/mcp/server.ts` (`buildTeacherMcpServer`), `apps/server/src/routes/mcp.ts` (`scopes`).
- **Steps:**
  1. Trong `vocab-tools.ts`, import `* as z from "zod/v4"`. Mọi `inputSchema` đều là `z.object({...}).strict()` phẳng ở root (KHÔNG `z.union`, KHÔNG `.refine()` ở root).
  2. Đăng ký resource `teacheros://catalog/vocab` và prompt `import_vocab_decks`.
  3. Đăng ký 9 tools khớp chính xác bảng Tool Contracts ở trên (`get_vocab_catalog`, `list_vocab_groups`, `create_vocab_group`, `list_vocab_decks`, `get_vocab_deck`, `import_vocab_decks`, `append_vocab_words`, `update_vocab_deck`, `upsert_vocab_word`) gọi `vocab-service.ts`, kiểm XOR (`csv` vs `decks`/`words`, `group_id` vs `group_name`, `group_id` vs `ungrouped`):
     - `import_vocab_decks`: dựng `title` JSON bằng `(deck.title?.trim() || formatVocabLessonDeckTitle(deck.lessonNumber, deck.topic)).trim().slice(0, 200)` (lỗi nếu rỗng), bắt buộc `translation` trim min 1 trên JSON, validate toàn bộ payload (kể cả tổng `<= 500` từ qua `vocabDeckCsvImportSchema.safeParse`) **trước** khi gọi `findOrCreateVocabGroupByName`. <!-- Updated: Red-Team #4, #8 -->
     - `append_vocab_words`: bắt buộc `translation` trim min 1 trên JSON, kiểm `vocabDeckWordsImportSchema.safeParse`. <!-- Updated: Red-Team #8 -->
     - `update_vocab_deck`: khi có `group_name`, verify `requireOrgDeck(..., { bankOnly: true })` trước `findOrCreateVocabGroupByName`.
     - `upsert_vocab_word`: root schema `word: z.string().trim().min(1).max(200).optional()`, `translation: z.string().trim().min(1).max(500).optional()`, `entryType: vocabEntryTypeSchema.optional()`, chỉ `ipa`/`pos`/`example` nhận `.nullable().optional()`; kiểm create-mode bắt buộc `word` + `translation`. <!-- Updated: Red-Team #8 -->
     - Cắt lỗi CSV tối đa 20 dòng đầu + `"... và còn N lỗi khác"`, bọc `shrinkPageToLimit` cho `list_vocab_groups`, `list_vocab_decks`, `get_vocab_deck`. <!-- Updated: Red-Team #7 -->
  4. Cập nhật `server.ts` dùng `./helpers` và gọi `registerVocabMcpSurface(server, principal, deps, urls)`.
  5. Cập nhật `apps/server/src/routes/mcp.ts` dòng 117 thành `scopes: ["assignments:write", "vocab:write"]`.
- **Success criteria:** Tất cả test MCP assignment, MCP vocab và HTTP vocab đều pass 100%.
- **Verify:** `pnpm --filter server exec vitest run src/routes/mcp.test.ts src/routes/mcp-vocab.test.ts src/routes/vocab-teacher.test.ts` exits 0 and all tests pass.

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
