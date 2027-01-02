---
phase: 3
title: "Soạn bài ở admin"
status: completed
priority: P1
dependencies: [1, 2]
---

# Phase 3: Soạn bài ở admin

## Goal
Admin dán link YouTube, đặt mốc từng câu, lấy mốc hiện tại và nghe thử đoạn.

### Task 3.1 — Trình soạn câu
- Goal: nhập và giữ được mốc.
- Target files: `apps/admin/src/components/library/shadowing-questions-editor.tsx` và test, `apps/admin/src/components/library/library-exercise-editor.tsx` (`draftFromExercise`, `cleanQuestionsForSubmit`, `buildPayload`, điều kiện audio).
- Steps: ô link nhận `watch?v=`, `youtu.be/`, `embed/`, `shorts/` và mã trần; ô giây nhận tới mili giây; nút «Lấy mốc hiện tại» cho đầu và cuối; nút «Nghe thử đoạn»; đổi sang dạng bài khác thì xóa mã và mốc.
- Success criteria: mở rồi lưu một bài có mốc không làm mất mốc; nhập thiếu một mốc báo lỗi tại câu đó.
- Verify: `pnpm --filter admin exec vitest run src/components/library/shadowing-questions-editor.test.tsx src/components/library/library-exercise-editor.test.tsx` exits 0.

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
