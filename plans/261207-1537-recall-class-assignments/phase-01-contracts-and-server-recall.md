---
phase: 1
title: "Contracts, Snapshot inProgressCount & Atomic Server Recall"
status: completed
---

# Phase 1: Contracts, Snapshot inProgressCount & Atomic Server Recall

## Context

Thêm hợp đồng `CLASS_ASSIGNMENT_ERROR_CODES`, `ClassAssignmentRecallResponse`, trường tùy chọn `inProgressCount` trên `KernelClassAssignmentRow`, truy vấn đếm bản nháp đang làm dở trong `loadSnapshot`, hàm `recallClassAssignment` nguyên tử trong `class-assignment-service.ts`, và endpoint `DELETE /api/classes/:id/assignments/:assignmentId` trong `kernel.ts`.

## Files Modified

- Tests (TDD Red first):
  - `apps/server/src/routes/class-assignment-recall.test.ts`
- Implementation:
  - `packages/api/src/contracts.ts`
  - `apps/server/src/routes/snapshot.ts`
  - `apps/server/src/lib/assignments/class-assignment-service.ts`
  - `apps/server/src/routes/kernel.ts`

## Steps

1. **Contracts (`packages/api/src/contracts.ts`):**
   - Xuất `CLASS_ASSIGNMENT_ERROR_CODES = { HAS_SUBMISSIONS: "ASSIGNMENT_HAS_SUBMISSIONS", NOT_FOUND: "ASSIGNMENT_NOT_FOUND" } as const` và `ClassAssignmentErrorCode`.
   - Xuất `ClassAssignmentRecallResponse = { id: string; deletedDraftCount: number }`.
   - Thêm `inProgressCount?: number` vào `KernelClassAssignmentRow`.

2. **Snapshot `inProgressCount` (`apps/server/src/routes/snapshot.ts`):**
   - Chèn vào cuối `baseQueries` (index 31, ngay sau `absenceShiftRows`) truy vấn đếm `quizAttempt` (`status='in_progress'`, `mode='assignment'`, `notLike(studentId, 'demo-student:%')`) `innerJoin` `classAssignment` (`orgId`, `id`, `classStudyPackId IS NULL`) và `innerJoin` `classAssignmentTarget` theo đủ bộ `(orgId, assignmentId, studentId)` kèm `isNull(classAssignmentTarget.submittedAt)`, nhóm bằng `groupBy(quizAttempt.assignmentId)` để tránh tích Đề-các (Cartesian product).
   - Destructure đúng vị trí ở cuối `batchResult` (giữ nguyên `invoiceRows = batchResult[baseQueries.length]`), map vào `inProgressCount` của từng item trong `classAssignments`.

3. **Service `recallClassAssignment` (`apps/server/src/lib/assignments/class-assignment-service.ts`):**
   - Bổ sung `ASSIGNMENT_NOT_FOUND: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND` và `ASSIGNMENT_HAS_SUBMISSIONS: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS` vào `CLASS_ASSIGNMENT_SERVICE_CODES`.
   - Tạo `canRecallGuard` kiểm tra nguyên tử: tồn tại `class_assignment` khớp `(id, classId, orgId)` với `class_study_pack_id IS NULL`, không có `class_assignment_target.submitted_at IS NOT NULL` (trừ `demo-student:%`), và không có `quiz_attempt` (`mode='assignment'`, `status='submitted'`, trừ `demo-student:%`).
   - Thực thi 1 `db.batch` gồm 7 câu lệnh đều gắn `canRecallGuard` (bảng con xoá theo `(orgId, assignmentId)` không lọc `demo-student:%` để dọn sạch mọi bản ghi demo mồ côi nếu có):
     1. Xoá `quiz_attempt_annotation` với `inArray(quizAttemptAnnotation.attemptId, db.select({ id: quizAttempt.id }).from(quizAttempt).where(and(eq(quizAttempt.orgId, orgId), eq(quizAttempt.assignmentId, assignmentId), eq(quizAttempt.mode, "assignment"))))` + `orgId` + `canRecallGuard`.
     2. Xoá `ai_grading_draft` với `inArray(aiGradingDraft.attemptId, db.select({ id: quizAttempt.id }).from(quizAttempt).where(and(eq(quizAttempt.orgId, orgId), eq(quizAttempt.assignmentId, assignmentId), eq(quizAttempt.mode, "assignment"))))` + `orgId` + `canRecallGuard`.
     3. Xoá `quiz_attempt` (`mode='assignment'`) và `.returning({ id, mediaKey })`.
     4. Xoá `class_assignment_target`.
     5. Xoá `notification_record` (`event_type='assignment_published'`, `ref_type='class_assignment'`, `ref_id=assignmentId`, `status IN ('queued','failed') OR instr(',' || channels || ',', ',email,') = 0`).
     6. Cập nhật `notification_record` (`status IN ('sent','read')`, `instr(',' || channels || ',', ',in_app,') > 0` và `instr(',' || channels || ',', ',email,') > 0`) → `channels='email'`.
     7. Xoá `class_assignment` với `.returning({ id })`.
   - Nếu `batchResults[6]` rỗng: kiểm tra lại `classAssignment` khớp `(id, classId, orgId, classStudyPackId IS NULL)` để trả `404` nếu không tồn tại hoặc `409 ASSIGNMENT_HAS_SUBMISSIONS` nếu tồn tại.
   - Nếu xoá thành công: dọn các `mediaKey` không null qua `deps?.getMediaStore?.()`, chạy qua `deps.runInBackground` nếu có (hoặc `await` khi vắng mặt).

4. **Route (`apps/server/src/routes/kernel.ts`):**
   - Thêm `DELETE /classes/:id/assignments/:assignmentId` kiểm tra `kernelCtx` (`401`) và `ctx.role !== undefined && !canPublishGrade(ctx.role)` (`403 FORBIDDEN`), gọi `recallClassAssignment`, trả `200` với `{ id, deletedDraftCount }` hoặc status `404`/`409`.

5. **TDD Tests (`apps/server/src/routes/class-assignment-recall.test.ts`):**
   - Test happy path (0 submitted, xoá target, gỡ khỏi snapshot & student routes, giữ nguyên `assignment_prompt` & lượt giao trùng khác cùng đề).
   - Test bản nháp `in_progress` + annotation + AI draft + R2 `mediaKey` (cả đồng bộ và `runInBackground`), và kiểm tra `inProgressCount` trên snapshot trước khi thu hồi.
   - Test guard `409 ASSIGNMENT_HAS_SUBMISSIONS` cho cả `submitted_at IS NOT NULL`, `quiz_attempt.status='submitted'` khi `submitted_at IS NULL`, và không bị chặn bởi `mode='practice'`.
   - Test dọn `notification_record` (`queued`/`failed`/`in_app` bị xoá, `sent`/`read` `email,in_app` đổi thành `email`, giữ nguyên notification của bài khác).
   - Test phân quyền (`401`, `403` với `ta` & `student`), anti-IDOR cross-org / sai `classId` / `classStudyPackId != null` (`404`), lớp `paused` vẫn thu hồi được, và kiểm tra tương thích `drizzleD1`.

## Validation & Rollback

- Validation: `pnpm --filter server exec vitest run src/routes/class-assignment-recall.test.ts` và `pnpm --filter server test`.
- Rollback: `git checkout -- packages/api/src/contracts.ts apps/server/src/routes/snapshot.ts apps/server/src/lib/assignments/class-assignment-service.ts apps/server/src/routes/kernel.ts` và xoá `apps/server/src/routes/class-assignment-recall.test.ts`.
