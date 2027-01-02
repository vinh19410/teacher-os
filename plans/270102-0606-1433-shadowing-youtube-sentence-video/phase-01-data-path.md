---
phase: 1
title: "Dữ liệu và API"
status: completed
priority: P1
dependencies: []
---

# Phase 1: Dữ liệu và API

## Goal
Mốc thời gian và mã video đi trọn đường seed → thư viện → bản sao → API học viên và bản xem trước.

### Task 1.1 — Hợp đồng
- Goal: schema nhận dữ liệu mới và từ chối dữ liệu sai.
- Target files: `packages/api/src/lib/shadowing.ts` (`readShadowingTiming`, `YOUTUBE_ID_REGEX`, `parseYoutubeId`), `packages/api/src/contracts.ts` (`assignmentQuestionSchema`, `studentQuizQuestionSchema`, `studentQuizDetailSchema`, `libraryExerciseCoreFields`, `validateLibraryExercise`, `StudyPackItemDetailView`, `LibraryExerciseView`, `KernelAssignmentPromptRow`).
- Steps: viết test trước; thêm trường; chỉ `assignmentQuestionSchema` mang luật cặp mốc; bài không phải shadowing mà có `youtubeId` thì bị từ chối; bài shadowing `ready` có `youtubeId` không cần audio.
- Success criteria: thiếu một mốc, số âm, số lẻ, `start >= end`, mã sai 11 ký tự đều bị từ chối; câu chồng nhau được nhận.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/assignment-question-schema.test.ts src/lib/shadowing.test.ts src/lib/student-quiz-content.test.ts` exits 0.

### Task 1.2 — Migration
- Goal: hai cột nullable.
- Target files: `packages/db/src/schema/study-pack.ts`, `packages/db/src/schema/assignment-prompt.ts`, `packages/db/src/migrations/0149_*.sql`.
- Steps: sửa schema, chạy `pnpm --filter @teacher-os/db db:generate`, chỉ có hai câu `ALTER TABLE ... ADD`.
- Success criteria: không có bảng nào bị dựng lại.
- Verify: file SQL mới chỉ chứa 2 `ALTER TABLE`; test kiểm kê `org-merge` exits 0.

### Task 1.3 — Seed, promote, công cụ đồng bộ
- Goal: mọi nơi liệt kê cột của bài thư viện đều mang `youtube_video`.
- Target files: `packages/db/src/seed/study-packs.ts`, `packages/db/scripts/seed-study-packs.ts`, `packages/db/src/seed/promote-study-packs.ts`, `packages/db/src/audit/missing-option-banks.ts`, `packages/db/src/audit/study-pack-materialized-prompts.ts`.
- Success criteria: đổi `youtube_video` trong DB làm kiểm tra parity báo lệch; bản backup cũ không có trường mới vẫn đọc được.
- Verify: `pnpm --filter @teacher-os/db exec vitest run src/seed/study-packs.test.ts src/seed/promote-study-packs.test.ts src/audit` exits 0.

### Task 1.4 — Server
- Goal: bản sao và API mang dữ liệu mới.
- Target files: `apps/server/src/lib/study-pack-clone.ts` (`DesiredExercisePrompt`, `isExercisePromptSynced`, `buildStudyPackItemDetail`), `apps/server/src/routes/student.ts` (`parseQuizQuestions`, take, review), `apps/server/src/routes/student-practice.ts`, `apps/server/src/routes/snapshot.ts`, `apps/server/src/lib/assignments/assignment-service.ts` (`normalizeQuestions`), `apps/server/src/routes/admin-library.ts` (create, PUT gồm `setValues` và `promptUpdateSet`, PATCH status, view, luật audio dùng chung), `packages/api/src/lib/student-quiz-content.ts`.
- Steps: lượt làm đã có thì mốc lấy từ đề hiện hành và chỉ khi bản chụp có mốc và `stem` trùng; đề tự luyện nhiều phần không gửi mốc lẫn `youtubeId`; PUT thiếu khóa `youtubeId` với bài đang có video hoặc mốc thì 409.
- Success criteria: đổi video giữa chừng không bao giờ ghép mốc cũ với video mới; bài chỉ có video chuyển draft sang ready được; bản sao khác `youtube_video` bị coi là cũ; payload bài thường không có khóa mới; số bind mỗi INSERT `assignment_prompt` <= 100.
- Verify: `pnpm --filter server exec vitest run src/lib/study-pack-clone.test.ts src/routes/student-shadowing.test.ts src/routes/admin-library.test.ts` exits 0.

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
