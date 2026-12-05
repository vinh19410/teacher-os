---
phase: 3
title: "Teacher Composer, Draft Stores & Test Builder Plumbing"
status: done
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
- Modify: `apps/web/src/lib/repos/assignment-tests.ts`
- Modify: `apps/web/src/lib/assignment-test-draft-store.ts`
- Modify: `apps/web/src/lib/assignment-test-preview-draft.ts`
- Modify: `apps/web/src/components/assignment-tests/test-builder-shell.tsx`
- Modify: `apps/web/src/components/assignment-tests/test-preview-paper.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/tests/preview.tsx`
- Modify: `apps/web/src/components/assignments/composer-transitions.test.ts`
- Modify: `apps/web/src/lib/assignment-draft-store.test.ts`
- Modify: `apps/web/src/lib/assignment-test-draft-store.test.ts`
- Modify: `apps/web/src/lib/assignment-test-preview-draft.test.ts`
- Modify: `apps/web/src/components/assignments/assignment-bank-helpers.test.ts`
- Modify: `apps/web/src/components/assignments/prompt-composer.test.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/new.test.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/new-submit.test.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/preview.test.tsx`
- Modify: `apps/web/src/components/assignment-tests/test-builder-shell.test.tsx`
- Modify: `apps/web/src/components/assignment-tests/test-preview-paper.test.tsx`

## Tasks & Steps

### Task 3.1 — Tạo `SpeakingWordBankEditor` (`@teacher-os/ui`)
- **Target:** `packages/ui/src/components/assignments/editor/speaking-word-bank-editor.tsx`, `speaking-word-bank-editor.test.tsx`.
- **Steps:**
  1. Ô nhập văn bản kèm nút `"Thêm"` (hỗ trợ nhấn `Enter` để thêm 1 chunk mà không submit form; hỗ trợ paste chuỗi có dấu phân tách `·`, `•`, `|`, `;` hoặc xuống dòng để tách nhanh thành nhiều chunks, trim và bỏ mục rỗng, giới hạn `ASSIGNMENT_WORD_BANK_MAX = 40`).
  2. Hiển thị danh sách chip hiện tại với highlight đậm/nhạt qua `tokenizeSpeakingChunk` kèm nút xóa từng mục (`aria-label="Xóa chunk {chunk}"`) và bộ đếm `{items.length}/40 cụm`.
  3. Hỗ trợ hiển thị thông báo lỗi validation (`error?: string` khi `showErrors`) ngay dưới editor.
- **Acceptance criteria:** Paste nguyên dòng 12 chunks của *Lesson 1 Homework 5.1* tách thành đúng 12 chip; hỗ trợ xóa từng chip bằng chuột và bàn phím.

### Task 3.2 — Nối `wordBank` vào `PromptComposer`, validation & state transitions
- **Target:** `assignment-presets.ts`, `prompt-composer.tsx`, `composer-transitions.ts`, `new-assignment-helpers.ts`.
- **Steps:**
  1. Thêm `wordBank: string[]` vào `ComposerValue` và mặc định `wordBank: []` trong `emptyComposer`.
  2. Trong `PromptComposer`, render `SpeakingWordBankEditor` trong `<div id="assignment-field-wordBank">` khi `value.skill === "speaking"` (cho cả `part1`, `part2`, `part3`), đồng thời cập nhật dòng gợi ý dưới trường `Hướng dẫn thêm` (`note`) khi `skill === "speaking"` để nhắc giáo viên trường này hiển thị cho học viên (không nhập `Answer key` dành riêng cho giáo viên vào đây).
  3. Trong `composer-transitions.ts`: giữ `wordBank` **ngoài** `hasPrimaryAuthoringContent` và thêm `structuralChangeLosesContent(current, patch)` (chỉ coi `wordBank` là nội dung bị mất khi `change === "skill"`, không bật ConfirmDialog giả khi đổi `part1`↔`part2`↔`part3` hay `type` trong `speaking`); trong `applyComposerFieldChange`, giữ `wordBank` khi chuyển `part`/`type` trong cùng `speaking` và reset `[]` khi rời sang kỹ năng khác; thêm `wordBankIssue(value)` kiểm tra giới hạn `40` mục / `1–200` ký tự.
  4. Trong `new-assignment-helpers.ts`: thêm `wordBankIssue` vào `missingRequirementsFor` (`fieldId: "assignment-field-wordBank"`) / `actionCopyFor` và truyền `wordBank: value.wordBank` trong `previewDraftFrom`.
- **Acceptance criteria:** Đổi `part1` ↔ `part2` ↔ `part3` trong Speaking không làm mất `wordBank` đã soạn và không bật ConfirmDialog giả khi chỉ có `wordBank`; đổi sang kỹ năng khác hỏi xác nhận và reset `wordBank`.

### Task 3.3 — Nối stores, edit baseline/diff, preview, duplicate & Full Test builder/preview
- **Target:** `assignment-draft-store.ts`, `assignment-preview-draft.ts`, `mock-data.ts`, `assignment-prompts.ts`, `new.tsx`, `preview.tsx`, `assignment-bank-helpers.ts`, `assignment-tests.ts`, `assignment-test-draft-store.ts`, `assignment-test-preview-draft.ts`, `test-builder-shell.tsx`, `test-preview-paper.tsx`, `routes/_auth/assignments/tests/preview.tsx`.
- **Steps:**
  1. `assignment-draft-store.ts`: chấp nhận `wordBank` là optional string array trong `composerValueShape` và kiểm tra trong `composerDraftHasContent`.
  2. `assignment-preview-draft.ts`, `mock-data.ts`, `assignment-prompts.ts`: thêm `wordBank?: string[]`, validate `wordBank` trong `isPreviewDraft`, và map `wordBank: row.wordBank ?? []`.
  3. `new.tsx`: thêm `wordBank: string[]` vào `EditBaseline`, `captureEditBaseline`, `editSubmissionPersisted` (`canonicalJson(sent ?? []) !== canonicalJson(stored ?? [])`), restore từ `existingPrompt`/`restored`/`bannerDraft` (`wordBank: bannerDraft.value.wordBank ?? []`), `fieldErrors.wordBank = wordBankIssue(value)`, `structuralChangeLosesContent`, payload `POST /prompts` (`wordBank` khi Speaking và khác rỗng), và diff `PATCH /prompts/:id`.
  4. `preview.tsx`: `previewDraftFromPrompt` truyền `wordBank: p.wordBank ?? []` và `<StudentPreviewPaper>` nhận đủ `cueTopic`, `cuePoints`, `intro`, `note`, `wordBank`.
  5. `assignment-bank-helpers.ts`: `buildDuplicatePromptPayload` sao chép `wordBank` khi `skill === "speaking"` và khác rỗng.
  6. Full Test Builder & Preview (`assignment-tests.ts`, `assignment-test-draft-store.ts`, `assignment-test-preview-draft.ts`, `test-builder-shell.tsx`, `test-preview-paper.tsx`, `tests/preview.tsx`): map `wordBank` trong `composerFromPrompt`, validate optional `wordBank` trong `assignment-test-draft-store.ts`, normalize `wordBank: slot.wordBank ?? []` khi restore `bannerDraft`/`slotDrafts`, nối `wordBankIssue` vào `composerFieldErrors`, nối `structuralChangeLosesContent` vào `handleComposerFieldChange`, đồng bộ `wordBank` vào `composerToPromptPayload`/`composerUpdatePromptPayload`, thêm `note?`/`wordBank?`/`cueTopic?`/`cuePoints?` vào `TestPreviewPartDraft`/`isPartDraft`/`resolveRefDraft`, và render nhánh Speaking trong `TestPreviewPaper` bằng `parseSpeakingGuidance` + `SpeakingWordBankCard` độc lập khỏi `part.items.length > 0`.
  7. Cập nhật đầy đủ unit/route tests tương ứng.
- **Acceptance criteria:** Sửa metadata một đề Speaking cũ đã có bài làm (`PROMPT_CONTENT_LOCKED`) không gửi `wordBank` thừa gây 409; tạo/sửa/nhân bản/Full Test preview Speaking giữ nguyên `wordBank`.

## Verification

- `pnpm --filter @teacher-os/ui test`
- `pnpm --filter web test`
- `pnpm check-types`

## Risks & Mitigations

- **409 `PROMPT_CONTENT_LOCKED` khi sửa metadata đề cũ:** Đề Speaking cũ trên production thiếu key `wordBank` hoặc trả `[]`. `captureEditBaseline` phải chuẩn hóa `prompt.wordBank ?? []` giống hệt `value.wordBank` khi khởi tạo form, để `canonicalJson` khớp và không gửi `wordBank` trong PATCH nếu giáo viên không đụng tới.
- **Nháp localStorage/sessionStorage trước nâng cấp:** Người dùng mở tab cũ có draft chưa có `wordBank` trong `localStorage` hoặc `sessionStorage` không được bị vứt nháp hoặc crash `TypeError`; cả `assignment-draft-store.ts`, `assignment-test-draft-store.ts`, `assignment-test-preview-draft.ts` và nhánh restore trong `new.tsx` / `test-builder-shell.tsx` phải cho phép optional và fallback `[]`.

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
