---
phase: 1
title: "Nhãn buổi thi"
status: pending
priority: P1
dependencies: []
---

# Phase 1: Nhãn buổi thi

## Goal
Danh sách và chi tiết buổi học của giáo viên cho biết buổi nào là thi giữa kỳ hoặc cuối kỳ.

## Files to Create / Modify
- Dùng lại: `lessonKindLabel`, `LessonKindBadge` trong `apps/web/src/components/syllabus/lesson-kind.tsx` (không sửa)
- Modify: `apps/web/src/lib/class-sessions.ts`, `apps/web/src/lib/class-sessions.test.ts`
- Modify: `apps/web/src/components/class-detail/class-sessions-section.tsx`, `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`

## Tasks & Steps

### Task 1.1 — Test đỏ
- Goal: test mô tả hành vi mới và fail trên mã hiện tại.
- Steps: thêm test `sessionListTitle`: «Buổi 26» + `kind=final` → «Thi cuối kỳ»; `midterm` → «Thi giữa kỳ»; tiêu đề có nội dung «Speaking» + `final` → «Thi cuối kỳ · Speaking»; `lesson` giữ kết quả cũ. Thêm `kind` vào kỳ vọng của `sessionLessonInfo`.
- Verify: `pnpm --filter web exec vitest run src/lib/class-sessions.test.ts` thoát khác 0 vì assertion; test xanh ở bước này là sai.

### Task 1.2 — Mã
- Steps: `SessionLessonInfo` có `kind`, lấy từ bài giáo trình cùng số thứ tự (giống cổng học viên). `sessionListTitle` xét `kind` trước tiêu đề rỗng, đặt nhãn thi lên trước và không lặp nhãn giáo viên đã gõ. Phần chi tiết hiện `LessonKindBadge` cạnh trạng thái.
- Success criteria: buổi thi có nhãn ở cả hai nơi, buổi thường không đổi.
- Verify: lệnh ở 1.1 và `pnpm --filter web exec vitest run 'src/routes/_auth/classes'` và `pnpm --filter web check-types` đều thoát 0.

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
