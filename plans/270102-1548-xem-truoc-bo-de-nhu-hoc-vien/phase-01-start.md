---
phase: 1
title: "Dùng chung màn xem trước"
status: completed
priority: P1
effort: ""
dependencies: []
---

# Phase 1: Dùng chung màn xem trước

## Goal
«Xem trước» ở trang soạn bộ đề mở `StudentTakePreview` ngay trong trang, có chuyển phần.

## Tasks & Steps

### Task 1.1 — Viết test trước
- Target files: `apps/web/src/components/assignment-tests/test-take-preview.test.tsx` (mới), `apps/web/src/components/assignment-tests/test-builder-other.test.tsx`.
- Steps: test chuyển phần, giữ bài làm, số câu từ 1, nhãn «Về bộ đề», phần trống bị mờ, hai phần nháp giống nhau không dùng chung bài làm, đổi phần thì đổi file nghe, hỏi lại khi thoát, không lộ đáp án; test trang soạn mở bản xem trước tại chỗ và giữ nội dung đang sửa.
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests` thoát khác 0 vì thiếu mã mới (trạng thái đỏ là đạt).

### Task 1.2 — Màn xem trước nhiều phần
- Target files: `apps/web/src/components/assignments/student-take-preview.tsx` (thêm `exitLabel`; nhớ bài làm theo mã phần; đổi đề thì cuộn lên đầu, xóa thông báo, không giành focus), `apps/web/src/lib/student-preview.ts` (nhận `previewAudioUrl` và `sanitizeComposerDraftImageUrl` chuyển từ `routes/_auth/assignments/preview.tsx`), `apps/web/src/components/assignment-tests/test-take-preview.tsx` (mới).
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests/test-take-preview.test.tsx src/components/assignments/student-take-preview.test.tsx` thoát 0.

### Task 1.3 — Nối trang soạn và dọn mã cũ
- Target files: `apps/web/src/components/assignment-tests/test-builder-shell.tsx` (`handlePreview`); xóa `test-preview-paper.tsx`, `assignment-test-preview-draft.ts`, `routes/_auth/assignments/tests/preview.tsx` và test của chúng; cập nhật `routes-matcher.ts` ở `apps/web` và `apps/lms`.
- Verify: `pnpm --filter web exec vitest run src/components/assignment-tests src/components/assignments src/routes/_auth/assignments src/routes-matcher.test.ts`, test `apps/lms` và `pnpm --filter web check-types` thoát 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
