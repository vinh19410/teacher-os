---
phase: 1
title: "Phase 1: Contracts and Server API"
status: completed
priority: P1
effort: "1.5h"
dependencies: []
---

# Phase 1: Contracts and Server API

## Goal

Cung cấp hợp đồng kiểu dữ liệu (`packages/api`) và endpoint lazy `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` kèm đồng bộ lọc `demo-student:%` và xác nhận `GET /api/grading/:attemptId?v=2` & `/audio` cho Self Study Plan.

## Files to Create / Modify

- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/grading-review.contracts.test.ts`
- Modify: `apps/server/src/lib/study-pack-assign.ts`
- Modify: `apps/server/src/routes/study-pack.ts`
- Modify: `apps/server/src/lib/study-pack-assign.test.ts`
- Modify: `apps/server/src/routes/study-pack.test.ts`
- Modify: `apps/server/src/routes/grading.test.ts`

## Tasks & Steps

### Task 1.1 — Add contracts & contract tests for study pack submissions
- **Goal:** Định nghĩa type & Zod schema cho response danh sách bài nộp theo ngày Self Study Plan.
- **Target files and symbols:** `packages/api/src/contracts.ts` (`ClassStudyPackSubmissionTargetView`, `ClassStudyPackAssignmentSubmissionsResponse`, `classStudyPackSubmissionTargetSchema`, `classStudyPackAssignmentSubmissionsResponseSchema`), `packages/api/src/grading-review.contracts.test.ts`.
- **Steps:**
  1. Thêm `classStudyPackSubmissionTargetSchema`, `classStudyPackAssignmentSubmissionsResponseSchema` và infer/export `ClassStudyPackSubmissionTargetView`, `ClassStudyPackAssignmentSubmissionsResponse` ngay dưới `ClassStudyPacksResponse` trong `packages/api/src/contracts.ts`.
  2. Thêm unit test trong `packages/api/src/grading-review.contracts.test.ts` kiểm tra parse hợp lệ (có điểm, chưa nộp, flip-first `correctCount: null`) và reject extra key.
- **Success criteria:** Schema mới parse chặt dữ liệu hợp lệ và từ chối field thừa.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0.

### Task 1.2 — TDD Red Phase: Add failing server tests before implementation
- **Goal:** Thiết lập test TDD fail cho loader `loadStudyPackAssignmentSubmissions`, route submissions, `demo-student:%` exclusion parity, và coverage `GET /api/grading/:attemptId?v=2` + `/audio` cho study pack & shadowing.
- **Target files and symbols:** `apps/server/src/lib/study-pack-assign.test.ts`, `apps/server/src/routes/study-pack.test.ts`, `apps/server/src/routes/grading.test.ts`.
- **Steps:**
  1. Trong `study-pack-assign.test.ts`, viết test cho `loadStudyPackAssignmentSubmissions`: 404/null (sai org, sai class, manual assignment `classStudyPackId IS NULL`), submitted + unsubmitted sorting (mới nộp nhất lên trước, rồi tên `vi`), flip-first (`target.submittedAt = null`, `correctCount = null`, `attemptId != null`), late & early submission (`isReleased = false`), cancelled pack, inactive enrollment student, shadowing, và loại đồng bộ `demo-student:%` ở `assignStudyPackToClass`, `backfillStudyPackTargetsForStudent`, `loadClassStudyPacks`, `loadStudyPackAssignmentSubmissions`.
  2. Trong `study-pack.test.ts`, viết test route `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` (401, 403 student, 200 teacher & ta, 404 cross-org/wrong-class/non-pack, 200 payload).
  3. Trong `grading.test.ts`, giữ test `att-study-pack` bị loại khỏi `GET /api/grading?includeAuto=1`, và thêm test `GET /api/grading/att-study-pack?v=2` (200 teacher/ta, 404 cross-org) + study pack Listening `/audio` (200 `audio/mpeg` + `CORP: same-site`) + study pack Shadowing `?v=2`.
- **Success criteria:** Test mới fail vì endpoint và loader mới chưa tồn tại.
- **Verify:** `pnpm --filter server test src/lib/study-pack-assign.test.ts src/routes/study-pack.test.ts` exits non-zero (fail trên test mới).

### Task 1.3 — Implement server loader, demo-student parity, and route
- **Goal:** Triển khai `loadStudyPackAssignmentSubmissions`, đồng bộ lọc `demo-student:%`, và mount route GET submissions.
- **Target files and symbols:** `apps/server/src/lib/study-pack-assign.ts` (`assignStudyPackToClass`, `backfillStudyPackTargetsForStudent`, `loadClassStudyPacks`, `loadStudyPackAssignmentSubmissions`), `apps/server/src/routes/study-pack.ts` (`studyPackRoutes`).
- **Steps:**
  1. Trong `assignStudyPackToClass`, thêm `notLike(enrollment.studentId, "demo-student:%")`; trong `backfillStudyPackTargetsForStudent`, thêm guard `if (studentId.startsWith("demo-student:")) return 0;`.
  2. Trong `loadClassStudyPacks`, thêm `notLike(..., "demo-student:%")` cho `classAssignmentTarget` & `quizAttempt`, lọc `eq(quizAttempt.mode, "assignment")`, chọn thêm `quizAttempt.id` để xử lý parity flip-first khi `attempt.id` tồn tại.
  3. Viết `loadStudyPackAssignmentSubmissions(db, orgId, classId, assignmentId, now)` dùng inner join `classTable` + `classStudyPack` + `isNotNull(classAssignment.classStudyPackId)`, left join submitted `quizAttempt` (`mode = 'assignment'`), SQLite JSON1 `totalQuestions`, `normalizeObjectiveScore` (giữ `null` nếu thiếu score), tính `isLate`, sort đã nộp trước -> chưa nộp.
  4. Mount `GET /classes/:classId/study-packs/assignments/:assignmentId/submissions` trong `studyPackRoutes` với `canReviewGrade(ctx.role)`.
- **Success criteria:** Toàn bộ test Phase 1 xanh và typecheck server sạch.
- **Verify:** `pnpm --filter server test src/lib/study-pack-assign.test.ts src/routes/study-pack.test.ts src/routes/grading.test.ts` và `pnpm --filter server run check-types` đều exits 0.

## Verification

- `pnpm --filter @teacher-os/api test` exits 0.
- `pnpm --filter server test src/lib/study-pack-assign.test.ts src/routes/study-pack.test.ts src/routes/grading.test.ts` exits 0.
- `pnpm --filter server run check-types` exits 0.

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
