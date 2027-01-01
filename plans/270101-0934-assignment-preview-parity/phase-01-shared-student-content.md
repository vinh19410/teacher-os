---
phase: 1
title: "Hàm dựng đề dùng chung"
status: pending
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Hàm dựng đề dùng chung

## Goal
Nội dung đề mà học viên nhận và nội dung bản xem trước dùng đi qua cùng một hàm thuần.

## Files to Create / Modify
- Create: `packages/api/src/lib/student-quiz-content.ts`, `packages/api/src/lib/student-quiz-content.test.ts`
- Modify: `apps/server/src/routes/student.ts` (handler `GET /assignments/:assignmentId/quiz`)

## Tasks & Steps

### Task 1.1 — Hàm `buildStudentQuizContent`
- Goal: nhận đề đã parse, trả phần nội dung của `StudentQuizDetail`.
- Target files: `packages/api/src/lib/student-quiz-content.ts`.
- Steps:
  1. Viết test trước: không lộ `answer`/`alts`/`explanation`; `note` chỉ có với Speaking và đã bỏ dòng answer key; lớp giao tiếp ẩn `band`, `level`; câu stem rỗng được giữ; type suy luận bằng `inferQuestionTypes`; `groups`, `wordBank`, `writing` chỉ có khi khác rỗng.
  2. Viết hàm theo đúng biểu thức đang có trong route.
- Success criteria: kết quả parse được bằng `studentQuizDetailSchema` khi ghép phần định danh.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/lib/student-quiz-content.test.ts` exits 0.

### Task 1.2 — Route dùng hàm chung
- Goal: payload `GET .../quiz` không đổi.
- Target files: `apps/server/src/routes/student.ts`.
- Steps: thay khối dựng `skill…writing` bằng lời gọi hàm; giữ nguyên phần định danh, hạn nộp và attempt.
- Success criteria: không sửa test server nào.
- Verify: `pnpm --filter server exec vitest run src/routes/student-quiz.test.ts src/routes/hybrid-assignment.test.ts src/routes/student-classify.test.ts src/routes/student-shadowing.test.ts` exits 0.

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
