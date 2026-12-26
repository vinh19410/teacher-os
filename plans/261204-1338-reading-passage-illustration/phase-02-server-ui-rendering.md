---
phase: 2
title: "Server Wiring & UI Rendering Across Portals"
status: todo
priority: P1
effort: "2h"
dependencies: [1]
---

# Phase 2: Server Wiring & UI Rendering Across Portals

## Goal

Truyền `imageUrl` từ `study_pack_exercise` qua `study-pack-clone.ts` và `admin-library.ts`, cập nhật test migration `0113` + bổ sung test migration `0115`/`0116`, xây dựng `STUDY_PACK_IMAGE_REGISTRY` + `<ReadingIllustrationFigure />` và gắn hiển thị lên toàn bộ bề mặt Reading (Student Take/Review, Study Pack Viewer, Bank Preview, Admin Preview) không trùng lặp với `diagram`.

## Files to Create / Modify

- Modify: `apps/server/src/lib/study-pack-clone.ts`
- Modify: `apps/server/src/routes/admin-library.ts`
- Modify: `apps/server/src/foun-gt1-grammar-guide-migration.test.ts`
- Create: `apps/server/src/disney-reading-illustration-migration.test.ts`
- Modify: `apps/server/src/lib/study-pack-clone.test.ts`
- Modify: `apps/server/src/routes/admin-library.test.ts`
- Create: `packages/ui/src/lib/study-pack-images.ts`
- Create: `packages/ui/src/lib/study-pack-images.test.ts`
- Create: `packages/ui/src/components/quiz/reading-illustration-figure.tsx`
- Create: `packages/ui/src/components/quiz/reading-illustration-figure.test.tsx`
- Modify: `packages/ui/src/components/quiz/annotatable-reading-passage.tsx`
- Modify: `packages/ui/src/components/quiz/annotatable-reading-passage.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-reading-layout.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-reading-layout.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-reading-layout.ssr.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.test.tsx`
- Modify: `packages/ui/src/components/assignments/editor/pin-editor.tsx`
- Modify: `packages/ui/src/components/assignments/editor/question-key-editor.tsx`
- Modify: `apps/student/src/components/quiz/quiz-take-view.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`
- Modify: `apps/web/src/components/study-packs/study-pack-item-viewer.tsx`
- Modify: `apps/web/src/components/study-packs/study-pack-item-viewer.test.tsx`
- Modify: `apps/web/src/components/assignments/prompt-student-paper.tsx`
- Modify: `apps/web/src/components/assignments/student-preview-paper.tsx`
- Modify: `apps/web/src/components/classes/assign-class-prompt-modal.tsx`
- Modify: `apps/admin/src/components/library/test-preview-overlay.tsx`
- Modify: `apps/admin/src/components/library/test-preview-overlay.test.tsx`

## Tasks & Steps

### Task 2.1 — Server Wiring (`study-pack-clone.ts`, `admin-library.ts`) & Migration Tests
- **Goal:** `study-pack-clone.ts` copy/trả `imageUrl` từ `libraryExercise`; `PUT /exercises/:id` bảo toàn `imageUrl` khi không gửi; đủ test migration `0115`/`0116` và fix test `0113` parity.
- **Target files and symbols:** `apps/server/src/lib/study-pack-clone.ts`, `apps/server/src/routes/admin-library.ts`, `apps/server/src/foun-gt1-grammar-guide-migration.test.ts`, `apps/server/src/disney-reading-illustration-migration.test.ts`, `study-pack-clone.test.ts`, `admin-library.test.ts`
- **Steps:**
  1. Cập nhật `buildDesiredExercisePrompt` (`:753`) và `loadStudyPackItemWithAudio` (`:1365`) trong `study-pack-clone.ts` truyền `imageUrl: row.imageUrl.trim()`.
  2. Cập nhật `toLibraryExerciseView`, `POST /exercises`, `PUT /exercises/:id` trong `admin-library.ts` (chỉ update `imageUrl` khi `body.data.imageUrl !== undefined`).
  3. Cập nhật test parity trong `foun-gt1-grammar-guide-migration.test.ts` (migrate tới schema mới nhất có `image_url` trước khi gọi `seedStudyPacks`).
  4. Tạo `apps/server/src/disney-reading-illustration-migration.test.ts` và bổ sung test cho `study-pack-clone.test.ts` + `admin-library.test.ts`.
- **Success criteria:** `pnpm --filter server test && pnpm --filter server check-types` pass 100%.
- **Verify:** `pnpm --filter server test && pnpm --filter server check-types` exits 0.

### Task 2.2 — Shared UI Asset Registry & Reading Illustration Component (`packages/ui`)
- **Goal:** Tạo registry `?url` + `resolveAssignmentImageSrc` + `shouldShowReadingIllustration` + `<ReadingIllustrationFigure />`, nối vào `AnnotatableReadingPassage`, `QuizReadingSplitLayout`, `QuizPaper`, `PinEditor`, `QuestionKeyEditor`.
- **Target files and symbols:** `study-pack-images.ts`, `reading-illustration-figure.tsx`, `annotatable-reading-passage.tsx`, `quiz-reading-layout.tsx`, `quiz-paper.tsx`, `pin-editor.tsx`, `question-key-editor.tsx` + các file `.test.ts(x)` tương ứng.
- **Steps:**
  1. Tạo `packages/ui/src/lib/study-pack-images.ts` với static `?url` import, `resolveAssignmentImageSrc`, `shouldShowReadingIllustration`.
  2. Tạo `packages/ui/src/components/quiz/reading-illustration-figure.tsx` (`max-w-[540px] aspect-[16/9]`, `loading="eager"`, `failedSrc` keyed by URL, `dark:brightness-95`, conditional `referrerPolicy`).
  3. Thêm `beforeContent` ngoài `passageRef` vào `AnnotatableReadingPassage` (cả browser lẫn SSR).
  4. Thêm `illustrationUrl`/`illustrationAlt` vào `QuizReadingSplitLayout`.
  5. Cập nhật `QuizPaper` dùng `resolveAssignmentImageSrc` và render `<ReadingIllustrationFigure>` khi `!hidePassage && shouldShowReadingIllustration(...)`.
  6. Cập nhật `PinEditor` & `QuestionKeyEditor` dùng `resolveAssignmentImageSrc`.
  7. Viết và chạy unit tests (`study-pack-images.test.ts`, `reading-illustration-figure.test.tsx`, `quiz-reading-layout*.test.tsx`, `annotatable-reading-passage.test.tsx`, `quiz-paper.test.tsx`).
- **Success criteria:** `pnpm --filter @teacher-os/ui test && pnpm --filter @teacher-os/ui check-types` pass (kể cả Node SSR test).
- **Verify:** `pnpm --filter @teacher-os/ui test && pnpm --filter @teacher-os/ui check-types` exits 0.

### Task 2.3 — Nối hiển thị ảnh vào Student, Teacher và Admin Portals
- **Goal:** Student Take & Review Detail, StudyPackItemViewer, PromptStudentPaper, StudentPreviewPaper, AssignClassPromptModal, TestPreviewOverlay đều hiển thị ảnh Reading non-diagram đúng chuẩn, không nhân đôi với diagram.
- **Target files and symbols:** `quiz-take-view.tsx`, `$attemptId.detail.tsx`, `study-pack-item-viewer.tsx`, `prompt-student-paper.tsx`, `student-preview-paper.tsx`, `assign-class-prompt-modal.tsx`, `test-preview-overlay.tsx` + tests.
- **Steps:**
  1. Nối `illustrationUrl` + `illustrationAlt` qua `shouldShowReadingIllustration` trong `quiz-take-view.tsx`, `$attemptId.detail.tsx`, và `test-preview-overlay.tsx`.
  2. Cập nhật `study-pack-item-viewer.tsx` đặt `<ReadingIllustrationFigure>` trong khung `"Nội dung bài đọc"` cho reading non-diagram (không lặp ảnh ngoài) và dùng `resolveAssignmentImageSrc` cho diagram/map.
  3. Cập nhật `prompt-student-paper.tsx`, `student-preview-paper.tsx`, `assign-class-prompt-modal.tsx` dùng `resolveAssignmentImageSrc` + `<ReadingIllustrationFigure>` cho reading non-diagram.
  4. Bổ sung unit test cho `study-pack-item-viewer.test.tsx`, `test-preview-overlay.test.tsx` (và preview papers nếu cần).
- **Success criteria:** Unit tests + typecheck ở `student`, `web`, `admin` pass 100%.
- **Verify:** `pnpm --filter student test && pnpm --filter web test && pnpm --filter admin test && pnpm check-types` exits 0.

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
