---
title: "Phase 1: Contracts and Server API"
status: done
---

# Phase 1: Contracts and Server API

## Goal
Cho phép `PATCH /api/grading/:attemptId/draft` tạo mới và cập nhật bản nháp thủ công (`gradingMode: "manual"`, `version: 2`) với điểm từng phần (0–4 tiêu chí) an toàn concurrency, đồng thời cho phép `POST /api/grading/:attemptId/grade` cập nhật điểm sau publish (`version + 1`).

## Files to Create / Modify
- Modify: `packages/api/src/contracts.ts` (`aiDraftPatchSchema`)
- Modify: `apps/server/src/lib/quiz-grade.ts` (`parsePartialGradeScores`)
- Modify: `apps/server/src/routes/grading.ts` (`PATCH /:attemptId/draft`, `POST /:attemptId/grade`)
- Modify: `apps/server/src/routes/grading.test.ts`

## Tasks & Steps

### Task 1.1 — Nới schema `aiDraftPatchSchema` và thêm `parsePartialGradeScores`
- **Goal:** Cho phép `PATCH /draft` nhận `version >= 0` (tùy chọn khi tạo mới) và validate 0–4 tiêu chí hợp lệ theo skill.
- **Target files and symbols:** `packages/api/src/contracts.ts` (`aiDraftPatchSchema`), `apps/server/src/lib/quiz-grade.ts` (`parsePartialGradeScores`).
- **Steps:**
  1. Trong `packages/api/src/contracts.ts`, đổi `aiDraftPatchSchema.version` thành `z.number().int().min(0).optional()`.
  2. Trong `apps/server/src/lib/quiz-grade.ts`, giữ nguyên `parseGradeScores` strict cho `POST /grade`, và export `parsePartialGradeScores(skill, scores)` dùng `.partial().strict()`, lọc bỏ entry có giá trị `undefined` do Zod v4 `.partial()` sinh ra.
- **Success criteria:** `parsePartialGradeScores("writing", { task: 6.5 })` trả `{ task: 6.5 }`, `{}` trả `{}`, key sai skill hoặc band không hợp lệ trả `null`.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0.

### Task 1.2 — Cập nhật `PATCH /api/grading/:attemptId/draft` và `POST /api/grading/:attemptId/grade` (TDD)
- **Goal:** Hỗ trợ tạo nháp thủ công nguyên tử ở `version: 2`, chống race với `POST /grade` và `POST /ai-retry`, và cho phép sửa điểm sau publish.
- **Target files and symbols:** `apps/server/src/routes/grading.ts` (`PATCH /:attemptId/draft`, `POST /:attemptId/grade`), `apps/server/src/routes/grading.test.ts`.
- **Steps:**
  1. Viết test trong `apps/server/src/routes/grading.test.ts` cho: tạo manual draft (`version: 0` / omitted) với 0..3 tiêu chí; từ chối `version >= 1` khi chưa có draft (`404 DRAFT_NOT_FOUND`); từ chối bài đã chấm trực tiếp (`409 DRAFT_NOT_EDITABLE`); race `PATCH /draft` đồng thời và `POST /grade` thiếu `version` trước manual draft (`409 E-selfomy-alignment-011`); sửa điểm sau publish (`version: 3 -> 4`) thành công và giữ nguyên 1 `grade_returned` notification; queue trả `aiStatus: "teacher_reviewing"`, `aiGradingMode: null`; học viên không thấy nháp/highlight.
  2. Chạy `pnpm --filter server test src/routes/grading.test.ts` (xác nhận red trước khi sửa route).
  3. Trong `PATCH /:attemptId/draft`, dùng `parsePartialGradeScores`; khi `!draft`, kiểm tra `gradedAt !== null && gradeScores !== null` → `409 DRAFT_NOT_EDITABLE`, kiểm tra `version !== undefined && version !== 0` → `404 DRAFT_NOT_FOUND`, rồi thực hiện atomic `INSERT INTO ai_grading_draft ... SELECT ... FROM quiz_attempt WHERE ... AND graded_at IS NULL ON CONFLICT(attempt_id) DO NOTHING RETURNING attempt_id` với `grading_mode='manual', version=2`; khi `draft` tồn tại, thay `ne(aiGradingDraft.status, "published")` bằng `inArray(aiGradingDraft.status, [...EDITABLE_DRAFT_STATUSES])`.
  4. Trong `POST /:attemptId/grade`, ở nhánh có `draft`, bỏ `ne(aiGradingDraft.status, "published")` và set `reviewedScores: scores, reviewedFeedback: body.data.feedback, version: sql\`${aiGradingDraft.version} + 1\``; ở nhánh không `draft`, thêm `NOT EXISTS (SELECT 1 FROM ai_grading_draft WHERE attempt_id = ${loaded.row.id} AND version != 1)` và nếu `updated.length === 0` thì kiểm tra `loadAiDraft` trả `409 E-selfomy-alignment-011`.
- **Success criteria:** Toàn bộ test mới và test cũ trong `grading.test.ts` đều pass.
- **Verify:** `pnpm --filter server test src/routes/grading.test.ts` exits 0.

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
