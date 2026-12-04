---
phase: 3
title: "Teacher Composer, Draft Stores & Test Builder Plumbing"
status: todo
priority: P2
effort: "4h"
dependencies: [1, 2]
---

# Phase 3: Teacher Composer, Draft Stores & Test Builder Plumbing

## Goal

Cung cấp UI soạn `SpeakingWordBankEditor` trong `PromptComposer` cho giáo viên khi tạo/sửa đề Speaking và nối đầy đủ trường `wordBank` qua các store nháp, preview draft, cơ chế edit diff (`PROMPT_CONTENT_LOCKED`), duplicate đề và Full Test builder.

## Files to Create / Modify

- Create: `packages/ui/src/components/assignments/editor/speaking-word-bank-editor.tsx`
- Create: `packages/ui/src/components/assignments/editor/speaking-word-bank-editor.test.tsx`
- Modify: `packages/ui/src/components/assignments/editor/assignment-presets.ts`
- Modify: `apps/web/src/components/assignments/prompt-composer.tsx`
- Modify: `apps/web/src/components/assignments/composer-transitions.ts`
- Modify: `apps/web/src/components/assignments/new-assignment-helpers.ts`
- Modify: `apps/web/src/lib/assignment-draft-store.ts`
- Modify: `apps/web/src/lib/assignment-preview-draft.ts`
- Modify: `apps/web/src/lib/mock-data.ts`
- Modify: `apps/web/src/lib/repos/assignment-prompts.ts`
- Modify: `apps/web/src/routes/_auth/assignments/new.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/preview.tsx`
- Modify: `apps/web/src/components/assignments/assignment-bank-helpers.ts`
- Modify: `apps/web/src/components/assignment-tests/test-builder-shell.tsx`
- Modify: `apps/web/src/components/assignment-tests/test-preview-paper.tsx`
- Modify: `apps/web/src/components/assignments/composer-transitions.test.ts`
- Modify: `apps/web/src/lib/assignment-draft-store.test.ts`
- Modify: `apps/web/src/components/assignments/assignment-bank-helpers.test.ts`
- Modify: `apps/web/src/components/assignments/prompt-composer.test.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/new.test.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/new-submit.test.tsx`
- Modify: `apps/web/src/components/assignment-tests/test-builder-shell.test.tsx`

## Tasks & Steps

### Task 3.1 — Tạo `SpeakingWordBankEditor` (`@teacher-os/ui`)
- **Target:** `packages/ui/src/components/assignments/editor/speaking-word-bank-editor.tsx`, `speaking-word-bank-editor.test.tsx`.
- **Steps:**
  1. Ô nhập văn bản kèm nút `"Thêm"` (hỗ trợ nhấn `Enter` để thêm 1 chunk; hỗ trợ paste chuỗi có dấu phân tách `·`, `•`, `|`, hoặc xuống dòng để tách nhanh thành nhiều chunks, trim và bỏ mục rỗng, giới hạn `ASSIGNMENT_WORD_BANK_MAX = 40`).
  2. Hiển thị danh sách chip hiện tại với highlight đậm/nhạt qua `tokenizeSpeakingChunk` kèm nút xóa từng mục (`aria-label="Xóa chunk {chunk}"`) và bộ đếm `{items.length}/40 cụm`.
  3. Hỗ trợ hiển thị thông báo lỗi validation (`error?: string`) ngay dưới editor.
- **Acceptance criteria:** Paste nguyên dòng 12 chunks của *Lesson 1 Homework 5.1* tách thành đúng 12 chip; hỗ trợ xóa từng chip bằng chuột và bàn phím.

### Task 3.2 — Nối `wordBank` vào `PromptComposer`, validation & state transitions
- **Target:** `assignment-presets.ts`, `prompt-composer.tsx`, `composer-transitions.ts`, `new-assignment-helpers.ts`.
- **Steps:**
  1. Thêm `wordBank: string[]` vào `ComposerValue` và mặc định `wordBank: []` trong `emptyComposer`.
  2. Trong `PromptComposer`, render `SpeakingWordBankEditor` khi `value.skill === "speaking"` (cho cả `part1`, `part2`, `part3`), đồng thời cập nhật dòng gợi ý dưới trường `Hướng dẫn thêm` (`note`) khi `skill === "speaking"` để nhắc giáo viên trường này hiển thị cho học viên (không nhập `Answer key` dành riêng cho giáo viên vào đây).
  3. Trong `composer-transitions.ts`: đưa `wordBank` vào `hasPrimaryAuthoringContent`; trong `applyComposerFieldChange`, giữ `wordBank` khi chuyển `part`/`type` trong cùng `speaking` và reset `[]` khi rời sang kỹ năng khác; thêm `wordBankIssue(value)` kiểm tra giới hạn `40` mục / `1–200` ký tự.
  4. Trong `new-assignment-helpers.ts`: thêm `wordBankIssue` vào `missingRequirementsFor` / `actionCopyFor` và truyền `wordBank: value.wordBank` trong `previewDraftFrom`.
- **Acceptance criteria:** Đổi `part1` ↔ `part2` ↔ `part3` trong Speaking không làm mất `wordBank` đã soạn; đổi sang kỹ năng khác hỏi xác nhận và reset `wordBank`.

### Task 3.3 — Nối stores, edit baseline/diff, preview, duplicate & test builder
- **Target:** `assignment-draft-store.ts`, `assignment-preview-draft.ts`, `mock-data.ts`, `assignment-prompts.ts`, `new.tsx`, `preview.tsx`, `assignment-bank-helpers.ts`, `test-builder-shell.tsx`, `test-preview-paper.tsx`.
- **Steps:**
  1. `assignment-draft-store.ts`: chấp nhận `wordBank` là optional string array trong `composerValueShape` (giữ tương thích nháp cũ chưa có key này) và kiểm tra trong `composerDraftHasContent`.
  2. `assignment-preview-draft.ts`, `mock-data.ts`, `assignment-prompts.ts`: thêm `wordBank?: string[]` và map `wordBank: row.wordBank ?? []`.
  3. `new.tsx`: thêm `wordBank: string[]` vào `EditBaseline`, `captureEditBaseline`, `editSubmissionPersisted`, hàm restore từ `existingPrompt`/`restored`/`bannerDraft`, payload `POST /prompts` (khi `skill === "speaking"`) và diff `PATCH /prompts/:id` (chỉ gửi `wordBank` khi `canonicalJson` thay đổi để không chạm `409 PROMPT_CONTENT_LOCKED` khi resave đề cũ).
  4. `preview.tsx`: `previewDraftFromPrompt` truyền `wordBank: p.wordBank ?? []` và `StudentPreviewPaper` nhận đủ `intro`, `note`, `wordBank`.
  5. `assignment-bank-helpers.ts`: `buildDuplicatePromptPayload` sao chép `wordBank` khi `skill === "speaking"`.
  6. `test-builder-shell.tsx` & `test-preview-paper.tsx`: đồng bộ `wordBank` vào slot composer baseline/diff/preview cho Speaking Full Test.
  7. Cập nhật đầy đủ unit/route tests tương ứng.
- **Acceptance criteria:** Sửa metadata một đề Speaking cũ đã có bài làm (`PROMPT_CONTENT_LOCKED`) không gửi `wordBank` thừa gây 409; tạo/sửa/nhân bản đề Speaking mới giữ nguyên `wordBank`.

## Verification

- `pnpm --filter @teacher-os/ui test`
- `pnpm --filter web exec vitest run src/components/assignments/composer-transitions.test.ts src/lib/assignment-draft-store.test.ts src/components/assignments/assignment-bank-helpers.test.ts src/components/assignments/prompt-composer.test.tsx src/routes/_auth/assignments/new.test.tsx src/routes/_auth/assignments/new-submit.test.tsx src/components/assignment-tests/test-builder-shell.test.tsx`
- `pnpm check-types`

## Risks & Mitigations

- **409 `PROMPT_CONTENT_LOCKED` khi sửa metadata đề cũ:** Đề Speaking cũ trên production thiếu key `wordBank` hoặc trả `[]`. `captureEditBaseline` phải chuẩn hóa `prompt.wordBank ?? []` giống hệt `value.wordBank` khi khởi tạo form, để `canonicalJson` khớp và không gửi `wordBank` trong PATCH nếu giáo viên không đụng tới.
- **Nháp localStorage trước nâng cấp:** Người dùng mở tab cũ có draft chưa có `wordBank` trong `localStorage` không được bị vứt nháp; `composerValueShape` cho phép `v.wordBank === undefined` và merge với `freshComposer`.
