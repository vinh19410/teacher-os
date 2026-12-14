---
title: "Phase 2: Shared Question Editor & Admin Repo"
status: done
---

# Phase 2: Shared Question Editor & Admin Repo

## Goal
Mở rộng `QuestionKeyEditor` / `AnswerKeyGrid` hỗ trợ danh sách `type` tuỳ biến theo bài tập Self Study (`allowedTypesOverride`) mà không làm sai hành vi grammar/vocabulary hoặc `library_test`, đồng thời hoàn thiện tầng repo API `/api/admin/library/*` và map lỗi tiếng Việt trong `apps/admin`.

## Files to Create / Modify
- Modify: `packages/ui/src/components/assignments/editor/answer-key-grid.tsx`
- Modify: `packages/ui/src/components/assignments/editor/question-key-editor.tsx`
- Modify: `packages/ui/src/components/assignments/editor/question-key-editor.test.tsx`
- Modify: `apps/admin/src/components/library/library-error.ts`
- Modify: `apps/admin/src/lib/repos/library.ts`
- Modify: `apps/admin/src/lib/repos/library.test.ts`

## Tasks & Steps

### Task 2.1 — Thêm `allowedTypesOverride` vào `QuestionKeyEditor` và `AnswerKeyGrid`
- **Goal:** Cho phép per-question type dropdown hiển thị chính xác tập dạng câu hỏi hợp lệ của bài tập Self Study (kể cả Reading `p3` trộn `mcq` + `tfng` + `sent` và Grammar `g1` không rơi về `LIBRARY_READING_TYPES`).
- **Target files and symbols:** `packages/ui/src/components/assignments/editor/answer-key-grid.tsx` (`AnswerKeyGrid`), `packages/ui/src/components/assignments/editor/question-key-editor.tsx` (`QuestionKeyEditor`), `packages/ui/src/components/assignments/editor/question-key-editor.test.tsx`.
- **Steps:**
  1. Thêm prop optional `allowedTypesOverride?: readonly string[]` vào `QuestionKeyEditor` và truyền xuống `AnswerKeyGrid`.
  2. Trong `AnswerKeyGrid`, khi `allowedTypesOverride` được truyền và không rỗng, dựng `typeCatalog` từ `allowedTypesOverride.map((id) => ({ id, label: quizTypeDisplay(id).label }))`; giữ nguyên hành vi cũ khi không truyền.
  3. Viết unit test trong `question-key-editor.test.tsx` kiểm tra `allowedTypesOverride` cho Reading `p3` (`mcq`, `tfng`, `sent`) và Grammar `g1` (`mcq`, `gap`, `transform`) khi `libraryMode={false}`.
- **Success criteria:** Test mới và toàn bộ test cũ của `@teacher-os/ui` đều xanh.
- **Verify:** `pnpm --filter @teacher-os/ui test` exits 0.

### Task 2.2 — Cập nhật `library-error.ts` và thêm API helpers trong `apps/admin/src/lib/repos/library.ts`
- **Goal:** Cung cấp đủ query options, hàm gọi API cho exercise detail, exercise update, pack update, audio upload (XHR có progress + abort), audio delete, audio URL, và map đủ thông báo lỗi tiếng Việt.
- **Target files and symbols:** `apps/admin/src/components/library/library-error.ts` (`CODE_MESSAGES`), `apps/admin/src/lib/repos/library.ts` (`adminLibraryExerciseDetailQueryKey`, `adminLibraryExerciseDetailQueryOptions`, `getAdminLibraryExercise`, `updateAdminLibraryExercise`, `updateAdminLibraryPack`, `adminLibraryExerciseAudioUrl`, `uploadAdminLibraryExerciseAudio`, `deleteAdminLibraryExerciseAudio`), `apps/admin/src/lib/repos/library.test.ts`.
- **Steps:**
  1. Bổ sung vào `CODE_MESSAGES` trong `library-error.ts`: `EXERCISE_AUDIO_REQUIRED`, `EXERCISE_AUDIO_NOT_SUPPORTED`, `EXERCISE_AUDIO_READY_LOCKED`, `EXERCISE_CHANGED` (giữ nguyên các mã sẵn có, không đè `NOT_READY`).
  2. Trong `apps/admin/src/lib/repos/library.ts`: thêm `adminLibraryExerciseDetailQueryKey`, `adminLibraryExerciseDetailQueryOptions`, `getAdminLibraryExercise`, `updateAdminLibraryExercise`, `updateAdminLibraryPack`, `adminLibraryExerciseAudioUrl(exerciseId, cacheBust?)`, `uploadAdminLibraryExerciseAudio` (XHR `PUT` với `withCredentials = true`, `Content-Type`, `X-File-Name`, `onProgress`, `AbortSignal`, parse error `code` từ JSON response), và `deleteAdminLibraryExerciseAudio`.
  3. Viết unit test trong `apps/admin/src/lib/repos/library.test.ts` (mock `fetch` và XHR ở biên mạng) kiểm tra đầy đủ URL, method, headers, abort, error code parsing và return DTO.
- **Success criteria:** Toàn bộ test trong `library.test.ts` pass và `apps/admin` typecheck sạch.
- **Verify:** `pnpm --filter admin test src/lib/repos/library.test.ts` exits 0.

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
