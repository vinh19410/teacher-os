---
phase: 1
title: "Server: khóa, mở, thông báo"
status: completed
priority: P1
dependencies: []
---

# Phase 1: Server

## Goal
Máy chủ khóa bài của buổi thi, mở đúng giờ theo lịch hiện tại, mở sớm theo lệnh giáo viên và chỉ thông báo khi bài đã mở.

## Files to Create / Modify
- Create: `apps/server/src/lib/assignments/exam-release.ts`, `apps/server/src/routes/exam-session-release.test.ts`
- Modify: `packages/api/src/contracts.ts`, `apps/server/src/lib/assignments/class-assignment-service.ts`, `apps/server/src/routes/kernel.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/routes/snapshot.ts`, `apps/server/src/routes/enrollment-activation.ts`, `apps/server/src/lib/access/route-scope-registry.ts`, `apps/server/src/lib/scheduled.ts`, `apps/server/src/lib/mcp/class-assignment-tools.ts`

## Tasks & Steps

### Task 1.1 — Test đỏ
- Goal: `exam-session-release.test.ts` mô tả AC1–AC5, gồm: dời giờ 5 phút trước giờ thi không lộ ở giờ cũ; buổi 1:1 `excused_shift` vẫn khóa; lịch nghỉ làm trượt loại buổi vẫn khóa; lớp tạm dừng vẫn khóa; hạn đã qua được nâng ở cả hai cột; học viên thêm sau khi mở chỉ được báo một lần.
- Verify: `pnpm --filter server exec vitest run src/routes/exam-session-release.test.ts` thoát khác 0 vì assertion; xanh ở bước này là sai.

### Task 1.2 — Hợp đồng
- Steps: `contracts.ts` thêm `classAssignmentReleaseSchema { assignmentIds: 1..20 }`, `ClassAssignmentReleaseResponse { releasedIds, notifiedStudentCount }`, mã lỗi `DUE_BEFORE_RELEASE`, `KernelClassAssignmentRow.examLock?: { opensAt: string | null } | null`.
- Verify: no verification needed (Task 1.5 phủ).

### Task 1.3 — `exam-release.ts` và giao bài
- Steps: `EXAM_LOCKED_UNTIL`; `loadExamSessionStarts(db, orgId, classId)`; `openDueExamAssignments(db, { studentId? }, now)`; `releaseExamAssignments(...)`; `examReleaseEvents(...)`. Giờ bắt đầu = `MIN(lesson.time)` của dòng không `holiday`, không `cancelled`, không `absent + excused_shift`, chỉ với ngày có loại `midterm`/`final`.
- `createClassAssignment`, `createClassAssignmentsBulk` khóa bài, từ chối hạn không sau giờ mở, không thông báo khi khóa. `updateClassAssignmentDeadline` và route `/targets` không thông báo khi khóa. Kích hoạt ghi danh bù cả bài còn khóa dù hạn đã qua.

### Task 1.4 — Mở sớm
- Steps: `POST /api/classes/:id/assignments/release`, khai báo `assignmentIds: "class-assignment"` trong `route-scope-registry.ts`, quyền `canPublishGrade`. Có id không thuộc lớp → 404 và không mở bài nào; tất cả đã mở → 200 với `releasedIds: []`.

### Task 1.5 — Tự mở, snapshot, MCP
- Steps: route học viên đọc bài gọi `openDueExamAssignments` theo học viên; cron gọi cho toàn hệ thống, chạy đầu tiên, bỏ qua khi bảo trì bật. Snapshot trả `examLock`. MCP trả `opensAt`, mô tả và câu lệnh mẫu không còn nói thông báo luôn gửi ngay.
- Verify (1.2–1.5): lệnh ở 1.1 thoát 0; `ak host gate -- pnpm --filter server test` thoát 0; `pnpm --filter server check-types` thoát 0.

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
